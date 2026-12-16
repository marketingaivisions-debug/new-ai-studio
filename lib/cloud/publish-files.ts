import { createHash } from 'node:crypto';
import { promises as fs } from 'fs';
import path from 'path';
import { BASE_PACKAGE_JSON } from '@/lib/sandbox/providers/local-provider';
import { isStudioFile } from '@/lib/ai/app-files';
import { applySeo, findRoutes, isHidden, robotsTxt, sitemapXml, vercelJson, type SiteSeo } from './seo';

/**
 * An app's files as they go to the host. Publishing sends them; the Publish panel uses the same steps to
 * tell whether anything changed since the last publish.
 */

const SKIP = /(^|\/)(node_modules|\.git|\.next|dist|build|\.vite|\.vercel)(\/|$)/;
const PRIVATE = /(^|\/)\.env(\..*)?$|\.(log|pem|key)$/i;
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp3|mp4|webm|wav|ogg|pdf|zip|gz)$/i;
const MAX_BYTES = 20 * 1024 * 1024;
/** How many files are read from the preview at the same time */
const AT_ONCE = 8;

/** Says which publish a site shows. Served with the site, so it is right on every computer. */
export const STAMP_PATH = 'public/studio/version.json';
export const STAMP_ADDRESS = '/studio/version.json';

/** Something about the app itself that keeps it from being published, in words for the person */
export class AppProblem extends Error {}

interface Preview {
  listFiles(): Promise<string[]>;
  readFile(path: string): Promise<string>;
}

/** The app's own files, without what belongs to the preview or must stay private */
export async function gatherFiles(provider: Preview): Promise<Map<string, Buffer>> {
  const paths = (await provider.listFiles())
    .map((p) => p.replace(/\\/g, '/').replace(/^\.\//, ''))
    .filter((p) => p && !SKIP.test(p) && !PRIVATE.test(p))
    .sort();
  if (!paths.includes('index.html') || !paths.includes('package.json')) throw new AppProblem('The app is missing index.html or package.json.');

  const out = new Map<string, Buffer>();
  let total = 0;
  for (let i = 0; i < paths.length; i += AT_ONCE) {
    const some = paths.slice(i, i + AT_ONCE);
    const read = await Promise.all(
      some.map(async (p) => {
        if (!BINARY.test(p)) return Buffer.from(await provider.readFile(p), 'utf8');
        // Binary files are read as bytes when the sandbox is on this computer; remote sandboxes only return text
        const local = provider as Preview & { resolve?: (p: string) => string };
        return typeof local.resolve === 'function' ? fs.readFile(local.resolve(p)) : null;
      }),
    );
    some.forEach((p, n) => {
      const data = read[n];
      if (!data) return;
      total += data.length;
      out.set(p, data);
    });
    if (total > MAX_BYTES) throw new AppProblem('The app is larger than 20 MB. Remove large images or videos and try again.');
  }
  return out;
}

/** What the person chose for the site, as the browser sends it with a publish or a check */
export interface SiteChoices {
  seo: SiteSeo;
  siteUrl: string;
  name: string;
  gaId?: string;
  backendId: string;
  /** The site's connected apps with when each was last saved: new keys need a new publish */
  connectors: string[];
}

export function readChoices(body: Record<string, unknown>): SiteChoices {
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    seo: body.seo && typeof body.seo === 'object' && !Array.isArray(body.seo) ? (body.seo as SiteSeo) : {},
    siteUrl: /^https:\/\/[^\s"'<>]+$/.test(text(body.siteUrl)) ? text(body.siteUrl).replace(/\/$/, '') : '',
    name: text(body.name),
    gaId: text(body.gaId) || undefined,
    backendId: text(body.backendId),
    connectors: Array.isArray(body.connectors) ? body.connectors.filter((c): c is string => typeof c === 'string').slice(0, 100).sort() : [],
  };
}

const SCRIPT_TAG = /\s*<script\b[^>]*\ssrc="\/studio\/site\.js"[^>]*><\/script>/gi;

/** One short text that stays the same for as long as a publish would put the same website online */
function stampOf(files: Map<string, Buffer>, html: string, pkg: { dependencies?: object; devDependencies?: object; scripts?: { build?: string } }, c: SiteChoices) {
  const h = createHash('sha256');
  const add = (name: string, value: string | Buffer) => {
    h.update(`${name}\0${value.length}\0`);
    h.update(value);
  };
  for (const [p, data] of files) {
    // The lock file describes the preview, not the app. AI Studio's own files follow its updates, not the app's.
    if (p === 'package-lock.json' || p === 'package.json' || p === 'index.html' || isStudioFile(p)) continue;
    add(p, data);
  }
  add('index.html', html.replace(SCRIPT_TAG, '').replace(/\s+/g, ' '));
  const sorted = (o: object = {}) => JSON.stringify(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
  add('packages', sorted(pkg.dependencies) + sorted(pkg.devDependencies) + (pkg.scripts?.build ?? ''));
  add('site', JSON.stringify([c.siteUrl, c.backendId, c.connectors, c.gaId ?? '']));
  return h.digest('hex').slice(0, 32);
}

export interface PreparedApp {
  files: Map<string, Buffer>;
  /** The start page with the site's details in it; kept apart because the visits script is still to be added */
  html: string;
  stamp: string;
}

/**
 * Adds what hosting needs: dependencies, SEO tags, robots.txt, sitemap.xml, page routing, and pages that
 * search engines can read. Leaves `own` as it is.
 */
export async function prepareApp(own: Map<string, Buffer>, c: SiteChoices): Promise<PreparedApp> {
  const out = new Map(own);

  // package.json: local sandboxes share React/Vite/Tailwind from a parent folder, so list them here
  const pkg = JSON.parse(out.get('package.json')!.toString('utf8'));
  const deps = { ...(pkg.dependencies || {}) };
  const dev = pkg.devDependencies || {};
  for (const [name, version] of Object.entries(BASE_PACKAGE_JSON.dependencies)) {
    if (!deps[name] && !dev[name]) deps[name] = version;
  }
  pkg.dependencies = deps;

  // SEO, robots.txt and sitemap.xml
  const start = out.get('index.html')!.toString('utf8');
  const hidden = isHidden(c.seo, start);
  const html = applySeo(start, c.seo, c.siteUrl, { name: c.name, gaId: c.gaId });
  const stamp = stampOf(own, html, pkg, c);
  if (!out.has('public/robots.txt')) out.set('public/robots.txt', Buffer.from(robotsTxt(c.siteUrl, hidden)));
  const ownSitemap = !hidden && !out.has('public/sitemap.xml');
  const named = findRoutes([...own].filter(([p]) => p.startsWith('src/') && /\.(jsx?|tsx?)$/.test(p)).map(([, data]) => data.toString('utf8')));
  if (c.siteUrl && ownSitemap) out.set('public/sitemap.xml', Buffer.from(sitemapXml(c.siteUrl, named)));

  // Every page of the app opens directly (single-page app routing); /api stays for server functions.
  // Unless the site is hidden, the host also writes each page's text into a file of its own.
  let build: string = pkg.scripts?.build || 'vite build';
  if (!out.has('vercel.json')) {
    out.set('vercel.json', Buffer.from(vercelJson(!hidden)));
    if (!hidden) {
      const step = await fs.readFile(path.join(process.cwd(), 'lib', 'cloud', 'prerender.mjs'), 'utf8');
      const filled = { "'%SITE%'": JSON.stringify(c.siteUrl), "'%SITEMAP%'": ownSitemap ? "'yes'" : "'no'", "'%NAMED%'": JSON.stringify(named) };
      out.set('studio/prerender.mjs', Buffer.from(Object.entries(filled).reduce((text, [mark, value]) => text.replace(mark, () => value), step)));
      build += ' && node studio/prerender.mjs';
    }
  }
  pkg.scripts = { ...(pkg.scripts || {}), build };
  if (!pkg.engines?.node) pkg.engines = { ...(pkg.engines || {}), node: '>=18' };
  out.set('package.json', Buffer.from(JSON.stringify(pkg, null, 2)));
  out.set('index.html', Buffer.from(html));
  out.set(STAMP_PATH, Buffer.from(JSON.stringify({ version: stamp })));
  return { files: out, html, stamp };
}

/** Which publish a live site shows now. Null when it can't say: it is offline, or was published before this existed. */
export async function liveStamp(url: string): Promise<string | null> {
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(url.replace(/\/$/, ''))) return null;
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}${STAMP_ADDRESS}?at=${Date.now()}`, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(6000) });
    const version = res.ok ? (await res.json())?.version : null;
    return typeof version === 'string' && /^[a-f0-9]{32}$/.test(version) ? version : null;
  } catch {
    return null;
  }
}
