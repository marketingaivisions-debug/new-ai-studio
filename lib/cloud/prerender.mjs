/*
 * Written by AI Studio. The host runs this right after it has built the site.
 *
 * An app like this one is an empty page until its code runs, so search engines and AI assistants may
 * see nothing. This draws every page once and saves it as that page's own HTML file. Visitors get the
 * same app as always: it takes over as soon as it has loaded.
 *
 * It can't stop a publish. A page that can't be drawn here stays the way it was built.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import path from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

// Filled in when publishing: the site's address, whether sitemap.xml was made by AI Studio, and the
// addresses named in the app's code
const SITE = '%SITE%' || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '');
const OWN_SITEMAP = '%SITEMAP%' === 'yes';
const NAMED = ['%NAMED%'].flat();

const MAX_PAGES = 200;
const self = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(self), '..');
const dist = path.join(root, 'dist');
const shellFile = path.join(dist, 'studio', 'app.html');
const reportFile = path.join(dist, 'studio', 'pages.json');
const address = (route) => SITE + route;

/** Writes a page with its own address in it, so search engines don't take it for the start page */
function save(route, html) {
  const file = path.join(dist, route, 'index.html');
  if (route !== '/' && fs.existsSync(file)) return false;
  const tags = SITE ? `  <link rel="canonical" href="${address(route)}" />\n    <meta property="og:url" content="${address(route)}" />\n  ` : '';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html.replace(/<\/head>/i, (end) => tags + end));
  return true;
}

// ---------------------------------------------------------------- stand-ins

/** Just enough of a browser for apps that ask for the window while they draw */
function browserAt(route) {
  const nothing = () => {};
  const url = new URL(route, SITE || 'https://example.com');
  const location = { href: url.href, origin: url.origin, protocol: url.protocol, host: url.host, hostname: url.hostname, port: '', pathname: url.pathname, search: '', hash: '', assign: nothing, replace: nothing, reload: nothing, toString: () => url.href };
  const events = { addEventListener: nothing, removeEventListener: nothing, dispatchEvent: () => true };
  const element = (id = '') => ({
    ...events,
    id,
    style: { setProperty: nothing, removeProperty: nothing },
    dataset: {},
    children: [],
    childNodes: [],
    classList: { add: nothing, remove: nothing, toggle: () => false, contains: () => false },
    setAttribute: nothing,
    getAttribute: () => null,
    hasAttribute: () => false,
    removeAttribute: nothing,
    appendChild: (x) => x,
    insertBefore: (x) => x,
    removeChild: (x) => x,
    append: nothing,
    prepend: nothing,
    remove: nothing,
    focus: nothing,
    blur: nothing,
    click: nothing,
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    contains: () => false,
    getContext: () => null,
    getBoundingClientRect: () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }),
  });
  const document = {
    ...element(),
    documentElement: element(),
    body: element(),
    head: element(),
    createElement: () => element(),
    createElementNS: () => element(),
    createTextNode: () => element(),
    createDocumentFragment: () => element(),
    getElementById: element,
    getElementsByTagName: () => [],
    getElementsByClassName: () => [],
    cookie: '',
    title: '',
    referrer: '',
    readyState: 'complete',
    visibilityState: 'visible',
    hidden: false,
    location,
  };
  const store = () => {
    const kept = new Map();
    return {
      get length() {
        return kept.size;
      },
      key: (i) => [...kept.keys()][i] ?? null,
      getItem: (k) => kept.get(String(k)) ?? null,
      setItem: (k, v) => void kept.set(String(k), String(v)),
      removeItem: (k) => void kept.delete(String(k)),
      clear: () => kept.clear(),
    };
  };
  class Watcher {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  class Thing {}
  const own = {
    ...events,
    document,
    location,
    navigator: { userAgent: 'Mozilla/5.0', language: 'en', languages: ['en'], onLine: true, platform: '', maxTouchPoints: 0 },
    history: { state: null, length: 1, pushState: nothing, replaceState: nothing, back: nothing, forward: nothing, go: nothing },
    localStorage: store(),
    sessionStorage: store(),
    matchMedia: (media) => ({ ...events, media, matches: false, addListener: nothing, removeListener: nothing }),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: nothing,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    scrollTo: nothing,
    scrollBy: nothing,
    alert: nothing,
    confirm: () => false,
    prompt: () => null,
    open: () => null,
    innerWidth: 1280,
    innerHeight: 800,
    scrollX: 0,
    scrollY: 0,
    pageXOffset: 0,
    pageYOffset: 0,
    devicePixelRatio: 1,
    screen: { width: 1280, height: 800 },
    IntersectionObserver: Watcher,
    ResizeObserver: Watcher,
    MutationObserver: Watcher,
    HTMLElement: Thing,
    Element: Thing,
    Node: Thing,
    SVGElement: Thing,
    Image: Thing,
    Audio: Thing,
  };
  own.window = own.self = new Proxy(own, { get: (t, k) => (k in t ? t[k] : globalThis[k]), has: (t, k) => k in t || k in globalThis });
  return own;
}

/** Vite plugin: the app's start file hands over its first element, and its addresses come from here */
const standIns = (mainFile) => ({
  name: 'studio-prerender',
  enforce: 'pre',
  resolveId(id, from) {
    if (id === 'studio:app') return '\0studio:app';
    if (isBuiltin(id)) return { id, external: true };
    if (!from || from[0] === '\0' || from.includes('node_modules')) return null;
    if (id === 'react-dom/client') return '\0studio:client';
    return id === 'react-router-dom' || id === 'react-router' ? `\0studio:router:${id}` : null;
  },
  load(id) {
    if (id === '\0studio:app') return `export { renderToPipeableStream } from 'react-dom/server';\nimport ${JSON.stringify(mainFile)};`;
    if (id === '\0studio:client') {
      return `const root = (container) => ({ render(app) { __studio.app = app; __studio.container = container; }, unmount() {} });
export const createRoot = root;
export const hydrateRoot = (container, app) => { const made = root(container); made.render(app); return made; };
export default { createRoot, hydrateRoot };`;
    }
    if (!id.startsWith('\0studio:router:')) return null;
    const name = JSON.stringify(id.slice('\0studio:router:'.length));
    return `import { createElement } from 'react';
import * as real from ${name};
export * from ${name};
const inMemory = ({ children, basename }) => createElement(real.MemoryRouter, { basename, initialEntries: [__studio.path] }, children);
const made = (routes, options) => { __studio.learn(routes); return real.createMemoryRouter(routes, { basename: options?.basename, initialEntries: [__studio.path] }); };
export const BrowserRouter = inMemory;
export const createBrowserRouter = made;
export const HashRouter = (props) => { __studio.onePage(); return inMemory(props); };
export const createHashRouter = (routes, options) => { __studio.onePage(); return made(routes, options); };
export const Routes = (props) => { __studio.learn(real.createRoutesFromElements(props.children)); return createElement(real.Routes, props); };
export const useRoutes = (routes, at) => { __studio.learn(routes); return real.useRoutes(routes, at); };`;
  },
  transform(code, id) {
    if (id.split('?')[0] !== mainFile) return null;
    return { code: code.replace(/(^|[^.\w$'"`])document(?=\s*\.)/g, '$1__studio.document'), map: null };
  },
});

// ---------------------------------------------------------------- drawing

const textOf = (html) =>
  html
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&\w+;|\s+/g, ' ')
    .trim();

async function draw() {
  const until = Date.now() + 60_000;
  const say = (line) => process.stdout.write(`AI Studio: ${line}\n`);
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) console[level] = () => {};
  process.on('uncaughtException', () => {});
  process.on('unhandledRejection', () => {});
  process.env.NODE_ENV = 'production';

  const source = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const main = [...source.matchAll(/<script\b[^>]*>/gi)].map(([tag]) => /\btype=["']module["']/i.test(tag) && tag.match(/\bsrc=["']([^"']+)["']/i)?.[1]).find(Boolean);
  if (!main) throw new Error('The start file was not found.');
  const mainFile = path.join(root, main).replace(/\\/g, '/');

  const { build } = await import('vite');
  const result = await build({
    root,
    mode: 'production',
    logLevel: 'silent',
    plugins: [standIns(mainFile)],
    ssr: { noExternal: true },
    build: {
      ssr: true,
      write: false,
      minify: false,
      sourcemap: false,
      copyPublicDir: false,
      rollupOptions: { input: 'studio:app', output: { format: 'cjs', inlineDynamicImports: true } },
    },
  });
  const { code } = [result].flat()[0].output.find((o) => o.type === 'chunk' && o.isEntry);

  // The whole app is one function, run anew for every page, so no page sees what another one left
  const names = Object.keys(browserAt('/'));
  const start = new Function('__studio', ...names, `return (require, exports, module) => {${code}\n}`);
  const require = createRequire(path.join(root, 'package.json'));

  const shell = fs.readFileSync(shellFile, 'utf8');
  const patterns = new Map();
  const queue = ['/'];
  const seen = new Set(queue);
  let onePage = false;
  const add = (route) => {
    if (onePage || seen.has(route) || !/^\/[\w\-.~/]*$/.test(route) || /^\/(api|studio)(\/|$)|\.\w+$|\/\//.test(route)) return;
    seen.add(route);
    queue.push(route);
  };
  /** Remembers the app's addresses. Those without a changing part are pages to draw. */
  const learn = (routes, base = '') => {
    for (const r of routes ?? []) {
      const own = r?.path ?? '';
      const full = (own[0] === '/' ? own : `${base}/${own}`).replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1');
      if (r?.children?.length) learn(r.children, full);
      if ((!own && !r?.index) || /^\/?\*$/.test(full)) continue;
      const parts = full.split('/').slice(1).map((p) => (p === '*' ? '.*' : p[0] === ':' ? '[^/]+' : p.replace(/[^\w-]/g, '\\$&')));
      patterns.set(full, new RegExp(`^/${parts.join('/')}$`, 'i'));
      if (!/[:*?]/.test(full) && (r.index || !r.children?.length)) add(full);
    }
  };

  async function drawOnce(route, browser) {
    const studio = { path: route, app: null, container: null, document: browserAt(route).document, learn, onePage: () => (onePage = true) };
    const made = { exports: {} };
    start(studio, ...names.map((n) => browser?.[n]))(require, made.exports, made);
    if (!studio.app) throw new Error('The app did not draw anything.');
    const html = await new Promise((done, fail) => {
      const parts = [];
      const sink = new Writable({
        write(chunk, _, next) {
          parts.push(chunk);
          next();
        },
        final(next) {
          done(Buffer.concat(parts).toString('utf8'));
          next();
        },
      });
      let timer = null;
      const { pipe, abort } = made.exports.renderToPipeableStream(studio.app, {
        progressiveChunkSize: 1e9,
        onAllReady() {
          clearTimeout(timer);
          pipe(sink);
        },
        onShellError: fail,
        onError() {},
      });
      // Parts that are still loading after a while show what visitors see while they load
      timer = setTimeout(abort, 4000);
    });
    if (textOf(html).length < 30) throw new Error('There is no text before the data has loaded.');
    const place = new RegExp(`(<(\\w+)\\b[^>]*\\bid=["']${String(studio.container?.id).replace(/[^\w-]/g, '')}["'][^>]*>)\\s*(</\\2>)`, 'i');
    if (!place.test(shell)) throw new Error('The place for the app was not found in index.html.');
    return { html, page: shell.replace(place, (_, open, name, close) => open + html + close) };
  }

  const drawn = new Map();
  const left = [];
  const texts = new Set();
  let withBrowser = false;
  while (queue.length && drawn.size + left.length < MAX_PAGES && Date.now() < until) {
    const route = queue.shift();
    let why = '';
    for (const browser of withBrowser ? [true, false] : [false, true]) {
      try {
        const { html, page } = await drawOnce(route, browser ? browserAt(route) : null);
        withBrowser = browser;
        why = '';
        const text = textOf(html);
        // Without a router, an address that shows the same as another one isn't a page of its own
        if (!patterns.size && texts.has(text)) break;
        texts.add(text);
        drawn.set(route, page);
        // Pages behind a changing part, such as one for every product, are found through their links
        for (const [, href] of html.matchAll(/<a\b[^>]*?\shref="(\/[^"#?]*)/g)) {
          const to = href.replace(/(.)\/$/, '$1');
          if (!patterns.size || [...patterns.values()].some((p) => p.test(to))) add(to);
        }
        break;
      } catch (e) {
        why = String(e?.message ?? e).split('\n')[0].slice(0, 200);
      }
    }
    if (why) left.push({ page: route, why });
    if (route === '/' && !patterns.size && !onePage) {
      // No router: the pages are the addresses the app links to or names. What it shows at an address
      // that doesn't exist, the start page or a "not found", doesn't count as one.
      const nowhere = await drawOnce('/no-such-page-here', withBrowser ? browserAt('/no-such-page-here') : null).catch(() => null);
      if (nowhere) texts.add(textOf(nowhere.html));
      NAMED.forEach(add);
    }
  }

  const written = [...drawn].filter(([route, page]) => save(route, page)).map(([route]) => route);
  if (OWN_SITEMAP && SITE) {
    const today = new Date().toISOString().slice(0, 10);
    const pages = [...new Set(['/', ...written, ...left.map((l) => l.page)])].sort();
    const urls = pages.map((route) => `  <url><loc>${address(route)}</loc><lastmod>${today}</lastmod></url>`).join('\n');
    fs.writeFileSync(path.join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
    // The first time a site is published its address is only known here
    const robots = path.join(dist, 'robots.txt');
    const plain = 'User-agent: *\nAllow: /\n';
    if (fs.existsSync(robots) && fs.readFileSync(robots, 'utf8') === plain) fs.writeFileSync(robots, `${plain}\nSitemap: ${address('/sitemap.xml')}\n`);
  }
  fs.writeFileSync(reportFile, JSON.stringify({ at: new Date().toISOString(), written, left }));
  say(`${written.length} of ${written.length + left.length} pages can be read by search engines without running the app.`);
  for (const l of left.slice(0, 10)) say(`${l.page} stays as it was: ${l.why}`);
}

// ---------------------------------------------------------------- start

if (process.argv[2] === 'draw') {
  // Its own program, so an app that never finishes can be stopped
  await draw().catch((e) => process.stdout.write(`AI Studio: the pages stay as they were built. ${String(e?.message ?? e).split('\n')[0].slice(0, 300)}\n`));
} else if (fs.existsSync(path.join(dist, 'index.html'))) {
  // Every address without a file of its own opens the app itself, not the start page with its text
  const shell = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  fs.mkdirSync(path.dirname(shellFile), { recursive: true });
  fs.writeFileSync(shellFile, shell);
  save('/', shell);
  spawnSync(process.execPath, [self, 'draw'], { cwd: root, stdio: 'inherit', timeout: 90_000, killSignal: 'SIGKILL' });
  if (!fs.existsSync(reportFile)) fs.writeFileSync(reportFile, JSON.stringify({ at: new Date().toISOString(), written: [], left: [{ page: '/', why: 'The pages could not be drawn.' }] }));
}
process.exit(0);
