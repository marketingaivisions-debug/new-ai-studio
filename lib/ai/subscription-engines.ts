/**
 * Use a person's own Claude Code or Codex subscription, the way OpenMausBot does:
 * Lumen runs the official `claude` / `codex` program that is installed and signed in
 * on that person's computer, and reads its output. Lumen never sees, stores or sends
 * their login; the official program talks to Anthropic / OpenAI itself.
 *
 * By default this only works when Lumen runs on the person's own computer: if Lumen were
 * hosted for other people with one sign-in, every visitor would be using the host's
 * subscription, which Anthropic's terms forbid (no routing requests through plan
 * credentials on behalf of users). So `subscriptionsAllowed()` requires a loopback
 * request (localhost) and a non-Vercel server, and can be turned off with
 * LUMEN_SUBSCRIPTIONS=off.
 *
 * With AI_STUDIO_PLAN_SIGN_IN=server, each person instead connects their own plan inside
 * AI Studio (plan-sign-in.ts) and the program runs with `home`: that person's private
 * folder on this server (plan-homes.ts), which Anthropic permits for a person signing in
 * to the unmodified program with their own subscription. Codex works the same way: each person connects their own ChatGPT account (codex-sign-in.ts).
 */
import { brand } from '@/config/brand';
import { imageFileExtension, type PromptImage } from './prompt-images';
import { spawn } from 'child_process';
import { existsSync, promises as fs, readdirSync, readFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { PROVIDER_KEY_ENV_NAMES } from './api-providers';
import { planConfigDir, planDataRoot, plansOnServer } from './plan-homes';
import { isServerBusy, serverBusy } from '../server/server-busy';
import { ANTIGRAVITY_NOT_ON_SERVER, antigravityStatus, streamWithAntigravity } from './antigravity';

/**
 * Codex on this server: each person's sign-in in its own folder, apart from their AI plan's folder (so
 * disconnecting one never signs out the other). `planHome` is their AI plan folder (plan-homes.ts).
 */
export function codexRoot(planHome: string): string {
  return path.join(planDataRoot(), 'codex-plans', path.basename(planHome));
}
export const codexHomeDir = (planHome: string) => path.join(codexRoot(planHome), '.codex');

export type SubscriptionEngine = 'claude-code' | 'codex' | 'antigravity';

export interface SubscriptionModel {
  engine: SubscriptionEngine;
  /** Model passed to the program (Claude Code alias like "opus"), or null for the program's default */
  model: string | null;
}

/**
 * Model ids in Lumen's model list: "claude-code/<model id>" (e.g. "claude-code/claude-opus-5-5", passed to
 * the program's --model), the older aliases "claude-code/opus" / "claude-code/sonnet", and "codex/default"
 */
export function parseSubscriptionModel(id: string): SubscriptionModel | null {
  if (id.startsWith('claude-code/')) return { engine: 'claude-code', model: id.slice('claude-code/'.length) || 'sonnet' };
  if (id.startsWith('codex/')) {
    const m = id.slice('codex/'.length);
    return { engine: 'codex', model: m && m !== 'default' ? m : null };
  }
  // Google Antigravity on the person's own Google account (antigravity.ts): the program's default model
  if (id === 'antigravity/default') return { engine: 'antigravity', model: null };
  return null;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Subscriptions only work for a request made on the same computer that runs Lumen, unless AI plans
 * connect on this server, one private folder per person (the caller then resolves the person's folder
 * from their verified sign-in: planHomeForRequest in lib/auth/ai-account.ts).
 */
export function subscriptionsAllowed(
  request: Request,
  engine: SubscriptionEngine = 'claude-code'
): { ok: true } | { ok: false; reason: string } {
  if ((process.env.LUMEN_SUBSCRIPTIONS || '').toLowerCase() === 'off') {
    return { ok: false, reason: 'Subscription sign-in is turned off on this server (LUMEN_SUBSCRIPTIONS=off).' };
  }
  // Google Antigravity connects only on the AI Studio server, in each person's own folder
  if (engine === 'antigravity' && !plansOnServer()) {
    return { ok: false, reason: `Google Antigravity connects only on the ${brand.shortName} server.` };
  }
  if (plansOnServer()) {
    // Each person connects their own plan (Claude) or ChatGPT account (Codex) in their own folder
    return { ok: true };
  }
  if (process.env.VERCEL) {
    return { ok: false, reason: `Your own AI plan and Codex only work when ${brand.shortName} runs on your own computer.` };
  }
  const host = (request.headers.get('host') || '').toLowerCase();
  const hostname = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0];
  const forwarded = request.headers.get('x-forwarded-for');
  const forwardedLocal = !forwarded || forwarded.split(',').every((ip) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip.trim()));
  if (!LOOPBACK.has(hostname) || !forwardedLocal) {
    return {
      ok: false,
      reason:
        `Your own AI plan and Codex only work on the computer running ${brand.shortName} (open it at http://localhost). They are turned off for other devices so nobody else can use your plan.`,
    };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Finding the installed programs
// ---------------------------------------------------------------------------

interface Launch {
  cmd: string;
  prefix: string[];
  path: string;
}

const isWin = process.platform === 'win32';

function candidateDirs(): string[] {
  const home = os.homedir();
  const fromPath = (process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
  const extra = isWin
    ? [path.join(home, '.local', 'bin'), path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm')]
    : [path.join(home, '.local', 'bin'), '/usr/local/bin', '/opt/homebrew/bin', path.join(home, '.npm-global', 'bin'), path.join(home, '.bun', 'bin')];
  // Last: a copy installed with the app itself (the official npm package), as on a server
  const bundled = path.join(process.cwd(), 'node_modules', '.bin');
  return Array.from(new Set([...fromPath, ...extra, bundled]));
}

/** npm's Windows .cmd shims can't be spawned without a shell; find the real target instead. */
function resolveCmdShim(shimPath: string): Launch | null {
  try {
    const text = readFileSync(shimPath, 'utf8');
    const m = text.match(/%dp0%\\([^"\r\n]+?\.(?:js|cjs|mjs|exe))/i);
    if (!m) return null;
    const target = path.join(path.dirname(shimPath), m[1]);
    if (!existsSync(target)) return null;
    return target.toLowerCase().endsWith('.exe')
      ? { cmd: target, prefix: [], path: target }
      : { cmd: process.execPath, prefix: [target], path: target };
  } catch {
    return null;
  }
}

/**
 * A pinned path like <root>/<version>/<build>/claude.exe stops existing when the program updates
 * itself into a new version folder. Find the same file name in the newest version folder instead.
 */
function newestSibling(pinned: string): string | null {
  try {
    const file = path.basename(pinned);
    const root = path.dirname(path.dirname(path.dirname(pinned)));
    if (!existsSync(root)) return null;
    const versions = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d+(\.\d+)*$/.test(d.name))
      .map((d) => d.name)
      .sort((a, b) => {
        const pa = a.split('.').map(Number);
        const pb = b.split('.').map(Number);
        for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pb[i] || 0) - (pa[i] || 0);
        return 0;
      });
    for (const v of versions) {
      const dir = path.join(root, v);
      for (const build of readdirSync(dir, { withFileTypes: true })) {
        const candidate = path.join(dir, build.name, file);
        if (build.isDirectory() && existsSync(candidate)) return candidate;
      }
    }
  } catch {}
  return null;
}

function findProgram(name: 'claude' | 'codex'): Launch | null {
  let override = process.env[name === 'claude' ? 'LUMEN_CLAUDE_BIN' : 'LUMEN_CODEX_BIN'];
  if (override && !existsSync(override)) override = newestSibling(override) || override;
  if (override && existsSync(override)) {
    if (/\.(js|cjs|mjs)$/i.test(override)) return { cmd: process.execPath, prefix: [override], path: override };
    if (/\.cmd$/i.test(override)) return resolveCmdShim(override);
    return { cmd: override, prefix: [], path: override };
  }
  const names = isWin ? [`${name}.exe`, `${name}.cmd`] : [name];
  for (const dir of candidateDirs()) {
    for (const n of names) {
      const full = path.join(dir, n);
      if (!existsSync(full)) continue;
      if (n.endsWith('.cmd')) {
        const shim = resolveCmdShim(full);
        if (shim) return shim;
        continue;
      }
      return { cmd: full, prefix: [], path: full };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Child process plumbing
// ---------------------------------------------------------------------------

/**
 * Environment without anything that would switch the program from the subscription to API billing.
 * With `home` (AI plans on this server), the program reads and writes only that person's folder, so it
 * signs in, and runs, as them alone.
 */
function subscriptionEnv(engine: SubscriptionEngine, home?: string | null): NodeJS.ProcessEnv {
  const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' };
  delete env.NODE_ENV;
  const strip =
    engine === 'claude-code'
      ? [
          'ANTHROPIC_API_KEY',
          'ANTHROPIC_AUTH_TOKEN',
          'ANTHROPIC_BASE_URL',
          'CLAUDE_CODE_USE_BEDROCK',
          'CLAUDE_CODE_USE_VERTEX',
          'CLAUDE_CODE_USE_FOUNDRY',
          'ANTHROPIC_PROFILE',
          'ANTHROPIC_FEDERATION_RULE_ID',
          'ANTHROPIC_ORGANIZATION_ID',
          'CLAUDE_CODE_OAUTH_TOKEN',
        ]
      : ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL'];
  for (const k of strip) delete env[k];
  // Nor any AI provider key the server has (OpenRouter, Groq, Gemini, the AI Gateway...: lib/ai/api-providers.ts),
  // however its name is capitalized (Windows reads variable names either way)
  for (const k of Object.keys(env)) if (PROVIDER_KEY_ENV_NAMES.includes(k.toUpperCase())) delete env[k];
  // The AI program never sees the secret that unlocks the workspace AI key
  delete env.AI_STUDIO_ENCRYPTION_KEY;
  // Make sure `node` is reachable for npm-installed programs
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  env[pathKey] = [path.dirname(process.execPath), env[pathKey]].filter(Boolean).join(path.delimiter);
  if (home && engine === 'codex') {
    const root = codexRoot(home);
    // The official Codex program keeps this person's ChatGPT sign-in here, and nowhere else
    env.CODEX_HOME = codexHomeDir(home);
    if (!isWin) {
      env.HOME = root;
      env.XDG_CONFIG_HOME = path.join(root, '.config');
      env.XDG_CACHE_HOME = path.join(root, '.cache');
      env.XDG_DATA_HOME = path.join(root, '.local', 'share');
      env.XDG_STATE_HOME = path.join(root, '.local', 'state');
    }
  }
  if (home && engine === 'claude-code') {
    env.CLAUDE_CONFIG_DIR = planConfigDir(home);
    // The published program stays as installed: no self-updates into each person's folder
    env.DISABLE_AUTOUPDATER = '1';
    if (!isWin) {
      // Anything else the program keeps (caches, state) stays in their folder too
      env.HOME = home;
      env.XDG_CONFIG_HOME = path.join(home, '.config');
      env.XDG_CACHE_HOME = path.join(home, '.cache');
      env.XDG_DATA_HOME = path.join(home, '.local', 'share');
      env.XDG_STATE_HOME = path.join(home, '.local', 'state');
    }
  }
  return env as unknown as NodeJS.ProcessEnv;
}

/** An empty folder so the program never reads or acts on project files, settings or hooks. */
async function emptyWorkdir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-ai-'));
  return {
    dir,
    cleanup: () => fs.rm(dir, { recursive: true, force: true }).catch(() => {}),
  };
}

function runOnce(launch: Launch, args: string[], engine: SubscriptionEngine, timeoutMs = 20_000, home?: string | null) {
  return new Promise<{ code: number; out: string }>((resolve) => {
    const child = spawn(launch.cmd, [...launch.prefix, ...args], {
      env: subscriptionEnv(engine, home),
      cwd: os.tmpdir(),
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on('data', (d) => (out += d.toString()));
    child.stderr.on('data', (d) => (out += d.toString()));
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: 1, out: out + e.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, out: out.trim() });
    });
  });
}

/**
 * Streams text from a child process that prints JSON lines. `onLine` turns a parsed
 * line into text to emit (or records errors). Kills the process when the consumer stops.
 */
async function* streamJsonLines(
  launch: Launch,
  args: string[],
  engine: SubscriptionEngine,
  cwd: string,
  stdinText: string,
  onLine: (obj: any, emit: (t: string) => void) => void,
  timeoutMs: number,
  home?: string | null
): AsyncGenerator<string> {
  const child = spawn(launch.cmd, [...launch.prefix, ...args], {
    env: subscriptionEnv(engine, home),
    cwd,
    shell: false,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const queue: string[] = [];
  let done = false;
  let failure: Error | null = null;
  let wake: (() => void) | null = null;
  const notify = () => {
    wake?.();
    wake = null;
  };
  let stderr = '';
  let buffer = '';

  const emit = (t: string) => {
    if (t) {
      queue.push(t);
      notify();
    }
  };
  const handleLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) return;
    try {
      onLine(JSON.parse(trimmed), emit);
    } catch (e) {
      if (e instanceof SubscriptionError) failure = e;
    }
  };

  child.stdout.on('data', (d) => {
    buffer += d.toString();
    let nl: number;
    while ((nl = buffer.indexOf('\n')) !== -1) {
      handleLine(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
    }
  });
  child.stderr.on('data', (d) => (stderr = (stderr + d.toString()).slice(-4000)));
  child.on('error', (e) => {
    failure = new SubscriptionError(`Could not start ${engine === 'claude-code' ? 'the program for your AI plan' : 'Codex'}: ${e.message}`);
    done = true;
    notify();
  });
  child.on('close', (code) => {
    if (buffer) handleLine(buffer);
    if (code !== 0 && !failure && queue.length === 0) {
      const said = stderr.trim().split('\n').slice(-6).join('\n');
      failure = new SubscriptionError(isServerBusy(said) ? serverBusy(engine, said) : said || `exited with code ${code}`);
    }
    done = true;
    notify();
  });

  const timer = setTimeout(() => {
    failure = new SubscriptionError('Timed out waiting for a reply');
    child.kill();
  }, timeoutMs);

  child.stdin.on('error', () => {});
  child.stdin.end(stdinText);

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
    if (child.exitCode === null) child.kill();
  }
}

export class SubscriptionError extends Error {}

// ---------------------------------------------------------------------------
// Engines
// ---------------------------------------------------------------------------

const NOT_INSTALLED: Record<SubscriptionEngine, string> = {
  'claude-code':
    'The program for your AI plan is not installed on this computer. Install it (Windows PowerShell: irm https://claude.ai/install.ps1 | iex), run "claude auth login", then try again.',
  codex: 'Codex is not installed on this computer. Install it with "npm install -g @openai/codex", run "codex login", then try again.',
  antigravity: `Google Antigravity connects only on the ${brand.shortName} server.`,
};

/** AI plans on this server: the program comes with AI Studio, so only an admin can fix a missing one. */
export const CODEX_NOT_ON_SERVER = `Codex is not installed on the ${brand.shortName} server yet, so ChatGPT accounts can’t connect. Ask your admin.`;

export const NOT_INSTALLED_ON_SERVER =
  `The program for AI plans is not installed on the ${brand.shortName} server yet, so AI plans can’t connect. Ask your admin.`;

const CONNECT_AGAIN = 'Open More, then AI, and connect your AI plan again';
const CONNECT_CODEX_AGAIN = 'Open More, then AI, and connect your ChatGPT account (Codex) again';

function authHint(engine: SubscriptionEngine, message: string, onServer = false) {
  const signInTrouble = /auth|login|log in|sign in|credential|unauthori[sz]ed|401|403|subscription/i.test(message);
  if (onServer) {
    const again = engine === 'codex' ? CONNECT_CODEX_AGAIN : CONNECT_AGAIN;
    return signInTrouble && !message.includes(again) ? `${message}\n${again}, then try again.` : message;
  }
  const login = engine === 'claude-code' ? 'claude auth login' : 'codex login';
  if (message.includes('Sign in by running')) return message;
  return signInTrouble ? `${message}\nSign in by running "${login}" in a terminal on this computer, then try again.` : message;
}

/**
 * Generate text with the person's own subscription. Yields text as it arrives.
 * `system` replaces the program's default instructions (Claude Code) or leads the prompt (Codex).
 * `home`: the person's own folder when AI plans connect on this server; their sign-in alone is used.
 */
export async function* streamWithSubscription(opts: {
  engine: SubscriptionEngine;
  model: string | null;
  system: string;
  prompt: string;
  /** Pictures attached to the prompt: Claude Code gets them in its message, Codex as image files */
  images?: PromptImage[];
  timeoutMs?: number;
  home?: string | null;
}): AsyncGenerator<string> {
  const images = opts.images ?? [];
  const home = opts.home ?? null;
  if (opts.engine === 'antigravity') {
    // Its headless mode takes text only
    if (images.length) throw new SubscriptionError('Antigravity can\'t look at pictures here. Remove the picture, or choose another model.');
    try {
      yield* streamWithAntigravity({ system: opts.system, prompt: opts.prompt, home, timeoutMs: opts.timeoutMs });
    } catch (e) {
      throw new SubscriptionError(e instanceof Error ? e.message : 'Antigravity reported an error');
    }
    return;
  }
  const launch = findProgram(opts.engine === 'claude-code' ? 'claude' : 'codex');
  if (!launch) throw new SubscriptionError(home ? (opts.engine === 'codex' ? CODEX_NOT_ON_SERVER : NOT_INSTALLED_ON_SERVER) : NOT_INSTALLED[opts.engine]);
  const timeoutMs = opts.timeoutMs ?? 15 * 60_000;
  const work = await emptyWorkdir();

  try {
    if (opts.engine === 'claude-code') {
      // Long instructions go in a file: Windows limits command lines to ~32K characters
      const systemFile = path.join(work.dir, 'system-prompt.md');
      await fs.writeFile(systemFile, opts.system);
      // With pictures, the message goes in as Claude Code's own JSON message (text and images together)
      const args = [
        '-p',
        ...(images.length ? ['--input-format', 'stream-json'] : ['Follow the request provided on standard input. Reply only with the requested output.']),
        '--output-format', 'stream-json',
        '--verbose',
        '--include-partial-messages',
        '--system-prompt-file', systemFile,
        '--tools', '',
        '--disallowedTools', 'mcp__*',
        '--max-turns', '1',
        '--no-session-persistence',
      ];
      if (opts.model) args.push('--model', opts.model);

      let streamed = false;
      let finalText = '';
      let errorText = '';
      yield* streamJsonLines(
        launch,
        args,
        'claude-code',
        work.dir,
        images.length
          ? JSON.stringify({
              type: 'user',
              message: {
                role: 'user',
                content: [
                  ...images.map((img) => ({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } })),
                  { type: 'text', text: `${opts.prompt}\n\nReply only with the requested output.` },
                ],
              },
            }) + '\n'
          : opts.prompt,
        (obj, emit) => {
          if (obj.type === 'stream_event' && obj.event?.delta?.type === 'text_delta' && typeof obj.event.delta.text === 'string') {
            streamed = true;
            emit(obj.event.delta.text);
          } else if (obj.type === 'system' && obj.subtype === 'api_retry' && obj.error) {
            errorText = String(obj.error);
          } else if (obj.type === 'result') {
            const isError = obj.is_error === true || (typeof obj.subtype === 'string' && obj.subtype.startsWith('error'));
            if (isError) {
              throw new SubscriptionError(
                authHint('claude-code', String(obj.result || errorText || obj.subtype || 'The AI program reported an error'), !!home)
              );
            }
            finalText = typeof obj.result === 'string' ? obj.result : '';
            if (!streamed && finalText) emit(finalText);
          }
        },
        timeoutMs,
        home
      );
      if (!streamed && !finalText && errorText) throw new SubscriptionError(authHint('claude-code', errorText, !!home));
      return;
    }

    // Codex: read-only sandbox in an empty folder, nothing saved, prompt on stdin
    const args = ['exec', '--json', '--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral', '-C', work.dir];
    if (opts.model) args.push('-m', opts.model);
    // Pictures: saved in the empty work folder and attached with Codex's own image option
    for (const [i, img] of images.entries()) {
      const file = path.join(work.dir, `picture-${i + 1}.${imageFileExtension(img)}`);
      await fs.writeFile(file, Buffer.from(img.data, 'base64'));
      args.push('-i', file);
    }
    args.push('-');
    const input = `${opts.system}\n\n---\n\n${opts.prompt}\n\nDo not run commands or read files. Reply only with the requested output.`;
    let wrote = false;
    yield* streamJsonLines(
      launch,
      args,
      'codex',
      work.dir,
      input,
      (obj, emit) => {
        if (obj.type === 'item.completed' && obj.item?.type === 'agent_message' && typeof obj.item.text === 'string') {
          emit((wrote ? '\n' : '') + obj.item.text);
          wrote = true;
        } else if (obj.type === 'turn.failed' || obj.type === 'error') {
          const msg = obj.error?.message || obj.message || 'Codex reported an error';
          throw new SubscriptionError(authHint('codex', String(msg), !!home));
        }
      },
      timeoutMs,
      home
    );
  } catch (e) {
    if (e instanceof SubscriptionError) throw new SubscriptionError(authHint(opts.engine, e.message, !!home));
    throw e;
  } finally {
    work.cleanup();
  }
}

export async function generateWithSubscription(opts: Parameters<typeof streamWithSubscription>[0]) {
  let text = '';
  for await (const t of streamWithSubscription(opts)) text += t;
  return text;
}

// ---------------------------------------------------------------------------
// Status for the AI tab
// ---------------------------------------------------------------------------

export interface EngineStatus {
  installed: boolean;
  path: string | null;
  signedIn: boolean | null; // null = could not tell
  detail: string;
  /** What `claude auth status` reports about the signed-in account (never a token) */
  account?: { email: string | null; plan: string | null; method: string | null; usesApiKey: boolean };
}

/**
 * Whether the program is installed and signed in. With `home` (AI plans on this server) it reads that
 * person's own folder, and never reports the server's file paths or raw output.
 */
export async function engineStatus(engine: SubscriptionEngine, home?: string | null): Promise<EngineStatus> {
  const own = home ?? null;
  if (engine === 'antigravity') {
    if (!own) return { installed: false, path: null, signedIn: false, detail: NOT_INSTALLED.antigravity };
    const s = await antigravityStatus(own);
    return { installed: s.installed, path: null, signedIn: s.signedIn, detail: s.installed ? s.detail : ANTIGRAVITY_NOT_ON_SERVER };
  }
  const launch = findProgram(engine === 'claude-code' ? 'claude' : 'codex');
  if (!launch) {
    return { installed: false, path: null, signedIn: false, detail: own ? (engine === 'codex' ? CODEX_NOT_ON_SERVER : NOT_INSTALLED_ON_SERVER) : NOT_INSTALLED[engine] };
  }

  if (engine === 'codex') {
    // Documented: exits with 0 when logged in
    const { code, out } = await runOnce(launch, ['login', 'status'], 'codex', 20_000, own);
    if (own) {
      // Never the server's paths or raw output; a ChatGPT sign-in only (an API key would bill someone's API account)
      const apiKeyLogin = /api key/i.test(out) && !/chatgpt/i.test(out);
      return {
        installed: true,
        path: null,
        signedIn: code === 0 && !apiKeyLogin,
        detail: code === 0 ? (apiKeyLogin ? 'Signed in with an API key, not a ChatGPT account. Disconnect, then connect your ChatGPT account.' : 'Connected') : 'Not connected yet.',
      };
    }
    const apiKey = /api key/i.test(out) && !/chatgpt/i.test(out);
    return {
      installed: true,
      path: launch.path,
      signedIn: code === 0,
      detail: code === 0 ? (apiKey ? `${out} (this bills your API key, not your ChatGPT plan)` : out || 'Signed in') : out || 'Not signed in. Run "codex login".',
    };
  }

  const { code, out } = await runOnce(launch, ['auth', 'status'], 'claude-code', 20_000, own);
  // `claude auth status` prints JSON like {"loggedIn": true, "authMethod": "claude.ai", ...}
  let json: any = null;
  try {
    json = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
  } catch {}
  if (json && typeof json.loggedIn === 'boolean') {
    const method = String(json.authMethod || '');
    const usesApiKey = /api.?key|console/i.test(method);
    return {
      installed: true,
      path: own ? null : launch.path,
      signedIn: json.loggedIn,
      detail: json.loggedIn
        ? [
            json.email ? `Signed in as ${json.email}` : 'Signed in',
            json.subscriptionType ? `(${json.subscriptionType} plan)` : method ? `(${method})` : '',
            usesApiKey ? '— this login bills an API key, not a subscription plan' : '',
          ].filter(Boolean).join(' ')
        : own
          ? 'Not connected yet.'
          : 'Not signed in. Run "claude auth login".',
      account: json.loggedIn
        ? {
            email: typeof json.email === 'string' ? json.email : null,
            plan: typeof json.subscriptionType === 'string' ? json.subscriptionType : null,
            method: method || null,
            usesApiKey,
          }
        : undefined,
    };
  }
  const negative = /not (logged|signed) in|no (credentials|account)|log ?in required|unauthenticated/i.test(out);
  const signedIn = negative ? false : code === 0 ? true : null;
  if (own) {
    return {
      installed: true,
      path: null,
      signedIn,
      detail: signedIn ? 'Connected' : signedIn === false ? 'Not connected yet.' : 'Could not read your AI plan sign-in. Try again in a moment.',
    };
  }
  return {
    installed: true,
    path: launch.path,
    signedIn,
    detail: out.split('\n').slice(0, 6).join('\n') || (signedIn ? 'Signed in' : 'Run "claude auth login" to sign in.'),
  };
}

// ---------------------------------------------------------------------------
// AI plans on this server: the program in one person's own folder (plan-sign-in.ts)
// ---------------------------------------------------------------------------

/** Starts the official program for one person's folder, with pipes, for its own sign-in. Null when it isn't installed. */
export function spawnPlanProgram(args: string[], home: string, extraEnv: Record<string, string> = {}) {
  const launch = findProgram('claude');
  if (!launch) return null;
  return spawn(launch.cmd, [...launch.prefix, ...args], {
    env: { ...subscriptionEnv('claude-code', home), ...extraEnv },
    cwd: home,
    shell: false,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

/** Starts the official Codex program for one person's Codex folder, with pipes, for its own sign-in. Null when it isn't installed. */
export function spawnCodexProgram(args: string[], home: string) {
  const launch = findProgram('codex');
  if (!launch) return null;
  return spawn(launch.cmd, [...launch.prefix, ...args], {
    env: subscriptionEnv('codex', home),
    cwd: codexRoot(home),
    shell: false,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** Runs one Codex command (such as its own sign-out) in a person's Codex folder. Null when Codex isn't installed. */
export async function runCodexCommand(args: string[], home: string, timeoutMs = 30_000) {
  const launch = findProgram('codex');
  return launch ? runOnce(launch, args, 'codex', timeoutMs, home) : null;
}

/** Runs one program command (such as its own sign-out) in a person's folder. Null when the program isn't installed. */
export async function runPlanCommand(args: string[], home: string, timeoutMs = 30_000) {
  const launch = findProgram('claude');
  return launch ? runOnce(launch, args, 'claude-code', timeoutMs, home) : null;
}
