import { spawn, type ChildProcess } from 'child_process';
import { existsSync, promises as fs } from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { SandboxProvider, SandboxInfo, CommandResult } from '../types';
import { appConfig } from '@/config/app.config';
import { withStudioBridge } from '@/lib/sandbox/studio-bridge';

/**
 * Local sandbox: runs the generated Vite + React app on this computer, so Lumen
 * works with only a Claude key (no E2B / Vercel account).
 *
 * Because this is the host machine and not an isolated VM, it is deliberately
 * locked down compared with the cloud providers:
 *  - files can only be written inside the sandbox folder
 *  - no arbitrary shell commands: only "mkdir -p", "npm install <pkgs>" and Vite restarts
 *  - package installs run with --ignore-scripts
 *  - files that Node would execute (vite/postcss config) cannot be replaced, and the
 *    Tailwind config is checked for anything beyond plain configuration
 *  - the dev server listens on 127.0.0.1 only
 *
 * The base dependencies (React, Vite, Tailwind) are installed once into a shared
 * folder; each sandbox is a subfolder that resolves them from its parent, so new
 * sandboxes start in seconds after the first one.
 */

const ROOT = process.env.LUMEN_LOCAL_SANDBOX_DIR || path.join(os.tmpdir(), 'lumen-sandboxes');

export const BASE_PACKAGE_JSON = {
  name: 'lumen-local-sandboxes',
  private: true,
  type: 'module',
  // All regular dependencies: the Next.js server runs with NODE_ENV=production,
  // under which npm would skip devDependencies.
  dependencies: {
    react: '^18.2.0',
    'react-dom': '^18.2.0',
    '@vitejs/plugin-react': '^4.0.0',
    vite: '^4.3.9',
    tailwindcss: '^3.3.0',
    postcss: '^8.4.31',
    autoprefixer: '^10.4.16',
  },
};

const PROTECTED_FILES = new Set(['vite.config.js', 'vite.config.ts', 'vite.config.mjs', 'postcss.config.js', 'postcss.config.cjs', 'package.json']);
const TAILWIND_CONFIG = /^tailwind\.config\.(js|cjs|mjs|ts)$/;
const UNSAFE_CONFIG = /\b(child_process|process\s*\.|require\s*\(|eval\s*\(|new\s+Function|import\s*\(|fs\s*\.|globalThis|__dirname)/;
const PACKAGE_SPEC = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(@[\w.^~<>=*|-]+)?$/i;

let baseInstall: Promise<void> | null = null;

// Several people can have a local sandbox at once: each keeps its own preview port, and its folder is
// never removed by the clean-up of old folders while it is in use. On globalThis so every route bundle
// in this server process shares them.
const localShared = globalThis as typeof globalThis & {
  __aiStudioLocalSandboxes?: { reservedPorts: Set<number>; liveDirs: Set<string> };
};
const { reservedPorts, liveDirs } = (localShared.__aiStudioLocalSandboxes ??= { reservedPorts: new Set(), liveDirs: new Set() });

// Stop every local preview server when Lumen itself exits, so none are left running
const liveViteProcesses = new Set<ChildProcess>();
let exitHookInstalled = false;
function trackVite(child: ChildProcess) {
  liveViteProcesses.add(child);
  child.on('exit', () => liveViteProcesses.delete(child));
  if (!exitHookInstalled) {
    exitHookInstalled = true;
    const killAll = () => liveViteProcesses.forEach((c) => {
      try {
        c.kill();
      } catch {}
    });
    process.once('exit', killAll);
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
      process.once(sig, () => {
        killAll();
        process.exit(0);
      });
    }
  }
}

/** Environment for npm and Vite, without the Next.js server's NODE_ENV=production. */
function childEnv(): NodeJS.ProcessEnv {
  const env: Record<string, string | undefined> = { ...process.env, FORCE_COLOR: '0' };
  delete env.NODE_ENV;
  // Generated apps and their packages never see the secret that unlocks the workspace AI key
  delete env.AI_STUDIO_ENCRYPTION_KEY;
  // Make sure the Node that runs Lumen is on PATH (package setup scripts call `node`)
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  env[pathKey] = [path.dirname(process.execPath), env[pathKey]].filter(Boolean).join(path.delimiter);
  // Next's types mark NODE_ENV as required; child processes must not inherit it here.
  return env as unknown as NodeJS.ProcessEnv;
}

function npmCli(): { cmd: string; prefix: string[] } {
  const nodeDir = path.dirname(process.execPath);
  for (const candidate of [
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ]) {
    if (existsSync(candidate)) return { cmd: process.execPath, prefix: [candidate] };
  }
  return { cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm', prefix: [] };
}

function run(cmd: string, args: string[], cwd: string, timeoutMs = 300_000): Promise<CommandResult> {
  return new Promise((resolve) => {
    const env = childEnv();
    const child = spawn(cmd, args, { cwd, env, shell: false, windowsHide: true });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout?.on('data', (d) => (stdout += d.toString()));
    child.stderr?.on('data', (d) => (stderr += d.toString()));
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ stdout, stderr: stderr + e.message, exitCode: 1, success: false });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ stdout: stdout.slice(-20_000), stderr: stderr.slice(-20_000), exitCode: code ?? 1, success: code === 0 });
    });
  });
}

function npm(args: string[], cwd: string) {
  const { cmd, prefix } = npmCli();
  return run(cmd, [...prefix, ...args], cwd);
}

/** Installs the shared base dependencies once (first sandbox only). */
async function ensureBaseInstall() {
  if (!baseInstall) {
    baseInstall = (async () => {
      await fs.mkdir(ROOT, { recursive: true });
      const pkgPath = path.join(ROOT, 'package.json');
      const wanted = JSON.stringify(BASE_PACKAGE_JSON, null, 2);
      const current = existsSync(pkgPath) ? await fs.readFile(pkgPath, 'utf8') : '';
      const ready = existsSync(path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js')) && current === wanted;
      if (ready) return;
      await fs.writeFile(pkgPath, wanted);
      console.log('[LocalProvider] Installing base packages (first run only, about a minute)...');
      const result = await npm(['install', '--no-audit', '--no-fund', '--loglevel=error'], ROOT);
      if (!result.success) throw new Error(`Could not install base packages: ${result.stderr.slice(-800)}`);
    })().catch((e) => {
      baseInstall = null;
      throw e;
    });
  }
  return baseInstall;
}

/** A free port, reserved for the caller until it releases it (another sandbox starting meanwhile skips it). */
function freePort(start: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const tryPort = (port: number) => {
      if (port > start + 200) return reject(new Error('No free port for the local preview'));
      if (reservedPorts.has(port)) return tryPort(port + 1);
      const srv = net.createServer();
      srv.once('error', () => tryPort(port + 1));
      srv.once('listening', () =>
        srv.close(() => {
          if (reservedPorts.has(port)) return tryPort(port + 1);
          reservedPorts.add(port);
          resolve(port);
        })
      );
      srv.listen(port, '127.0.0.1');
    };
    tryPort(start);
  });
}

async function waitForHttp(url: string, timeoutMs: number) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.status < 500) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

export class LocalProvider extends SandboxProvider {
  private dir = '';
  private port = 0;
  private vite: ChildProcess | null = null;
  private viteLog = '';

  async createSandbox(): Promise<SandboxInfo> {
    await this.terminate();
    // Unique even when two people start a sandbox in the same millisecond
    const sandboxId = `local-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    // Remove sandbox folders older than a day (left behind if Lumen was stopped abruptly), never one in use
    try {
      for (const entry of await fs.readdir(ROOT, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.startsWith('local-')) continue;
        const full = path.join(ROOT, entry.name);
        if (liveDirs.has(full)) continue;
        const { mtimeMs } = await fs.stat(full);
        if (Date.now() - mtimeMs > 24 * 3600_000) await fs.rm(full, { recursive: true, force: true }).catch(() => {});
      }
    } catch {}
    this.dir = path.join(ROOT, sandboxId);
    liveDirs.add(this.dir);
    await fs.mkdir(path.join(this.dir, 'src'), { recursive: true });
    this.port = await freePort(appConfig.e2b.vitePort);
    this.sandboxInfo = { sandboxId, url: `http://localhost:${this.port}`, provider: 'local', createdAt: new Date() };
    this.sandbox = { dir: this.dir };
    return this.sandboxInfo;
  }

  /** Maps paths the AI or other routes use (/home/user/app/..., /vercel/sandbox/...) into this sandbox, refusing anything outside it. */
  private resolve(p: string) {
    if (!this.dir) throw new Error('No active sandbox');
    const rel = p.replace(/\\/g, '/').replace(/^\/(home\/user\/app|vercel\/sandbox)\/?/, '').replace(/^\/+/, '');
    const full = path.resolve(this.dir, rel);
    if (full !== this.dir && !full.startsWith(this.dir + path.sep)) throw new Error(`Path is outside the sandbox: ${p}`);
    return full;
  }

  async setupViteApp(): Promise<void> {
    try {
      await this.setupViteAppInner();
    } catch (e) {
      await this.terminate();
      throw e;
    }
  }

  private async setupViteAppInner(): Promise<void> {
    if (!this.dir) throw new Error('No active sandbox');
    await ensureBaseInstall();

    const files: Record<string, string> = {
      'package.json': JSON.stringify(
        { name: 'sandbox-app', version: '1.0.0', private: true, type: 'module', scripts: { dev: 'vite', build: 'vite build' }, dependencies: {} },
        null,
        2
      ),
      'vite.config.js': withStudioBridge(`import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  server: {
    host: '127.0.0.1',
    port: ${this.port},
    strictPort: true,
    fs: { allow: ['..'] }
  }
})`),
      'tailwind.config.js': `/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: { extend: {} },
  plugins: [],
}`,
      'postcss.config.js': `export default {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
}`,
      'index.html': `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Sandbox App</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>`,
      'src/main.jsx': `import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)`,
      'src/App.jsx': `function App() {
  return (
    <div className="min-h-screen bg-gray-900 text-white flex items-center justify-center p-4">
      <p className="text-lg text-gray-400 text-center">Sandbox ready<br/>Start building your React app with Vite and Tailwind CSS!</p>
    </div>
  )
}

export default App`,
      'src/index.css': `@tailwind base;
@tailwind components;
@tailwind utilities;

body {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, sans-serif;
}`,
    };
    for (const [p, content] of Object.entries(files)) {
      await fs.mkdir(path.dirname(this.resolve(p)), { recursive: true });
      await fs.writeFile(this.resolve(p), content);
    }

    await this.startVite();
  }

  private async startVite() {
    this.stopVite();
    const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
    this.viteLog = '';
    const env = childEnv();
    const child = spawn(process.execPath, [viteBin, '--port', String(this.port), '--strictPort', '--host', '127.0.0.1'], {
      cwd: this.dir,
      env,
      windowsHide: true,
    });
    const append = (d: Buffer) => {
      this.viteLog = (this.viteLog + d.toString()).slice(-20_000);
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    child.on('exit', () => {
      if (this.vite === child) this.vite = null;
    });
    this.vite = child;
    trackVite(child);

    const ok = await waitForHttp(`http://127.0.0.1:${this.port}/`, 45_000);
    if (!ok) throw new Error(`The local preview server did not start.\n${this.viteLog.slice(-1500)}`);
  }

  private stopVite() {
    if (this.vite) {
      try {
        this.vite.kill();
      } catch {}
      this.vite = null;
    }
  }

  async restartViteServer(): Promise<void> {
    if (!this.dir) throw new Error('No active sandbox');
    await this.startVite();
  }

  async writeFile(filePath: string, content: string): Promise<void> {
    const full = this.resolve(filePath);
    const name = path.basename(full);
    const isRootFile = path.dirname(full) === this.dir;
    if (isRootFile && PROTECTED_FILES.has(name)) {
      console.warn(`[LocalProvider] Kept the sandbox's own ${name}; generated version ignored`);
      return;
    }
    if (isRootFile && TAILWIND_CONFIG.test(name) && UNSAFE_CONFIG.test(content)) {
      throw new Error(`${name} contains code that is not plain configuration, so it was not written`);
    }
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content);
  }

  async readFile(filePath: string): Promise<string> {
    return fs.readFile(this.resolve(filePath), 'utf8');
  }

  async deleteFile(filePath: string): Promise<void> {
    const full = this.resolve(filePath);
    if (path.dirname(full) === this.dir && PROTECTED_FILES.has(path.basename(full))) return;
    await fs.rm(full, { force: true });
  }

  async listFiles(directory = '.'): Promise<string[]> {
    const base = this.resolve(directory);
    const out: string[] = [];
    const skip = new Set(['node_modules', '.git', 'dist', 'build', '.vite']);
    const walk = async (d: string) => {
      for (const entry of await fs.readdir(d, { withFileTypes: true })) {
        if (skip.has(entry.name)) continue;
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) await walk(full);
        else out.push(path.relative(base, full).replace(/\\/g, '/'));
      }
    };
    await walk(base);
    return out;
  }

  async installPackages(packages: string[]): Promise<CommandResult> {
    if (!this.dir) throw new Error('No active sandbox');
    const base = Object.keys(BASE_PACKAGE_JSON.dependencies);
    const wanted = Array.from(new Set(packages.map((p) => p.trim()).filter(Boolean)));
    const bad = wanted.filter((p) => !PACKAGE_SPEC.test(p));
    if (bad.length) return { stdout: '', stderr: `Refused invalid package names: ${bad.join(', ')}`, exitCode: 1, success: false };
    const toInstall = wanted.filter((p) => !base.includes(p.replace(/(?!^)@.*$/, '')));
    if (!toInstall.length) return { stdout: 'All packages already available', stderr: '', exitCode: 0, success: true };

    const result = await npm(['install', '--ignore-scripts', '--legacy-peer-deps', '--no-audit', '--no-fund', '--loglevel=error', ...toInstall], this.dir);
    if (result.success && appConfig.packages.autoRestartVite) {
      try {
        await this.restartViteServer();
      } catch (e) {
        result.stderr += `\n${(e as Error).message}`;
      }
    }
    return result;
  }

  /** Only a small, safe set of commands is supported on the host machine. */
  async runCommand(command: string): Promise<CommandResult> {
    if (!this.dir) throw new Error('No active sandbox');
    const cmd = command.trim();
    const ok = (stdout = ''): CommandResult => ({ stdout, stderr: '', exitCode: 0, success: true });

    const mkdir = cmd.match(/^mkdir\s+(?:-p\s+)?(.+)$/);
    if (mkdir) {
      for (const d of mkdir[1].split(/\s+/)) await fs.mkdir(this.resolve(d.replace(/^["']|["']$/g, '')), { recursive: true });
      return ok();
    }
    const install = cmd.match(/^npm\s+(?:install|i|add)\s+(.+)$/);
    if (install) {
      return this.installPackages(install[1].split(/\s+/).filter((a) => !a.startsWith('-')));
    }
    if (/^npm\s+(install|i)$/.test(cmd)) return ok('Dependencies are already installed');
    if (/pkill.*vite/.test(cmd)) {
      this.stopVite();
      return ok();
    }
    if (/npm\s+run\s+dev/.test(cmd)) {
      await this.startVite();
      return ok('Vite started');
    }
    if (cmd === 'pwd') return ok(this.dir);
    return {
      stdout: '',
      stderr: `The local sandbox does not run "${cmd}". Only package installs and dev-server restarts are supported on this computer.`,
      exitCode: 1,
      success: false,
    };
  }

  getSandboxUrl(): string | null {
    return this.sandboxInfo?.url || null;
  }

  getSandboxInfo(): SandboxInfo | null {
    return this.sandboxInfo;
  }

  async terminate(): Promise<void> {
    this.stopVite();
    const dir = this.dir;
    this.dir = '';
    this.sandbox = null;
    this.sandboxInfo = null;
    if (this.port) reservedPorts.delete(this.port);
    this.port = 0;
    if (dir) liveDirs.delete(dir);
    if (dir && dir.startsWith(ROOT + path.sep)) {
      // Give Windows a moment to release file handles held by Vite
      setTimeout(() => fs.rm(dir, { recursive: true, force: true }).catch(() => {}), 1500);
    }
  }

  isAlive(): boolean {
    return !!this.vite && !!this.sandboxInfo;
  }
}
