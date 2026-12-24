import { brand } from '@/config/brand';
import { SandboxProvider, SandboxInfo, CommandResult } from '../types';
import { withStudioBridge } from '@/lib/sandbox/studio-bridge';
import { STARTER_APP } from '@/lib/sandbox/starter-app';
import {
  appFilePath,
  createPreview,
  deletePreviewFile,
  previewPath,
  releasePreview,
  writePreviewFile,
  type PreviewRecord,
} from '@/lib/preview/store';

/**
 * AI Studio's own preview: no outside service and no program per person.
 *
 * The app's files are kept by AI Studio (lib/preview/store.ts) and the page at /preview/<id>/ builds them
 * into one web page each time it is opened (lib/preview/build.ts, a few hundredths of a second). Packages
 * the app uses load in the visitor's browser from a public package server, so nothing is installed on this
 * server. A preview starts at once, never times out, and keeps working when the server restarts.
 */

/** The files every new app starts with (the same Vite + React + Tailwind setup a published site builds with) */
export function starterFiles(): Record<string, string> {
  return {
    'package.json': JSON.stringify(
      {
        name: 'ai-studio-app',
        version: '1.0.0',
        private: true,
        type: 'module',
        scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' },
        dependencies: { react: '^18.3.1', 'react-dom': '^18.3.1' },
        devDependencies: {
          '@vitejs/plugin-react': '^4.3.4',
          vite: '^5.4.11',
          tailwindcss: '^3.4.17',
          postcss: '^8.4.49',
          autoprefixer: '^10.4.20',
        },
      },
      null,
      2
    ),
    'vite.config.js': withStudioBridge(`import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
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
    <title>My App</title>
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
    'src/App.jsx': STARTER_APP,
    'src/index.css': `@tailwind base;
@tailwind components;
@tailwind utilities;

body {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, sans-serif;
}`,
  };
}

/** Files the preview sets up itself; the AI's versions would break the published build */
const KEPT_FILES = new Set(['vite.config.js', 'vite.config.ts', 'vite.config.mjs', 'postcss.config.js', 'postcss.config.cjs', 'postcss.config.mjs']);
const PACKAGE_SPEC = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(@[\w.^~<>=*|-]+)?$/i;
const ok = (stdout = ''): CommandResult => ({ stdout, stderr: '', exitCode: 0, success: true });

export class StudioProvider extends SandboxProvider {
  private rec: PreviewRecord | null = null;
  /** Whose preview this is; set by the preview manager before the preview is made */
  owner: string | null = null;

  async createSandbox(): Promise<SandboxInfo> {
    await this.terminate();
    this.rec = createPreview(this.owner);
    this.sandboxInfo = { sandboxId: this.rec.id, url: previewPath(this.rec.id), provider: 'studio', createdAt: new Date() };
    this.sandbox = { id: this.rec.id };
    return this.sandboxInfo;
  }

  /** Picks up an existing preview again (after the server restarted), keeping its address */
  attach(rec: PreviewRecord): SandboxInfo {
    this.rec = rec;
    this.owner = rec.owner;
    this.sandboxInfo = { sandboxId: rec.id, url: previewPath(rec.id), provider: 'studio', createdAt: new Date() };
    this.sandbox = { id: rec.id };
    return this.sandboxInfo;
  }

  private need(): PreviewRecord {
    if (!this.rec) throw new Error('No active preview');
    return this.rec;
  }

  async setupViteApp(): Promise<void> {
    const rec = this.need();
    for (const [p, content] of Object.entries(starterFiles())) writePreviewFile(rec, p, content);
  }

  /** Nothing to restart: the preview builds the newest files each time it is opened */
  async restartViteServer(): Promise<void> {}

  async writeFile(filePath: string, content: string): Promise<void> {
    const rec = this.need();
    const p = appFilePath(filePath);
    if (!p.includes('/') && KEPT_FILES.has(p) && rec.files.has(p)) {
      console.warn(`[StudioProvider] Kept the app's own ${p}; generated version ignored`);
      return;
    }
    if (p === 'package.json' && rec.files.has(p)) {
      // Keep the build setup; take only the packages the new version adds
      writePreviewFile(rec, p, mergePackageJson(rec.files.get(p)!, content));
      return;
    }
    writePreviewFile(rec, p, typeof content === 'string' ? content : String(content ?? ''));
  }

  async readFile(filePath: string): Promise<string> {
    const p = appFilePath(filePath);
    const content = this.need().files.get(p);
    if (content === undefined) throw new Error(`File not found: ${p}`);
    return content;
  }

  async deleteFile(filePath: string): Promise<void> {
    const p = appFilePath(filePath);
    if (!p.includes('/') && (KEPT_FILES.has(p) || p === 'package.json')) return;
    deletePreviewFile(this.need(), p);
  }

  async listFiles(directory = '.'): Promise<string[]> {
    const base = appFilePath(directory);
    const prefix = base ? `${base}/` : '';
    return Array.from(this.need().files.keys())
      .filter((p) => !prefix || p.startsWith(prefix))
      .map((p) => p.slice(prefix.length))
      .sort();
  }

  /** Records the packages in package.json; the preview loads them in the browser, nothing is installed here */
  async installPackages(packages: string[]): Promise<CommandResult> {
    const rec = this.need();
    const wanted = Array.from(new Set(packages.map((p) => String(p).trim()).filter(Boolean)));
    const bad = wanted.filter((p) => !PACKAGE_SPEC.test(p));
    if (bad.length) return { stdout: '', stderr: `Refused invalid package names: ${bad.join(', ')}`, exitCode: 1, success: false };
    let pkg: any = {};
    try {
      pkg = JSON.parse(rec.files.get('package.json') || '{}');
    } catch {}
    pkg.dependencies = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {};
    const added: string[] = [];
    for (const spec of wanted) {
      const at = spec.lastIndexOf('@');
      const name = at > 0 ? spec.slice(0, at) : spec;
      const version = at > 0 ? spec.slice(at + 1) : 'latest';
      if (name === 'react' || name === 'react-dom') continue;
      if (pkg.dependencies[name] && version === 'latest') continue;
      pkg.dependencies[name] = version;
      added.push(name);
    }
    if (added.length) writePreviewFile(rec, 'package.json', JSON.stringify(pkg, null, 2));
    return ok(added.length ? `Added ${added.join(', ')}` : 'All packages already available');
  }

  /** There is no shell: the few commands the builder sends are answered here */
  async runCommand(command: string): Promise<CommandResult> {
    const cmd = String(command || '').trim();
    if (/^mkdir\b/.test(cmd)) return ok();
    const install = cmd.match(/^npm\s+(?:install|i|add)\s+(.+)$/);
    if (install) return this.installPackages(install[1].split(/\s+/).filter((a) => a && !a.startsWith('-')));
    if (/^npm\s+(install|i)$/.test(cmd)) return ok('Dependencies are ready');
    if (/pkill|npm\s+run\s+(dev|build)|vite/.test(cmd)) return ok('The preview updates by itself');
    const cat = cmd.match(/^cat\s+(\S+)$/);
    if (cat) {
      try {
        return ok(await this.readFile(cat[1].replace(/^["']|["']$/g, '')));
      } catch (e) {
        return { stdout: '', stderr: (e as Error).message, exitCode: 1, success: false };
      }
    }
    if (cmd === 'pwd') return ok('/home/user/app');
    return { stdout: '', stderr: `The preview does not run "${cmd}". Packages and files are handled by ${brand.shortName}.`, exitCode: 1, success: false };
  }

  getSandboxUrl(): string | null {
    return this.sandboxInfo?.url || null;
  }

  getSandboxInfo(): SandboxInfo | null {
    return this.sandboxInfo;
  }

  async terminate(): Promise<void> {
    if (this.rec) releasePreview(this.rec.id);
    this.rec = null;
    this.sandbox = null;
    this.sandboxInfo = null;
  }

  isAlive(): boolean {
    return !!this.rec;
  }
}

/** package.json after the AI wrote a new one: the existing build setup with the packages of both */
function mergePackageJson(current: string, incoming: string): string {
  let a: any;
  let b: any;
  try {
    a = JSON.parse(current);
    b = JSON.parse(incoming);
  } catch {
    return current;
  }
  const deps = { ...(b?.dependencies || {}), ...(a?.dependencies || {}) };
  for (const [k, v] of Object.entries(b?.dependencies || {})) {
    if (typeof v === 'string' && PACKAGE_SPEC.test(`${k}@${v.replace(/\s/g, '')}`)) deps[k] = v;
    else delete deps[k];
  }
  // React stays the version the app was set up with
  for (const k of ['react', 'react-dom']) if (a?.dependencies?.[k]) deps[k] = a.dependencies[k];
  return JSON.stringify({ ...a, dependencies: deps }, null, 2);
}
