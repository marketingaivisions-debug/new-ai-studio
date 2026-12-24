/**
 * Connecting a person's own AI plan inside AI Studio, when AI plans live on this server (plan-homes.ts).
 *
 * Same approach as OpenMausBot's server sign-in: the official, unmodified program runs its own
 * `auth login` in the person's private folder, and AI Studio shows only the sign-in link that the program
 * prints (Anthropic's own page). The person signs in there with their own account, and the code that page
 * shows is handed straight to the program, once. AI Studio has no sign-in code of its own: the code is
 * never logged, stored or sent anywhere else, and the program keeps the sign-in itself.
 *
 * One sign-in per person at a time, kept in this server's memory only (one server instance).
 */
import { brand } from '@/config/brand';
import type { ChildProcess } from 'child_process';
import { randomUUID } from 'crypto';
import { existsSync } from 'fs';
import { stripVTControlCharacters } from 'util';
import { ensurePlanHome, isPlanHome, removePlanHome } from './plan-homes';
import { engineStatus, runPlanCommand, spawnPlanProgram, NOT_INSTALLED_ON_SERVER } from './subscription-engines';

export class PlanSignInError extends Error {
  /** The sign-in is still waiting, so the person can paste the code again */
  readonly open: boolean;
  constructor(message: string, open = false) {
    super(message);
    this.open = open;
  }
}

const LINK_TIMEOUT_MS = 30_000;
const LIFETIME_MS = 15 * 60_000;
const FINISH_TIMEOUT_MS = 90_000;
const MAX_OUTPUT = 32_768;
const FORGET_AFTER_MS = 5 * 60_000;
/** Where Anthropic's sign-in pages live. Any other link the program prints is never shown. */
const SIGN_IN_HOSTS = ['claude.ai', 'claude.com', 'anthropic.com'];

const GONE = 'This sign-in is no longer open. Press Connect your AI plan to start again.';
const NOT_THE_CODE =
  "That isn't the code from the sign-in page. After you approve on that page, copy the whole code it shows and paste it here. A short number sent by email goes on the sign-in page itself.";

type Phase = 'waiting' | 'connected' | 'failed' | 'expired' | 'cancelled';

interface Flow {
  id: string;
  home: string;
  child: ChildProcess | null;
  phase: Phase;
  message: string | null;
  link: string | null;
  expiresAt: number;
  /** The folder was already signed in when this began: its status alone proves nothing about this sign-in */
  wasSignedIn: boolean;
  codeSent: boolean;
  /** After the code, the program said it was refused */
  refused: boolean;
  /** The program's output, only until its sign-in link shows; nothing after the code is kept */
  output: string;
  received: number;
  timers: NodeJS.Timeout[];
  linkWaiters: Array<{ resolve: () => void; reject: (e: Error) => void }>;
  doneWaiters: Array<() => void>;
}

// On globalThis so every route of this server shares one list
const store = globalThis as typeof globalThis & { __aiStudioPlanSignIns?: Map<string, Flow> };
const flows: Map<string, Flow> = (store.__aiStudioPlanSignIns ??= new Map());

/** Only Anthropic's own https pages, and never one that sends the browser back to this server's localhost. */
export function signInLink(value: string): string | null {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (!SIGN_IN_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return null;
    const back = url.searchParams.get('redirect_uri');
    if (back) {
      try {
        if (['localhost', '127.0.0.1', '[::1]'].includes(new URL(back).hostname.toLowerCase())) return null;
      } catch {
        return null;
      }
    }
    return url.href;
  } catch {
    return null;
  }
}

/** The first sign-in link on a finished line of the program's output. */
export function linkIn(output: string): string | null {
  const lines = stripVTControlCharacters(output).split(/\r?\n/).slice(0, -1);
  for (const line of lines) {
    for (const match of line.matchAll(/https:\/\/[^\s"'<>]+/g)) {
      const link = signInLink(match[0].replace(/[),.;]+$/, ''));
      if (link) return link;
    }
  }
  return null;
}

/** What the sign-in page shows after approving: a long code, sometimes with "#state". Never the short emailed number. */
export function cleanCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim();
  if (code.length < 8 || code.length > 2048) return null;
  if (!/^[A-Za-z0-9_\-#.:]+$/.test(code)) return null;
  if (/^\d+$/.test(code)) return null;
  return code;
}

export interface PlanSignInStart {
  flowId: string;
  /** Anthropic's sign-in page; null only when the program finished without needing one */
  link: string | null;
  expiresAt: string;
  connected: boolean;
}

const view = (flow: Flow): PlanSignInStart => ({
  flowId: flow.id,
  link: flow.phase === 'waiting' ? flow.link : null,
  expiresAt: new Date(flow.expiresAt).toISOString(),
  connected: flow.phase === 'connected',
});

function later(flow: Flow, ms: number, fn: () => void) {
  const timer = setTimeout(fn, ms);
  timer.unref?.();
  flow.timers.push(timer);
}

function stopChild(flow: Flow) {
  const child = flow.child;
  if (child && child.exitCode === null && child.signalCode === null) {
    try {
      child.kill();
    } catch {}
  }
}

function finish(flow: Flow, phase: Exclude<Phase, 'waiting'>, message: string | null) {
  if (flow.phase !== 'waiting') return;
  flow.phase = phase;
  flow.message = message;
  flow.output = '';
  for (const timer of flow.timers.splice(0)) clearTimeout(timer);
  stopChild(flow);
  const error = phase === 'connected' ? null : new PlanSignInError(message || 'The sign-in did not finish. Start again.');
  for (const waiter of flow.linkWaiters.splice(0)) {
    if (error) waiter.reject(error);
    else waiter.resolve();
  }
  for (const done of flow.doneWaiters.splice(0)) done();
  const forget = setTimeout(() => {
    if (flows.get(flow.home) === flow) flows.delete(flow.home);
  }, FORGET_AFTER_MS);
  forget.unref?.();
}

/** After the program exits: its own status in the person's folder says whether the sign-in worked. */
async function settle(flow: Flow, code: number | null) {
  if (flow.phase !== 'waiting') return;
  const status = await engineStatus('claude-code', flow.home).catch(() => null);
  if (flow.phase !== 'waiting') return;
  if (status?.signedIn === true && (!flow.wasSignedIn || (flow.codeSent && code === 0))) {
    finish(flow, 'connected', null);
    return;
  }
  finish(
    flow,
    'failed',
    flow.codeSent
      ? flow.refused
        ? 'The sign-in page did not accept that code. Start again, and paste the whole code the page shows.'
        : 'The sign-in did not finish. Start again.'
      : 'The AI program stopped before the sign-in finished. Start again.'
  );
}

function launch(flow: Flow) {
  // No browser on a server: the program then prints its sign-in link instead of opening one
  const browserless: Record<string, string> = process.platform === 'win32' ? {} : { BROWSER: 'true' };
  let child: ChildProcess | null = null;
  try {
    child = spawnPlanProgram(['auth', 'login'], flow.home, { ...browserless, NO_COLOR: '1' });
  } catch {
    child = null;
  }
  if (!child) {
    finish(flow, 'failed', NOT_INSTALLED_ON_SERVER);
    return;
  }
  flow.child = child;

  const receive = (chunk: Buffer) => {
    if (flow.phase !== 'waiting') return;
    flow.received += chunk.length;
    if (flow.received > MAX_OUTPUT) {
      finish(flow, 'failed', 'The AI program answered with something unexpected. Start again.');
      return;
    }
    const text = chunk.toString('utf8');
    if (flow.codeSent) {
      // Nothing after the code is kept (it could echo the code); only a refusal is noted, and then the
      // program is stopped rather than left asking again (its own status then decides)
      if (!flow.refused && /invalid|expired|denied|rejected/i.test(text)) {
        flow.refused = true;
        stopChild(flow);
      }
      return;
    }
    if (flow.link) return;
    flow.output += text;
    const link = linkIn(flow.output);
    if (!link) return;
    flow.link = link;
    flow.output = '';
    for (const waiter of flow.linkWaiters.splice(0)) waiter.resolve();
  };
  child.stdout?.on('data', receive);
  child.stderr?.on('data', receive);
  child.stdin?.on('error', () => {});
  child.once('error', (error: NodeJS.ErrnoException) => {
    finish(flow, 'failed', error.code === 'ENOENT' ? NOT_INSTALLED_ON_SERVER : `The AI program could not start on the ${brand.shortName} server.`);
  });
  child.once('close', (code) => {
    flow.child = null;
    void settle(flow, code);
  });

  later(flow, LINK_TIMEOUT_MS, () => {
    if (!flow.link) finish(flow, 'failed', 'The AI program did not show a sign-in link in time. Try again in a moment.');
  });
  later(flow, LIFETIME_MS, () => finish(flow, 'expired', 'This sign-in expired. Start again.'));
}

function waitForLink(flow: Flow): Promise<void> {
  if (flow.link || flow.phase === 'connected') return Promise.resolve();
  if (flow.phase !== 'waiting') return Promise.reject(new PlanSignInError(flow.message || GONE));
  return new Promise((resolve, reject) => flow.linkWaiters.push({ resolve, reject }));
}

/** Starts the program's own sign-in in the person's folder (or returns the one already open) and gives back its link. */
export async function startPlanSignIn(home: string): Promise<PlanSignInStart> {
  if (!isPlanHome(home)) throw new PlanSignInError('Not an AI plan folder.');
  const open = flows.get(home);
  if (open?.phase === 'waiting') {
    await waitForLink(open);
    return view(open);
  }
  await ensurePlanHome(home);
  const before = await engineStatus('claude-code', home);
  if (!before.installed) throw new PlanSignInError(before.detail);
  // Another start may have begun while the status was read
  const raced = flows.get(home);
  if (raced?.phase === 'waiting') {
    await waitForLink(raced);
    return view(raced);
  }
  const flow: Flow = {
    id: randomUUID(),
    home,
    child: null,
    phase: 'waiting',
    message: null,
    link: null,
    expiresAt: Date.now() + LIFETIME_MS,
    wasSignedIn: before.signedIn === true,
    codeSent: false,
    refused: false,
    output: '',
    received: 0,
    timers: [],
    linkWaiters: [],
    doneWaiters: [],
  };
  flows.set(home, flow);
  launch(flow);
  await waitForLink(flow);
  return view(flow);
}

/**
 * Hands the code from the sign-in page to the program, once, and waits for it to finish.
 * Not async on purpose until the code is written: it lives only in this call.
 */
export function finishPlanSignIn(home: string, flowId: string, pasted: unknown): Promise<void> {
  const flow = flows.get(home);
  if (!flow || !flowId || flow.id !== flowId) return Promise.reject(new PlanSignInError(GONE));
  if (flow.phase !== 'waiting' || !flow.link) return Promise.reject(new PlanSignInError(flow.message || GONE));
  if (flow.codeSent) return Promise.reject(new PlanSignInError('A code was already sent for this sign-in. Wait a moment, or start again.', true));
  const code = cleanCode(pasted);
  if (!code) return Promise.reject(new PlanSignInError(NOT_THE_CODE, true));
  const stdin = flow.child?.stdin;
  if (!stdin || !stdin.writable) return Promise.reject(new PlanSignInError(GONE));
  flow.codeSent = true;
  stdin.write(`${code}\n`, (error) => {
    if (error) finish(flow, 'failed', 'The code could not be handed to the AI program. Start again.');
  });
  // A program that keeps waiting is stopped; its own status then decides
  later(flow, FINISH_TIMEOUT_MS, () => {
    if (flow.phase !== 'waiting') return;
    if (flow.child) stopChild(flow);
    else void settle(flow, null);
  });
  return new Promise<void>((resolve, reject) => {
    const done = () => (flow.phase === 'connected' ? resolve() : reject(new PlanSignInError(flow.message || 'The sign-in did not finish. Start again.')));
    if (flow.phase !== 'waiting') done();
    else flow.doneWaiters.push(done);
  });
}

export function cancelPlanSignIn(home: string): void {
  const flow = flows.get(home);
  if (flow?.phase === 'waiting') finish(flow, 'cancelled', 'Sign-in cancelled.');
}

/** Signs the person's plan out with the program's own sign-out, then deletes their folder so nothing of it stays. */
export async function signOutPlan(home: string): Promise<void> {
  if (!isPlanHome(home)) throw new PlanSignInError('Not an AI plan folder.');
  cancelPlanSignIn(home);
  if (!existsSync(home)) return;
  await runPlanCommand(['auth', 'logout'], home).catch(() => null);
  await removePlanHome(home);
}
