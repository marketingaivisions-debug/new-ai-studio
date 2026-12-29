import { brand } from '@/config/brand';
import path from 'path';
import * as esbuild from 'esbuild';
import { STUDIO_BRIDGE_SOURCE } from '@/lib/sandbox/studio-bridge';
import { previewPath, type PreviewRecord } from './store';

/**
 * Turns a preview's files (a Vite + React + Tailwind app) into one web page.
 *
 * The app's own files are bundled here with esbuild, which only reads and rewrites code: nothing of the app
 * runs on this server. Packages the app imports ("framer-motion", "lucide-react", …) are not bundled: an
 * import map sends the visitor's browser to a public package server for them. Tailwind runs in the browser
 * too. A file the app imports but that doesn't exist (yet) becomes an empty part, so the rest of the page
 * still shows, and the builder is told which ones are missing.
 */

const CDN = (process.env.AI_STUDIO_PACKAGE_CDN || 'https://esm.sh').replace(/\/+$/, '');
/** Served by AI Studio itself: some internet providers can't find cdn.tailwindcss.com. Made by scripts/build-preview-styles.mjs */
const TAILWIND = '/preview-tools/tailwind-3.4.17.js';
const TAILWIND_PLUGINS = ['forms', 'typography', 'aspect-ratio', 'container-queries'];

const CODE_EXTS = ['.jsx', '.tsx', '.js', '.ts', '.mjs', '.cjs', '.json', '.css'];
const ASSET = /\.(svg|png|jpe?g|gif|webp|avif|ico|bmp|mp4|webm|mp3|wav|ogg|woff2?|ttf|otf)$/i;
const ENTRY_GUESSES = ['src/main.jsx', 'src/main.tsx', 'src/main.js', 'src/index.jsx', 'src/index.tsx', 'src/index.js'];

export interface PreviewBuild {
  html: string;
  ok: boolean;
  missing: string[];
}

// One built page per preview, reused while its files don't change
type Cache = Map<string, { version: number; build: PreviewBuild }>;
const shared = globalThis as typeof globalThis & { __aiStudioPreviewBuilds?: Cache };
const cache: Cache = (shared.__aiStudioPreviewBuilds ??= new Map());

export async function buildPreview(rec: PreviewRecord): Promise<PreviewBuild> {
  const hit = cache.get(rec.id);
  if (hit && hit.version === rec.version) return hit.build;
  const version = rec.version;
  const build = await buildPage(rec.id, rec.files);
  cache.set(rec.id, { version, build });
  if (cache.size > 60) cache.delete(cache.keys().next().value as string);
  return build;
}

/** "^11.2.0" → "11", "~0.4.1" → "0.4", "1.2.3" → "1.2.3": a version the package server understands */
export function cdnVersion(range: unknown): string {
  if (typeof range !== 'string') return '';
  const r = range.trim();
  let m = r.match(/^\^?\s*(\d+)\.(\d+)(?:\.\d+)?/);
  if (m && r.startsWith('^')) return m[1] === '0' ? `${m[1]}.${m[2]}` : m[1];
  m = r.match(/^~\s*(\d+)\.(\d+)/);
  if (m) return `${m[1]}.${m[2]}`;
  m = r.match(/^=?\s*(\d+\.\d+\.\d+(?:-[\w.]+)?)$/);
  if (m) return m[1];
  m = r.match(/^>=?\s*(\d+)/);
  if (m) return m[1];
  m = r.match(/^(\d+)(?:\.(\d+))?(?:\.x)?$/);
  if (m) return m[2] ? `${m[1]}.${m[2]}` : m[1];
  return '';
}

/** "@radix-ui/react-dialog/dist/x" → ["@radix-ui/react-dialog", "/dist/x"] */
function splitPackage(spec: string): [string, string] {
  const parts = spec.split('/');
  const n = spec.startsWith('@') ? 2 : 1;
  const rest = parts.slice(n).join('/');
  return [parts.slice(0, n).join('/'), rest ? `/${rest}` : ''];
}

/** The names one file imports (or passes on) from another: `import Hero, { Badge as B } from './Hero'` → Badge */
export function importedNames(source: string, spec: string): string[] {
  const quoted = spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const names = new Set<string>();
  // The part between "import" and "from" never holds quotes, so a match can't run across earlier imports
  const re = new RegExp(`(?:import|export)\\s+([^'"\`;]*?)\\s+from\\s+['"]${quoted}['"]`, 'g');
  for (const m of source.matchAll(re)) {
    const braces = m[1].match(/\{([\s\S]*?)\}/);
    if (!braces) continue;
    for (const part of braces[1].split(',')) {
      const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();
      if (name) names.add(name);
    }
  }
  return Array.from(names);
}

const escapeScript =(s: string) => s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function readEnv(files: Map<string, string>) {
  const env: Record<string, string> = {};
  for (const name of ['.env', '.env.local', '.env.development', '.env.development.local']) {
    const text = files.get(name);
    if (!text) continue;
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?(VITE_[A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) env[m[1]] = m[2].replace(/^(['"])([\s\S]*)\1$/, '$2');
    }
  }
  return env;
}

function readPackageJson(files: Map<string, string>): Record<string, string> {
  try {
    const pkg = JSON.parse(files.get('package.json') || '{}');
    return { ...(pkg.devDependencies || {}), ...(pkg.dependencies || {}) };
  } catch {
    return {};
  }
}

/** The app's start file, as its index.html names it */
function findEntry(files: Map<string, string>, html: string): string | null {
  const m = html.match(/<script[^>]*type=["']module["'][^>]*src=["']\/?([^"'?#]+)["'][^>]*>/i) || html.match(/<script[^>]*src=["']\/?([^"'?#]+)["'][^>]*type=["']module["'][^>]*>/i);
  if (m && files.has(m[1])) return m[1];
  return ENTRY_GUESSES.find((p) => files.has(p)) || null;
}

/** Tailwind's settings from the app's tailwind.config.js, as a script for the browser (plugins dropped) */
function tailwindConfigScript(files: Map<string, string>): { script: string; plugins: string[] } {
  const name = ['tailwind.config.js', 'tailwind.config.cjs', 'tailwind.config.mjs', 'tailwind.config.ts'].find((n) => files.has(n));
  const text = name ? files.get(name)! : '';
  const plugins = TAILWIND_PLUGINS.filter((p) => text.includes(`@tailwindcss/${p}`));
  if (!text) return { script: '', plugins };
  const body = text
    .replace(/^\s*import\s[^;\n]*;?\s*$/gm, '')
    .replace(/^\s*(const|let|var)\s+\w+\s*=\s*require\([^)]*\)\s*;?\s*$/gm, '')
    .replace(/plugins\s*:\s*\[[\s\S]*?\]\s*(,?)/, 'plugins: []$1')
    .replace(/\bsatisfies\s+[\w.]+/g, '')
    .replace(/export\s+default\s+/, 'window.__aiStudioTailwind = ')
    .replace(/module\.exports\s*=\s*/, 'window.__aiStudioTailwind = ')
    .replace(/require\([^)]*\)/g, '{}');
  return { script: `try {\n${body}\n} catch (e) { console.warn('Tailwind settings skipped in the preview:', e); }`, plugins };
}

function shimScript(id: string, publicFiles: string[] = []) {
  const base = previewPath(id).replace(/\/$/, '');
  // Runs before the app. The preview is a locked-down page (no access to AI Studio itself), so the browser
  // gives it no saved storage or cookies: these stand-ins keep apps that use them working. The address bar
  // shows the app's own page path ("/", "/about"), the way it will once published.
  return `(function () {
  var BASE = ${JSON.stringify(base)};
  function mem() { var d = {}; return { getItem: function (k) { k = String(k); return Object.prototype.hasOwnProperty.call(d, k) ? d[k] : null; }, setItem: function (k, v) { d[String(k)] = String(v); }, removeItem: function (k) { delete d[String(k)]; }, clear: function () { d = {}; }, key: function (i) { return Object.keys(d)[i] || null; }, get length() { return Object.keys(d).length; } }; }
  ['localStorage', 'sessionStorage'].forEach(function (n) { try { window[n].getItem('x'); } catch (e) { try { Object.defineProperty(window, n, { value: mem(), configurable: true }); } catch (e2) {} } });
  try { document.cookie; } catch (e) { var jar = {}; try { Object.defineProperty(document, 'cookie', { configurable: true, get: function () { return Object.keys(jar).map(function (k) { return k + '=' + jar[k]; }).join('; '); }, set: function (v) { var p = String(v).split(';')[0]; var i = p.indexOf('='); if (i > 0) jar[p.slice(0, i).trim()] = p.slice(i + 1); } }); } catch (e2) {} }
  var p = location.pathname;
  if (p.indexOf(BASE) === 0) { try { history.replaceState(history.state, '', (p.slice(BASE.length) || '/') + location.search + location.hash); } catch (e) {} }
  window.__AI_STUDIO_PREVIEW__ = BASE;
  // Files of the app's public folder written as "/logo.png" come from this preview, as they will from the published site
  var OWN = ${JSON.stringify(publicFiles.slice(0, 500))};
  if (OWN.length) {
    var own = {}; OWN.forEach(function (f) { own['/' + f] = 1; });
    var fix = function (el, attr) { var v = el.getAttribute(attr); if (v && v.charAt(0) === '/' && v.charAt(1) !== '/' && own[v.split(/[?#]/)[0]]) el.setAttribute(attr, BASE + v); };
    var fixAll = function (root) {
      if (!root || root.nodeType !== 1) return;
      var els = [root].concat(Array.prototype.slice.call(root.querySelectorAll('[src],[poster],link[href],[srcset]')));
      els.forEach(function (el) { ['src', 'poster'].forEach(function (a) { if (el.hasAttribute && el.hasAttribute(a)) fix(el, a); }); if (el.tagName === 'LINK') fix(el, 'href'); if (el.hasAttribute && el.hasAttribute('srcset')) { var v = el.getAttribute('srcset'); var nv = v.split(',').map(function (part) { var t = part.trim(); var u = t.split(' ')[0]; return u.charAt(0) === '/' && u.charAt(1) !== '/' && own[u.split(/[?#]/)[0]] ? part.replace(u, BASE + u) : part; }).join(','); if (nv !== v) el.setAttribute('srcset', nv); } });
    };
    new MutationObserver(function (list) { list.forEach(function (m) { if (m.type === 'attributes') fixAll(m.target); else m.addedNodes.forEach(fixAll); }); }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'poster', 'href', 'srcset'] });
  }
  function tell(m) { try { m.source = 'ai-studio'; if (window.parent !== window) window.parent.postMessage(m, '*'); } catch (e) {} }
  window.__aiStudioTell = tell;
  // A plain link to another page of the app ("/about") opens that page of this preview
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
    var href = a.getAttribute('href') || '';
    if (href.charAt(0) !== '/' || href.charAt(1) === '/') return;
    e.preventDefault();
    location.href = BASE + href;
  });
  var errors = 0;
  function report(message, file) { if (errors++ < 5) tell({ type: 'runtime-error', message: String(message || 'Unknown error').slice(0, 1500), file: file || '' }); }
  window.addEventListener('error', function (e) { report(e.error && e.error.message ? e.error.message : e.message, e.filename); });
  window.addEventListener('unhandledrejection', function (e) { var r = e.reason; report(r && r.message ? r.message : r); });
})();`;
}

/** Runs when the app's code could not load: finds the package that failed, for the message */
const failScript = `window.__aiStudioFailed = function () {
  var map = {}; try { map = JSON.parse(document.querySelector('script[type=importmap]').textContent).imports || {}; } catch (e) {}
  var names = Object.keys(map).filter(function (k) { return k.slice(-1) !== '/'; });
  Promise.all(names.map(function (k) { return fetch(map[k], { method: 'HEAD' }).then(function (r) { return r.ok ? null : k; }, function () { return k; }); })).then(function (bad) {
    bad = bad.filter(Boolean);
    var msg = bad.length ? 'These packages could not be loaded: ' + bad.join(', ') + '. Check the package names, or ask ${brand.shortName} to use other ones.' : 'The app could not start. Check your internet connection and reload the preview.';
    if (window.__aiStudioTell) window.__aiStudioTell({ type: 'build-error', message: msg });
    var d = document.createElement('div'); d.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483647;background:#1f1f23;color:#fff;font:13px/1.5 system-ui,sans-serif;padding:12px 14px;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.25)'; d.textContent = msg; document.body.appendChild(d);
  });
};`;

function errorPage(id: string, title: string, detail: string) {
  const tell = JSON.stringify({ source: 'ai-studio', type: 'build-error', message: `${title}\n${detail}`.slice(0, 3000) });
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>Preview</title>
<style>body{margin:0;font:14px/1.55 system-ui,-apple-system,'Segoe UI',sans-serif;background:#fafafa;color:#1f1f23}main{max-width:720px;margin:48px auto;padding:0 20px}h1{font-size:18px;margin:0 0 6px}p{margin:0 0 14px;color:#55555c}pre{white-space:pre-wrap;word-break:break-word;background:#fff;border:1px solid #e4e4e7;border-radius:10px;padding:14px;font:12.5px/1.5 ui-monospace,Menlo,Consolas,monospace;color:#b42318}</style></head>
<body><main><h1>${escapeHtml(title)}</h1><p>Use <b>Fix error</b> above the preview to have ${brand.shortName} correct it, or describe the change in the chat.</p><pre>${escapeHtml(detail)}</pre></main>
<script>${escapeScript(shimScript(id))}\ntry{parent!==window&&parent.postMessage(${escapeScript(tell)},'*')}catch(e){}</script></body></html>`;
}

async function buildPage(id: string, files: Map<string, string>): Promise<PreviewBuild> {
  const html0 = files.get('index.html') || '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>App</title></head><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>';
  const entry = findEntry(files, html0);
  if (!entry) return { ok: false, missing: [], html: errorPage(id, 'The app has no start file yet', 'index.html should load /src/main.jsx (or main.tsx).') };

  const deps = readPackageJson(files);
  const env = readEnv(files);
  const bare = new Set<string>();
  const missing = new Map<string, string>();
  const publicBase = previewPath(id);

  const tryFile = (base: string): string | null => {
    if (files.has(base) && path.posix.extname(base)) return base;
    for (const ext of CODE_EXTS) if (files.has(base + ext)) return base + ext;
    for (const ext of CODE_EXTS) if (files.has(`${base}/index${ext}`)) return `${base}/index${ext}`;
    if (files.has(base)) return base;
    return null;
  };
  const localPath = (spec: string, importerDir: string): string | null => {
    if (spec.startsWith('@/')) return path.posix.normalize(`src/${spec.slice(2)}`);
    if (spec.startsWith('~/')) return path.posix.normalize(`src/${spec.slice(2)}`);
    if (spec.startsWith('/')) return path.posix.normalize(spec.slice(1));
    if (spec.startsWith('./') || spec.startsWith('../') || spec === '.' || spec === '..') return path.posix.normalize(path.posix.join(importerDir, spec));
    return null;
  };

  const plugin: esbuild.Plugin = {
    name: 'ai-studio-files',
    setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => {
        const [spec, query = ''] = args.path.split('?');
        if (/^(https?:)?\/\//.test(spec) || spec.startsWith('data:')) return { path: args.path, external: true };
        if (args.kind === 'entry-point') return { path: spec, namespace: 'app' };
        const importerDir = args.namespace === 'app' ? path.posix.dirname(args.importer) : 'src';
        const wanted = localPath(spec, importerDir);
        const isCss = args.kind === 'url-token' || args.kind === 'import-rule';
        if (wanted === null) {
          if (isCss) return { path: args.path, external: true };
          if (spec.startsWith('#') || spec.startsWith('node:')) return { path: spec, namespace: 'missing' };
          bare.add(spec);
          return { path: spec, external: true };
        }
        if (wanted.startsWith('../')) return { path: spec, namespace: 'missing' };
        const found = tryFile(wanted);
        if (found && !ASSET.test(found)) return { path: found, namespace: 'app', pluginData: { query } };
        // Pictures and other files: from the app's public folder or its src folder, by address
        const asset = found || (files.has(`public/${wanted}`) ? `public/${wanted}` : null);
        if (asset || ASSET.test(spec)) {
          const url = asset?.endsWith('.svg') ? `data:image/svg+xml;utf8,${encodeURIComponent(files.get(asset)!)}` : `${publicBase}${(asset || wanted).replace(/^public\//, '')}`;
          if (isCss) return { path: url, external: true };
          return { path: url, namespace: 'asset' };
        }
        if (isCss) return { path: args.path, external: true };
        missing.set(wanted, args.importer);
        // One stand-in per importing file, with the names that file takes from it
        return { path: `${wanted}::${args.importer}`, namespace: 'missing', pluginData: { names: importedNames(files.get(args.importer) || '', spec) } };
      });

      b.onLoad({ filter: /.*/, namespace: 'app' }, (args) => {
        const content = files.get(args.path) ?? '';
        const query = (args.pluginData?.query as string) || '';
        if (/(^|&)raw(&|$)/.test(query)) return { contents: `export default ${JSON.stringify(content)}`, loader: 'js' };
        const ext = path.posix.extname(args.path).toLowerCase();
        const loader: esbuild.Loader =
          ext === '.css' ? (/\.module\.css$/i.test(args.path) ? 'local-css' : 'css') : ext === '.json' ? 'json' : ext === '.tsx' ? 'tsx' : ext === '.ts' ? 'ts' : ['.js', '.jsx', '.mjs', '.cjs'].includes(ext) ? 'jsx' : 'text';
        return { contents: content, loader, resolveDir: '/' };
      });

      b.onLoad({ filter: /.*/, namespace: 'asset' }, (args) => ({ contents: `export default ${JSON.stringify(args.path)}`, loader: 'js' }));

      // A part the app uses but that isn't written (yet): shows nothing instead of breaking the whole page
      b.onLoad({ filter: /.*/, namespace: 'missing' }, (args) => {
        const names = ((args.pluginData?.names as string[]) || []).filter((n) => /^[A-Za-z_$][\w$]*$/.test(n) && n !== 'default' && n !== 'Missing');
        const file = path.posix.basename(args.path.split('::')[0]);
        return {
          contents: `const Missing = function () { return null; };
try { console.warn(${JSON.stringify(`[${brand.shortName}] ${file} is missing, so it shows nothing yet.`)}); } catch (e) {}
export default Missing;
${names.map((n) => `export const ${n} = Missing;`).join('\n')}`,
          loader: 'js',
        };
      });
    },
  };

  let js = '';
  let css = '';
  try {
    const result = await esbuild.build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2020',
      outdir: '/out',
      entryNames: 'main',
      jsx: 'automatic',
      jsxImportSource: 'react',
      logLevel: 'silent',
      charset: 'utf8',
      define: {
        'import.meta.env': JSON.stringify({ MODE: 'development', DEV: true, PROD: false, SSR: false, BASE_URL: '/', ...env }),
        'process.env.NODE_ENV': '"development"',
        'process.env': JSON.stringify({ NODE_ENV: 'development', ...env }),
      },
      plugins: [plugin],
    });
    for (const f of result.outputFiles) {
      if (f.path.endsWith('.js')) js = f.text;
      else if (f.path.endsWith('.css')) css = f.text;
    }
  } catch (e) {
    const failure = e as esbuild.BuildFailure;
    const detail = Array.isArray(failure.errors) && failure.errors.length
      ? failure.errors
          .slice(0, 5)
          .map((m) => (m.location ? `${m.location.file.replace(/^app:/, '')}:${m.location.line}:${m.location.column + 1}: ${m.text}\n  ${m.location.lineText}` : m.text))
          .join('\n\n')
      : (e as Error).message;
    return { ok: false, missing: Array.from(missing.keys()), html: errorPage(id, 'This version of the app has a mistake', detail) };
  }

  // Packages: one exact address per import the app uses, plus prefixes for packages that load React's parts
  const reactVersion = cdnVersion(deps.react) || '18';
  const domVersion = cdnVersion(deps['react-dom']) || reactVersion;
  const imports: Record<string, string> = {
    react: `${CDN}/react@${reactVersion}`,
    'react/': `${CDN}/react@${reactVersion}/`,
    'react-dom': `${CDN}/react-dom@${domVersion}`,
    'react-dom/': `${CDN}/react-dom@${domVersion}/`,
  };
  for (const spec of bare) {
    const [name, sub] = splitPackage(spec);
    if (name === 'react' || name === 'react-dom') {
      imports[spec] = `${CDN}/${name}@${name === 'react' ? reactVersion : domVersion}${sub}`;
      continue;
    }
    const v = cdnVersion(deps[name]);
    imports[spec] = `${CDN}/${name}${v ? `@${v}` : ''}${sub}?external=react,react-dom`;
  }

  const tw = tailwindConfigScript(files);
  // External stylesheet imports (web fonts) must come first, outside Tailwind's own processing
  const cssImports: string[] = [];
  css = css.replace(/@import\s+(?:url\()?\s*["']?(https?:\/\/[^"')\s]+)["']?\s*\)?[^;]*;/g, (_m, url) => {
    cssImports.push(`<link rel="stylesheet" href="${escapeHtml(url)}" />`);
    return '';
  });
  const missingList = Array.from(missing.keys());
  const publicFiles = Array.from(files.keys()).filter((f) => f.startsWith('public/')).map((f) => f.slice('public/'.length));

  const head = [
    `<script>${escapeScript(shimScript(id, publicFiles))}</script>`,
    `<script type="importmap">${escapeScript(JSON.stringify({ imports }))}</script>`,
    `<script>${escapeScript(failScript)}</script>`,
    `<script src="${TAILWIND}" data-plugins="${tw.plugins.join(',')}"></script>`,
    tw.script ? `<script>${escapeScript(tw.script)}\nif (window.__aiStudioTailwind && window.tailwind) { try { tailwind.config = window.__aiStudioTailwind; } catch (e) {} }</script>` : '',
    ...cssImports,
    `<style type="text/tailwindcss">${css.replace(/<\/style/gi, '<\\/style')}</style>`,
  ]
    .filter(Boolean)
    .join('\n');
  const tail = [
    `<script type="module" onerror="window.__aiStudioFailed && window.__aiStudioFailed()">${escapeScript(js)}</script>`,
    `<script>${escapeScript(STUDIO_BRIDGE_SOURCE)}</script>`,
    `<script>window.__aiStudioTell && window.__aiStudioTell(${escapeScript(JSON.stringify({ type: 'preview-status', missing: missingList }))});</script>`,
  ].join('\n');

  let html = html0
    // The app's own start script is replaced by the built one, and AI Studio's site script runs only once published
    .replace(/<script\b[^>]*\bsrc=["'](?!https?:|\/\/)[^"']*["'][^>]*>\s*<\/script>/gi, '')
    .replace(/<link\b[^>]*\bhref=["'](?:\/src\/|\.\/src\/)[^"']*\.css["'][^>]*>/gi, '');
  html = /<head(\s[^>]*)?>/i.test(html) ? html.replace(/<head(\s[^>]*)?>/i, (m) => `${m}\n${head}`) : `${head}\n${html}`;
  html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, () => `${tail}\n</body>`) : `${html}\n${tail}`;
  return { ok: true, missing: missingList, html };
}
