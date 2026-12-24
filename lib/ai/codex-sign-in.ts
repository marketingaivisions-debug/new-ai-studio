/**
 * Connecting a person's own ChatGPT account to Codex inside AI Studio, when AI plans connect on this server.
 *
 * The official, unmodified Codex program runs its own device sign-in (`codex login --device-auth`) in the
 * person's private Codex folder (codexRoot in subscription-engines.ts). AI Studio shows only what the program
 * prints for that: OpenAI's sign-in page and a one-time code. The person opens the page, signs in with their
 * own ChatGPT account and enters the code there; the program then finishes by itself and keeps the sign-in.
 * AI Studio never handles a password or token.
 *
 * Each ChatGPT account belongs to one AI Studio account at a time (claim_codex_account): sharing one plan
 * between people is not allowed. AI Studio reads only the account's email from the program's sign-in file,
 * hashes it, and stores the hash; never the sign-in itself.
 *
 * One sign-in per person at a time, kept in this server's memory only (one server instance).
 */
import { brand } from '@/config/brand';
import type { ChildProcess } from 'child_process';
import { createHash, randomUUID } from 'crypto';
import { existsSync, promises as fs } from 'fs';
import path from 'path';
import { stripVTControlCharacters } from 'util';
import { isPlanHome } from './plan-homes';
import { CODEX_NOT_ON_SERVER, codexHomeDir, codexRoot, engineStatus, runCodexCommand, spawnCodexProgram } from './subscription-engines';

export class CodexSignInError extends Error {}

const SHOW_TIMEOUT_MS = 30_000;
const LIFETIME_MS = 15 * 60_000;
const MAX_OUTPUT = 32_768;
const FORGET_AFTER_MS = 5 * 60_000;
/** Where OpenAI's sign-in pages live. Any other link the program prints is never shown. */
const SIGN_IN_HOSTS = ['openai.com', 'chatgpt.com'];

type Phase = 'waiting' | 'connected' | 'failed' | 'expired' | 'cancelled';

interface Flow {
  id: string;
  home: string;
  child: ChildProcess | null;
  phase: Phase;
  message: string | null;
  link: string | null;
  code: string | null;
  expiresAt: number;
  output: string;
  received: number;
  timers: NodeJS.Timeout[];
  shown: Array<{ resolve: () => void; reject: (e: Error) => void }>;
}

const store = globalThis as typeof globalThis & { __aiStudioCodexSignIns?: Map<string, Flow> };
const flows: Map<string, Flow> = (store.__aiStudioCodexSignIns ??= new Map());

export interface CodexSignInView {
  flowId: string;
  phase: Phase;
  /** OpenAI's sign-in page */
  link: string | null;
  /** The one-time code to enter on that page */
  code: string | null;
  expiresAt: string;
  message: string | null;
}

const view = (flow: Flow): CodexSignInView => ({
  flowId: flow.id,
  phase: flow.phase,
  link: flow.phase === 'waiting' ? flow.link : null,
  code: flow.phase === 'waiting' ? flow.code : null,
  expiresAt: new Date(flow.expiresAt).toISOString(),
  message: flow.message,
});

/** Only OpenAI's own https pages */
export function codexSignInLink(value: string): string | null {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (!SIGN_IN_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** The sign-in page and the one-time code from the program's output, once both are on finished lines */
export function readDeviceSignIn(output: string): { link: string | null; code: string | null } {
  const lines = stripVTControlCharacters(output).split(/\r?\n/).slice(0, -1);
  let link: string | null = null;
  let code: string | null = null;
  for (const line of lines) {
    if (!link) {
      for (const match of line.matchAll(/https:\/\/[^\s"'<>]+/g)) {
        link = codexSignInLink(match[0].replace(/[),.;]+$/, ''));
        if (link) break;
      }
    }
    if (!code) {
      const m = line.trim().match(/^(?:.*code[^A-Z0-9]*)?([A-Z0-9]{3,10}(?:-[A-Z0-9]{3,10})+)$/);
      if (m) code = m[1];
    }
  }
  return { link, code };
}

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
  for (const w of flow.shown.splice(0)) {
    if (phase === 'connected') w.resolve();
    else w.reject(new CodexSignInError(message || 'The sign-in did not finish. Start again.'));
  }
  const forget = setTimeout(() => {
    if (flows.get(flow.home) === flow) flows.delete(flow.home);
  }, FORGET_AFTER_MS);
  forget.unref?.();
}

async function settle(flow: Flow) {
  if (flow.phase !== 'waiting') return;
  const status = await engineStatus('codex', flow.home).catch(() => null);
  if (flow.phase !== 'waiting') return;
  if (status?.signedIn) finish(flow, 'connected', null);
  else
    finish(
      flow,
      'failed',
      /device code/i.test(flow.message || '')
        ? flow.message
        : 'The sign-in did not finish. Start again. If it keeps failing, turn on device code sign-in in your ChatGPT security settings first.'
    );
}

function launch(flow: Flow) {
  let child: ChildProcess | null = null;
  try {
    child = spawnCodexProgram(['login', '--device-auth'], flow.home);
  } catch {
    child = null;
  }
  if (!child) return finish(flow, 'failed', CODEX_NOT_ON_SERVER);
  flow.child = child;

  const receive = (chunk: Buffer) => {
    if (flow.phase !== 'waiting') return;
    flow.received += chunk.length;
    if (flow.received > MAX_OUTPUT) return finish(flow, 'failed', 'Codex answered with something unexpected. Start again.');
    const text = chunk.toString('utf8');
    if (/device code (login|auth\w*) (is )?(not enabled|disabled)/i.test(text)) {
      flow.message = 'Device code sign-in is turned off for your ChatGPT account. Turn it on in ChatGPT, under Settings, then Security, and start again.';
    }
    if (flow.link && flow.code) return;
    flow.output += text;
    const found = readDeviceSignIn(flow.output);
    if (!found.link || !found.code) return;
    flow.link = found.link;
    flow.code = found.code;
    flow.output = '';
    for (const w of flow.shown.splice(0)) w.resolve();
  };
  child.stdout?.on('data', receive);
  child.stderr?.on('data', receive);
  child.once('error', (error: NodeJS.ErrnoException) => {
    finish(flow, 'failed', error.code === 'ENOENT' ? CODEX_NOT_ON_SERVER : `Codex could not start on the ${brand.shortName} server.`);
  });
  child.once('close', () => {
    flow.child = null;
    void settle(flow);
  });
  later(flow, SHOW_TIMEOUT_MS, () => {
    if (!flow.link || !flow.code) finish(flow, 'failed', flow.message || 'Codex did not show a sign-in code in time. Try again in a moment.');
  });
  later(flow, LIFETIME_MS, () => finish(flow, 'expired', 'This sign-in expired. Start again.'));
}

function waitShown(flow: Flow): Promise<void> {
  if ((flow.link && flow.code) || flow.phase === 'connected') return Promise.resolve();
  if (flow.phase !== 'waiting') return Promise.reject(new CodexSignInError(flow.message || 'The sign-in did not finish. Start again.'));
  return new Promise((resolve, reject) => flow.shown.push({ resolve, reject }));
}

async function ensureCodexHome(home: string) {
  if (!isPlanHome(home)) throw new CodexSignInError('Not an AI plan folder.');
  const dir = codexHomeDir(home);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  // Keep the sign-in in this folder (never a system keyring), and allow ChatGPT sign-in only: an API key would
  // bill someone's API account instead of their own plan
  const config = path.join(dir, 'config.toml');
  if (!existsSync(config)) await fs.writeFile(config, 'cli_auth_credentials_store = "file"\nforced_login_method = "chatgpt"\n', { mode: 0o600 });
}

/** Starts Codex's own device sign-in in the person's Codex folder (or returns the one already open). */
export async function startCodexSignIn(home: string): Promise<CodexSignInView> {
  const open = flows.get(home);
  if (open?.phase === 'waiting') {
    await waitShown(open);
    return view(open);
  }
  await ensureCodexHome(home);
  const flow: Flow = {
    id: randomUUID(),
    home,
    child: null,
    phase: 'waiting',
    message: null,
    link: null,
    code: null,
    expiresAt: Date.now() + LIFETIME_MS,
    output: '',
    received: 0,
    timers: [],
    shown: [],
  };
  flows.set(home, flow);
  launch(flow);
  await waitShown(flow);
  return view(flow);
}

/** Where the person's sign-in is: still waiting for them on OpenAI's page, connected, or ended */
export function codexSignInState(home: string, flowId: string): CodexSignInView | null {
  const flow = flows.get(home);
  return flow && flow.id === flowId ? view(flow) : null;
}

export function cancelCodexSignIn(home: string): void {
  const flow = flows.get(home);
  if (flow?.phase === 'waiting') finish(flow, 'cancelled', 'Sign-in cancelled.');
}

/** Codex's own sign-out, then the person's Codex folder is deleted so nothing of it stays. */
export async function signOutCodex(home: string): Promise<void> {
  if (!isPlanHome(home)) throw new CodexSignInError('Not an AI plan folder.');
  cancelCodexSignIn(home);
  const root = codexRoot(home);
  if (!existsSync(root)) return;
  await runCodexCommand(['logout'], home).catch(() => null);
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

/**
 * Which ChatGPT account is connected, as a hash of its email (never the email or the sign-in itself), read from
 * the identity part of the program's sign-in file. Null when it can't be told.
 */
export async function codexAccountHash(home: string): Promise<string | null> {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(codexHomeDir(home), 'auth.json'), 'utf8'));
    const idToken = raw?.tokens?.id_token;
    if (typeof idToken !== 'string') return null;
    const payload = JSON.parse(Buffer.from(idToken.split('.')[1] || '', 'base64url').toString('utf8'));
    const email = typeof payload?.email === 'string' ? payload.email.trim().toLowerCase() : '';
    return email ? createHash('sha256').update(`ai-studio-codex:${email}`).digest('hex') : null;
  } catch {
    return null;
  }
}
