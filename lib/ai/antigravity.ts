/**
 * Google Antigravity on a person's own Google account, the way Codex works (codex-sign-in.ts).
 *
 * AI Studio runs Google's official, unmodified Antigravity program (`agy`) in its documented headless mode, which
 * Google's Antigravity terms allow ("running the unmodified Antigravity harness through its supported interfaces"):
 * - Each person signs in with their own Google account inside AI Studio, using the program's own sign-in for
 *   servers (`agy login --no-browser`): AI Studio shows Google's sign-in page, the person signs in there and pastes
 *   back the code Google shows them. AI Studio passes that code to the program and never sees a password or token.
 * - The program keeps the sign-in in the system password store. The AI Studio server has none, so each person gets
 *   their own private one (GNOME Keyring on a private D-Bus) in their own folder, locked with a password derived
 *   from AI_STUDIO_ENCRYPTION_KEY. Nobody else's builds can reach it.
 * - One Google account per person (claim_antigravity_account), like Codex: sharing one account is not allowed.
 * - A person can switch to another Google account of their own at any time, by hand. One is connected at a time, and
 *   AI Studio never switches or rotates accounts by itself.
 * - Pictures aren't supported: the program's headless mode accepts text only.
 */
import { brand } from '@/config/brand';
import { spawn, type ChildProcess } from 'child_process';
import { createHash, createHmac, randomUUID } from 'crypto';
import { existsSync, mkdirSync, promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { stripVTControlCharacters } from 'util';
import { antigravityLimitMessage } from './antigravity-limit';
import { accountCheckLink, explainSignInFailure, safeSignInOutput } from './antigravity-sign-in-error';
import { isPlanHome, planDataRoot } from './plan-homes';
import { isServerBusy, serverBusy } from '../server/server-busy';

export class AntigravityError extends Error {}

export const ANTIGRAVITY_MODEL = 'antigravity/default';
export const ANTIGRAVITY_NOT_ON_SERVER =
  `Google Antigravity is not installed on the ${brand.shortName} server yet, so Google accounts can’t connect. Ask your admin.`;
const CONNECT_AGAIN = 'Open More, then AI, and connect your Google account (Antigravity) again, then try again.';

const isWin = process.platform === 'win32';

// ---------------------------------------------------------------------------
// The person's private Antigravity folder
// ---------------------------------------------------------------------------

/** Each person's Antigravity folder, apart from their AI plan's and Codex's (disconnecting one never signs out another) */
export function antigravityRoot(planHome: string): string {
  return path.join(planDataRoot(), 'antigravity-plans', path.basename(planHome));
}

/** Where the account in use waits while its owner signs in with a different one */
const previousRoot = (home: string) => `${antigravityRoot(home)}.previous`;

async function ensureRoot(home: string) {
  if (!isPlanHome(home)) throw new AntigravityError('Not an AI plan folder.');
  const root = antigravityRoot(home);
  await fs.mkdir(path.join(root, '.local', 'share', 'keyrings'), { recursive: true, mode: 0o700 });
  await fs.mkdir(path.join(root, '.config'), { recursive: true, mode: 0o700 });
  await fs.mkdir(path.join(root, '.cache'), { recursive: true, mode: 0o700 });
  return root;
}

// ---------------------------------------------------------------------------
// Finding and starting the program
// ---------------------------------------------------------------------------

interface Launch {
  cmd: string;
  prefix: string[];
}

/** LUMEN_AGY_BIN, the copy installed with AI Studio (scripts/install-antigravity.mjs), or one on PATH */
function findAgy(): Launch | null {
  const override = (process.env.LUMEN_AGY_BIN || '').trim();
  if (override && existsSync(override)) {
    return /\.(js|cjs|mjs)$/i.test(override) ? { cmd: process.execPath, prefix: [override] } : { cmd: override, prefix: [] };
  }
  const names = isWin ? ['agy.exe'] : ['agy'];
  const dirs = [
    path.join(process.cwd(), 'vendor', 'antigravity'),
    ...(process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean),
    path.join(os.homedir(), '.local', 'bin'),
  ];
  for (const dir of dirs) for (const n of names) if (existsSync(path.join(dir, n))) return { cmd: path.join(dir, n), prefix: [] };
  return null;
}

export const antigravityInstalled = () => !!findAgy();

function onPath(name: string): boolean {
  return (process.env.PATH || '').split(path.delimiter).some((d) => d && existsSync(path.join(d, name)));
}

/** A private password store is needed (and possible) on a Linux server with D-Bus and GNOME Keyring installed */
const keyringAvailable = () => process.platform === 'linux' && onPath('dbus-run-session') && onPath('gnome-keyring-daemon');

/** The password that locks this person's own password store, derived from the server's secret: never stored */
function keyringPassword(root: string): string {
  const secret = process.env.AI_STUDIO_ENCRYPTION_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || 'ai-studio-antigravity';
  return createHmac('sha256', secret).update(`antigravity-keyring:${path.basename(root)}`).digest('hex');
}

/** Settings the program may see: only what any program needs to run. No key, token or secret of the server's. */
const PASSED_ENV = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|SYSTEMDRIVE|TEMP|TMP|TMPDIR|LANG|LANGUAGE|LC_[A-Z]+|TZ|TERM|HTTPS?_PROXY|NO_PROXY|SSL_CERT_(FILE|DIR)|NODE_EXTRA_CA_CERTS)$/i;

/** Only this person's folder and no AI key of the server's: the program uses their Google sign-in alone */
function agyEnv(root: string): NodeJS.ProcessEnv {
  const env: Record<string, string | undefined> = { NO_COLOR: '1', FORCE_COLOR: '0' };
  for (const [k, v] of Object.entries(process.env)) if (PASSED_ENV.test(k)) env[k] = v;
  // Look up addresses the way the system does. The program's own lookup tries only Google's IPv6 address when it
  // trades the code for the sign-in, and fails on a server without IPv6, such as Railway's default
  // (github.com/google-antigravity/antigravity-cli/issues/2529)
  env.GODEBUG = 'netdns=cgo';
  env.HOME = root;
  env.USERPROFILE = root;
  env.XDG_CONFIG_HOME = path.join(root, '.config');
  env.XDG_CACHE_HOME = path.join(root, '.cache');
  env.XDG_DATA_HOME = path.join(root, '.local', 'share');
  env.XDG_STATE_HOME = path.join(root, '.local', 'state');
  // The password store's private sockets
  env.XDG_RUNTIME_DIR = path.join(root, '.run');
  return env as unknown as NodeJS.ProcessEnv;
}

/**
 * Starts the program for one person. On the server it runs inside its own private D-Bus session with that person's
 * password store unlocked, and the store is closed again when the program ends.
 */
function spawnAgy(root: string, args: string[], cwd: string): ChildProcess | null {
  const launch = findAgy();
  if (!launch) return null;
  const env = agyEnv(root);
  try {
    mkdirSync(env.XDG_RUNTIME_DIR as string, { recursive: true, mode: 0o700 });
  } catch {}
  // Its own process group, so stopping it also stops everything it started (stopAgy)
  const options = { env, cwd, shell: false, windowsHide: true, detached: !isWin, stdio: ['pipe', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe'] };
  if (!keyringAvailable()) return spawn(launch.cmd, [...launch.prefix, ...args], options);
  env.AI_STUDIO_KEYRING_PASSWORD = keyringPassword(root);
  // The password goes in through the environment (never the command line) and is removed before the program starts
  const script =
    'printf "%s" "$AI_STUDIO_KEYRING_PASSWORD" | gnome-keyring-daemon --unlock --components=secrets >/dev/null 2>&1; ' +
    'unset AI_STUDIO_KEYRING_PASSWORD; exec "$@"';
  return spawn('dbus-run-session', ['--', '/bin/sh', '-c', script, 'agy', launch.cmd, ...launch.prefix, ...args], options);
}

/** Stops the program and everything it started: its private D-Bus session, password store and helpers */
function stopAgy(child: ChildProcess) {
  if (!isWin && child.pid) {
    try {
      process.kill(-child.pid, 'SIGTERM');
      const pid = child.pid;
      setTimeout(() => {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {}
      }, 5_000).unref();
      return;
    } catch {}
  }
  try {
    child.kill();
  } catch {}
}

function runAgy(root: string, args: string[], timeoutMs = 30_000): Promise<{ code: number; out: string } | null> {
  const child = spawnAgy(root, args, root);
  if (!child) return Promise.resolve(null);
  return new Promise((resolve) => {
    let out = '';
    const timer = setTimeout(() => stopAgy(child), timeoutMs);
    child.stdin?.end();
    child.stdout?.on('data', (d) => (out = (out + d.toString()).slice(-8000)));
    child.stderr?.on('data', (d) => (out = (out + d.toString()).slice(-8000)));
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ code: 1, out });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, out: stripVTControlCharacters(out).trim() });
    });
  });
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export interface AntigravityStatus {
  installed: boolean;
  signedIn: boolean;
  detail: string;
  /** Which Google account, shortened ("an•••@gmail.com"), when the program says: shown to its owner only */
  account?: string | null;
}

function shortEmail(out: string): string | null {
  const m = out.match(/([A-Z0-9._%+-]+)@([A-Z0-9.-]+\.[A-Z]{2,})/i);
  return m ? `${m[1].slice(0, 2)}•••@${m[2]}` : null;
}

export async function antigravityStatus(home: string): Promise<AntigravityStatus> {
  if (!findAgy()) return { installed: false, signedIn: false, detail: ANTIGRAVITY_NOT_ON_SERVER };
  if (!isPlanHome(home) || !existsSync(antigravityRoot(home))) return { installed: true, signedIn: false, detail: 'Not connected yet.' };
  // Documented: exits with 0 when signed in, 1 otherwise
  const r = await runAgy(antigravityRoot(home), ['login', '--status']);
  const signedIn = r?.code === 0;
  return { installed: true, signedIn, detail: signedIn ? 'Connected' : 'Not connected yet.', account: signedIn ? shortEmail(r?.out ?? '') : null };
}

/**
 * Which Google account is connected, as a hash of its email (never the email itself), when the program says.
 * Null when it can't be told: the program doesn't document where it keeps the account's email.
 */
export async function antigravityAccountHash(home: string): Promise<string | null> {
  if (!isPlanHome(home)) return null;
  const root = antigravityRoot(home);
  const emails: string[] = [];
  const r = await runAgy(root, ['login', '--status']).catch(() => null);
  if (r?.code === 0) emails.push(...(r.out.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || []));
  if (!emails.length) {
    try {
      const raw = JSON.parse(await fs.readFile(path.join(root, '.gemini', 'google_accounts.json'), 'utf8'));
      if (typeof raw?.active === 'string') emails.push(raw.active);
    } catch {}
  }
  const email = (emails[0] || '').trim().toLowerCase();
  return email ? createHash('sha256').update(`ai-studio-antigravity:${email}`).digest('hex') : null;
}

// ---------------------------------------------------------------------------
// Building with it: the program's headless mode, text in, text out
// ---------------------------------------------------------------------------

function friendly(message: string): string {
  if (isServerBusy(message)) return serverBusy('antigravity', message);
  const limit = antigravityLimitMessage(message);
  if (limit) return limit;
  const m = message.trim().split('\n').slice(-4).join('\n') || 'Antigravity reported an error';
  return /auth|sign.?in|log.?in|credential|unauthori[sz]ed|401|403|keyring/i.test(m) ? `${m}\n${CONNECT_AGAIN}` : m;
}

export async function* streamWithAntigravity(opts: {
  system: string;
  prompt: string;
  home: string | null;
  timeoutMs?: number;
}): AsyncGenerator<string> {
  if (!opts.home || !isPlanHome(opts.home)) throw new AntigravityError(`Sign in to ${brand.shortName} first. ${CONNECT_AGAIN}`);
  if (!findAgy()) throw new AntigravityError(ANTIGRAVITY_NOT_ON_SERVER);
  const root = await ensureRoot(opts.home);
  // An empty folder, so the program has no project files to read or change; tools it would need are refused in
  // headless mode (they need approval nobody gives)
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-studio-agy-'));
  const timeoutMs = opts.timeoutMs ?? 15 * 60_000;
  const child = spawnAgy(root, ['--input-format', 'stream-json', '--output-format', 'stream-json'], work);
  if (!child) throw new AntigravityError(ANTIGRAVITY_NOT_ON_SERVER);

  const queue: string[] = [];
  let done = false;
  let failure: Error | null = null;
  let wake: (() => void) | null = null;
  const notify = () => {
    wake?.();
    wake = null;
  };
  let streamed = false;
  let stderr = '';
  let buffer = '';

  const handle = (line: string) => {
    const t = line.trim();
    if (!t.startsWith('{')) return;
    let obj: any;
    try {
      obj = JSON.parse(t);
    } catch {
      return;
    }
    const step = obj?.step_update;
    if (obj?.event === 'step_update' && step?.step_type === 'agent_response' && typeof step.text_delta === 'string' && step.text_delta) {
      streamed = true;
      queue.push(step.text_delta);
      notify();
    } else if (obj?.event === 'result') {
      const result = obj.result || {};
      if (result.status && result.status !== 'SUCCESS') {
        const err = typeof result.error === 'string' ? result.error : result.error?.message;
        failure = new AntigravityError(friendly(String(err || `Antigravity stopped (${result.status})`)));
      } else if (!streamed && typeof result.response === 'string' && result.response) {
        queue.push(result.response);
      }
      // One turn: the reply is complete
      done = true;
      notify();
      child.stdin?.end();
    }
  };

  child.stdout?.on('data', (d) => {
    buffer += d.toString();
    let nl: number;
    while ((nl = buffer.indexOf('\n')) !== -1) {
      handle(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
    }
  });
  child.stderr?.on('data', (d) => (stderr = (stderr + d.toString()).slice(-4000)));
  child.on('error', (e) => {
    failure = new AntigravityError(`Could not start Antigravity: ${e.message}`);
    done = true;
    notify();
  });
  child.on('close', (code) => {
    if (buffer) handle(buffer);
    if (!done && !failure && code !== 0 && !queue.length) {
      failure = new AntigravityError(friendly(stripVTControlCharacters(stderr) || `Antigravity stopped (code ${code})`));
    }
    done = true;
    notify();
  });
  const timer = setTimeout(() => {
    failure = new AntigravityError('Timed out waiting for a reply from Antigravity');
    stopAgy(child);
  }, timeoutMs);

  const content = `${opts.system}\n\n---\n\n${opts.prompt}\n\nDo not run commands, use tools or read or write files. Reply only with the requested output.`;
  child.stdin?.on('error', () => {});
  child.stdin?.write(JSON.stringify({ event: 'user', message: { content } }) + '\n');

  try {
    while (true) {
      if (queue.length) {
        yield queue.shift()!;
        continue;
      }
      if (failure) throw failure;
      if (done) break;
      await new Promise<void>((r) => (wake = r));
    }
    if (failure) throw failure;
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null) stopAgy(child);
    fs.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Connecting a Google account: the program's own sign-in for servers
// ---------------------------------------------------------------------------

const SHOW_TIMEOUT_MS = 30_000;
const LIFETIME_MS = 15 * 60_000;
const FORGET_AFTER_MS = 5 * 60_000;
const MAX_OUTPUT = 32_768;
/** Google's own sign-in pages. Any other link the program prints is never shown. */
const SIGN_IN_HOSTS = ['accounts.google.com', 'antigravity.google'];

type Phase = 'waiting' | 'checking' | 'connected' | 'failed' | 'expired' | 'cancelled';

interface Flow {
  id: string;
  home: string;
  child: ChildProcess | null;
  phase: Phase;
  message: string | null;
  helpLink: string | null;
  link: string | null;
  codeSent: boolean;
  /** The pasted code, only to keep it out of the server's log */
  code: string | null;
  expiresAt: number;
  output: string;
  timers: NodeJS.Timeout[];
  shown: Array<{ resolve: () => void; reject: (e: Error) => void }>;
}

const store = globalThis as typeof globalThis & { __aiStudioAgySignIns?: Map<string, Flow> };
const flows: Map<string, Flow> = (store.__aiStudioAgySignIns ??= new Map());

export interface AntigravitySignInView {
  flowId: string;
  phase: Phase;
  /** Google's sign-in page */
  link: string | null;
  /** The person pasted Google's code and the program is finishing */
  codeSent: boolean;
  expiresAt: string;
  message: string | null;
  /** Google's page for checking this account, when Google asked for that */
  helpLink: string | null;
}

const view = (f: Flow): AntigravitySignInView => ({
  flowId: f.id,
  phase: f.phase,
  link: f.phase === 'waiting' ? f.link : null,
  codeSent: f.codeSent,
  expiresAt: new Date(f.expiresAt).toISOString(),
  message: f.message,
  helpLink: f.phase === 'failed' ? f.helpLink : null,
});

/** Only Google's own https sign-in pages */
export function antigravitySignInLink(value: string): string | null {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return SIGN_IN_HOSTS.some((h) => host === h || host.endsWith(`.${h}`)) ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * What Google shows after sign-in: the code (letters, digits and a few marks such as "4/0Ab…"), or the whole address
 * Google sent the browser back to on Antigravity's own site, which the program also accepts
 */
export function cleanSignInCode(value: unknown): string | null {
  const code = typeof value === 'string' ? value.trim() : '';
  if (/^[A-Za-z0-9/_.~+=-]{6,1024}$/.test(code)) return code;
  if (code.length > 4096 || /\s/.test(code)) return null;
  try {
    const url = new URL(code);
    return url.protocol === 'https:' && url.hostname === 'antigravity.google' && !url.username && !url.password && url.searchParams.get('code') ? url.href : null;
  } catch {
    return null;
  }
}

function later(f: Flow, ms: number, fn: () => void) {
  const t = setTimeout(fn, ms);
  t.unref?.();
  f.timers.push(t);
}

function end(f: Flow, phase: Exclude<Phase, 'waiting' | 'checking'>, message: string | null) {
  if (f.phase !== 'waiting' && f.phase !== 'checking') return;
  f.phase = phase;
  f.message = message;
  f.output = '';
  f.code = null;
  for (const t of f.timers.splice(0)) clearTimeout(t);
  if (f.child && f.child.exitCode === null && f.child.signalCode === null) {
    stopAgy(f.child);
  }
  for (const w of f.shown.splice(0)) {
    if (phase === 'connected') w.resolve();
    else w.reject(new AntigravityError(message || 'The sign-in did not finish. Start again.'));
  }
  const forget = setTimeout(() => {
    if (flows.get(f.home) === f) flows.delete(f.home);
  }, FORGET_AFTER_MS);
  forget.unref?.();
}

async function settle(f: Flow) {
  if (f.phase !== 'waiting' && f.phase !== 'checking') return;
  f.phase = 'checking';
  const s = await antigravityStatus(f.home).catch(() => null);
  if (s?.signedIn) end(f, 'connected', null);
  else if (!f.codeSent) end(f, 'failed', 'The sign-in did not finish. Start again.');
  else {
    const said = stripVTControlCharacters(f.output);
    const why = explainSignInFailure(said);
    console.error(`[antigravity] sign-in failed (${why.kind}): ${safeSignInOutput(said, f.code) || 'the program said nothing'}`);
    if (why.kind === 'verify' || why.kind === 'refused') f.helpLink = accountCheckLink(said);
    end(f, 'failed', why.message);
  }
}

function launch(f: Flow, root: string) {
  const child = spawnAgy(root, ['login', '--no-browser'], root);
  if (!child) return end(f, 'failed', ANTIGRAVITY_NOT_ON_SERVER);
  f.child = child;
  let received = 0;
  const receive = (chunk: Buffer) => {
    if (f.phase !== 'waiting') return;
    // After the code, what the program says explains a sign-in that fails
    if (f.codeSent) {
      f.output = (f.output + chunk.toString('utf8')).slice(-8000);
      return;
    }
    received += chunk.length;
    if (received > MAX_OUTPUT) return end(f, 'failed', 'Antigravity answered with something unexpected. Start again.');
    if (f.link) return;
    f.output += chunk.toString('utf8');
    for (const m of stripVTControlCharacters(f.output).matchAll(/https:\/\/[^\s"'<>]+/g)) {
      const link = antigravitySignInLink(m[0].replace(/[),.;]+$/, ''));
      if (!link) continue;
      f.link = link;
      f.output = '';
      for (const w of f.shown.splice(0)) w.resolve();
      break;
    }
  };
  child.stdout?.on('data', receive);
  child.stderr?.on('data', receive);
  child.stdin?.on('error', () => {});
  child.once('error', (e: NodeJS.ErrnoException) => end(f, 'failed', e.code === 'ENOENT' ? ANTIGRAVITY_NOT_ON_SERVER : `Antigravity could not start on the ${brand.shortName} server.`));
  child.once('close', () => {
    f.child = null;
    void settle(f);
  });
  later(f, SHOW_TIMEOUT_MS, () => {
    if (!f.link) end(f, 'failed', 'Antigravity did not show a Google sign-in page in time. Try again in a moment.');
  });
  later(f, LIFETIME_MS, () => end(f, 'expired', 'This sign-in expired. Start again.'));
}

function waitShown(f: Flow): Promise<void> {
  if (f.link || f.phase === 'connected') return Promise.resolve();
  if (f.phase !== 'waiting') return Promise.reject(new AntigravityError(f.message || 'The sign-in did not finish. Start again.'));
  return new Promise((resolve, reject) => f.shown.push({ resolve, reject }));
}

/** Starts the program's own sign-in in the person's Antigravity folder (or returns the one already open) */
export async function startAntigravitySignIn(home: string): Promise<AntigravitySignInView> {
  const open = flows.get(home);
  if (open && (open.phase === 'waiting' || open.phase === 'checking')) {
    await waitShown(open);
    return view(open);
  }
  const root = await ensureRoot(home);
  const f: Flow = {
    id: randomUUID(),
    home,
    child: null,
    phase: 'waiting',
    message: null,
    helpLink: null,
    link: null,
    codeSent: false,
    code: null,
    expiresAt: Date.now() + LIFETIME_MS,
    output: '',
    timers: [],
    shown: [],
  };
  flows.set(home, f);
  launch(f, root);
  await waitShown(f);
  return view(f);
}

/** Hands the code Google showed the person to the program, which finishes the sign-in by itself */
export function sendAntigravityCode(home: string, flowId: string, code: string): AntigravitySignInView | null {
  const f = flows.get(home);
  if (!f || f.id !== flowId) return null;
  if (f.phase !== 'waiting' || !f.child?.stdin || f.codeSent) return view(f);
  f.codeSent = true;
  f.code = code;
  f.output = '';
  f.child.stdin.write(`${code}\n`);
  // The program ends by itself once it has the code; if it doesn't, it is asked to
  later(f, 60_000, () => {
    if (f.child && f.child.exitCode === null) f.child.stdin?.end();
  });
  return view(f);
}

export function antigravitySignInState(home: string, flowId: string): AntigravitySignInView | null {
  const f = flows.get(home);
  return f && f.id === flowId ? view(f) : null;
}

export function cancelAntigravitySignIn(home: string): void {
  const f = flows.get(home);
  if (f && (f.phase === 'waiting' || f.phase === 'checking')) end(f, 'cancelled', 'Sign-in cancelled.');
}

// ---------------------------------------------------------------------------
// Switching to a different Google account: the one in use is set aside until the new one is connected
// ---------------------------------------------------------------------------

const signInOpen = (home: string) => {
  const phase = flows.get(home)?.phase;
  return phase === 'waiting' || phase === 'checking';
};

/** Sets the connected account aside and starts a sign-in for a different one */
export async function switchAntigravityAccount(home: string): Promise<AntigravitySignInView> {
  if (!isPlanHome(home)) throw new AntigravityError('Not an AI plan folder.');
  if (!signInOpen(home) && existsSync(antigravityRoot(home)) && !existsSync(previousRoot(home))) {
    await fs.rename(antigravityRoot(home), previousRoot(home));
  }
  return startAntigravitySignIn(home);
}

/** A switch was started and its sign-in is over, one way or another: it still has to be finished */
export const antigravitySwitchToFinish = (home: string) => isPlanHome(home) && !signInOpen(home) && existsSync(previousRoot(home));

/** Keeps the new account, or puts the earlier one back when the switch didn't work out */
export async function finishAntigravitySwitch(home: string, keepNew: boolean): Promise<void> {
  if (!antigravitySwitchToFinish(home)) return;
  const gone = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 };
  if (keepNew) return fs.rm(previousRoot(home), gone);
  await fs.rm(antigravityRoot(home), gone);
  await fs.rename(previousRoot(home), antigravityRoot(home));
}

/** The program's own sign-out, then the person's Antigravity folder (and their password store in it) is deleted */
export async function signOutAntigravity(home: string): Promise<void> {
  if (!isPlanHome(home)) throw new AntigravityError('Not an AI plan folder.');
  cancelAntigravitySignIn(home);
  await fs.rm(previousRoot(home), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  const root = antigravityRoot(home);
  if (!existsSync(root)) return;
  await runAgy(root, ['logout']).catch(() => null);
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
