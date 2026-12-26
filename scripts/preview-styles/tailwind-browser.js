/**
 * Tailwind 3 running in the browser, for live previews (lib/preview/build.ts). It does what Tailwind's own
 * cdn.tailwindcss.com script does, but is served by AI Studio itself: some internet providers can't find that
 * address, and every preview there lost its whole design.
 *
 * It styles <style type="text/tailwindcss"> with the classes found in the app's code and on the page, and again whenever
 * new classes appear. Settings: window.tailwind.config = {…}. Plugins: <script data-plugins="forms,typography">.
 */
import postcss from 'postcss';
import processFeatures from 'tailwindcss/lib/processTailwindFeatures';
import resolve from 'tailwindcss/lib/public/resolve-config';
import forms from '@tailwindcss/forms';
import typography from '@tailwindcss/typography';
import aspectRatio from '@tailwindcss/aspect-ratio';
import containerQueries from '@tailwindcss/container-queries';

// Tailwind's own files are in the older module format: what they export may sit one level down
const processTailwindFeatures = processFeatures.default || processFeatures;
const resolveConfig = resolve.default || resolve;
const PLUGINS = { forms, typography, 'aspect-ratio': aspectRatio, 'container-queries': containerQueries };
const ALL = '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n';

const plugins = (document.currentScript?.dataset.plugins || '').split(',').map((n) => PLUGINS[n]).filter(Boolean);
let config = {};
/** Text that may hold class names: the app's code, then every class seen on the page */
const found = new Set();
const out = document.createElement('style');
out.setAttribute('data-ai-studio-tailwind', '');

function source() {
  let css = Array.from(document.querySelectorAll('style[type="text/tailwindcss"]'), (s) => s.textContent).join('\n');
  // Tailwind 4's one-line form
  css = css.replace(/@import\s+(?:url\()?\s*["']tailwindcss["']\s*\)?[^;]*;/g, ALL);
  if (!/@tailwind\s+utilities|tailwindcss\/utilities/.test(css)) css = /@tailwind\s+base|tailwindcss\/base/.test(css) ? `${css}\n@tailwind utilities;` : ALL + css;
  return css;
}

async function generate(css, settings) {
  const resolved = resolveConfig({ ...settings, content: { files: [] }, plugins: [...(Array.isArray(settings.plugins) ? settings.plugins : []), ...plugins] });
  const changed = Array.from(found, (content) => ({ content, extension: 'html' }));
  const run = processTailwindFeatures(({ createContext }) => () => createContext(resolved, changed));
  const result = await postcss([{ postcssPlugin: 'ai-studio-tailwind', Once: (root, { result }) => run(root, result) }]).process(css, { from: undefined });
  return result.css;
}

async function build() {
  const css = source();
  try {
    return await generate(css, config);
  } catch (e) {
    // One mistake in the app's own styles or settings must not take away the whole design
    console.warn('Some styles were skipped in the preview:', e);
    try {
      return `${await generate(ALL, config)}\n${css.replace(/@(tailwind|apply)[^;]*;/g, '')}`;
    } catch {
      return generate(ALL, {});
    }
  }
}

let timer = 0;
let running = false;
let again = false;
async function update() {
  timer = 0;
  // Nothing of the app has arrived yet: its code or the end of the page starts this again
  if (!found.size && document.readyState === 'loading') return;
  if (running) return void (again = true);
  running = true;
  try {
    out.textContent = await build();
    if (!out.isConnected) document.head.appendChild(out);
  } catch (e) {
    console.error('The preview could not be styled:', e);
  }
  running = false;
  if (again) {
    again = false;
    schedule();
  }
}
function schedule(wait = 0) {
  if (!timer) timer = setTimeout(update, wait);
}

function look(node) {
  if (node.nodeType !== 1) return false;
  let fresh = false;
  const add = (text) => {
    if (text && !found.has(text)) {
      found.add(text);
      fresh = true;
    }
  };
  const one = (el) => {
    if (el === out) return;
    if (el.tagName === 'SCRIPT') return void (el.type === 'module' && add(el.textContent));
    if (el.tagName === 'STYLE') return void (el.type === 'text/tailwindcss' && (fresh = true));
    // One class at a time, so moving parts that switch between known classes cost nothing
    for (const c of el.classList) add(c);
  };
  one(node);
  node.querySelectorAll('[class],script[type=module],style[type="text/tailwindcss"]').forEach(one);
  return fresh;
}

new MutationObserver((changes) => {
  let fresh = false;
  for (const m of changes) {
    if (m.type === 'attributes') fresh = look(m.target) || fresh;
    else if (m.type === 'characterData') fresh = m.target.parentElement?.type === 'text/tailwindcss' || fresh;
    else for (const n of m.addedNodes) fresh = look(n) || fresh;
  }
  if (fresh) schedule(document.readyState === 'loading' ? 0 : 16);
}).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
look(document.documentElement);

window.tailwind = {
  get config() {
    return config;
  },
  set config(next) {
    config = next || {};
    schedule();
  },
};
document.addEventListener('DOMContentLoaded', () => schedule());
schedule();
