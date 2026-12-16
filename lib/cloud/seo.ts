/**
 * SEO for published Lumen apps. Applied to the app's files at publish time, so the
 * live site gets the tags while the code in the builder stays as the person wrote it.
 */
export interface SiteSeo {
  title?: string;
  description?: string;
  /** Absolute URL of the share image (1200×630 works best) */
  image?: string;
  /** Absolute URL or a path in the app, such as /favicon.png */
  favicon?: string;
  language?: string;
  /** Keep the site out of search engines */
  noindex?: boolean;
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const clip = (s: string | undefined, n: number) => (s || '').trim().slice(0, n);

const safeUrl = (u: string | undefined) => {
  const v = (u || '').trim();
  if (!v) return '';
  if (v.startsWith('/') && !v.startsWith('//')) return v;
  try {
    const url = new URL(v);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : '';
  } catch {
    return '';
  }
};

const GA_ID = /^G-[A-Z0-9]{4,20}$/;

const NAMES: Record<string, string> = { amp: '&', quot: '"', lt: '<', gt: '>', apos: "'", nbsp: ' ' };
const plain = (s: string) =>
  s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) =>
    name ? NAMES[name.toLowerCase()] ?? all : String.fromCodePoint(Math.min(0x10ffff, parseInt(dec ?? hex, dec ? 10 : 16)))
  );

/** Titles the app templates start with: they say nothing about the app */
const TEMPLATE_TITLE = /^(sandbox app|vite( \+ react)?( \+ ts)?( app)?|react app|my app|app|document|untitled)$/i;

/** What the app's own start page says about itself. Used wherever a setting is empty. */
export function readSeo(html: string): SiteSeo {
  const tags = html.match(/<(?:meta|link)\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi) ?? [];
  const attr = (tag: string, name: string) => {
    const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
    return plain(m?.[1] ?? m?.[2] ?? '').replace(/\s+/g, ' ').trim();
  };
  const meta = (...names: string[]) => {
    for (const name of names) {
      const tag = tags.find((t) => attr(t, 'name') === name || attr(t, 'property') === name);
      if (tag && attr(tag, 'content')) return attr(tag, 'content');
    }
    return '';
  };
  const title = plain(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').replace(/\s+/g, ' ').trim();
  const icon = tags.find((t) => /^<link/i.test(t) && /\bicon\b/i.test(attr(t, 'rel')) && attr(t, 'href'));
  return {
    title: TEMPLATE_TITLE.test(title) ? '' : title,
    description: meta('description', 'og:description'),
    image: meta('og:image', 'twitter:image'),
    favicon: icon && attr(icon, 'href') !== '/vite.svg' ? attr(icon, 'href') : '',
    language: html.match(/<html[^>]*\slang=["']([^"']+)["']/i)?.[1] ?? '',
    noindex: /\bnoindex\b/i.test(meta('robots')),
  };
}

/** Whether the site stays out of search engines: the setting, or else what the page itself says */
export const isHidden = (seo: SiteSeo, html: string) => seo.noindex ?? !!readSeo(html).noindex;

/**
 * Adds title, description, social cards, favicon, robots and analytics to index.html. Every page's own
 * address (canonical link) is added when the host has built the site, see prerender.mjs.
 */
export function applySeo(html: string, seo: SiteSeo, siteUrl: string, { name, gaId }: { name?: string; gaId?: string } = {}) {
  const own = readSeo(html);
  const title = clip(seo.title, 70) || own.title || clip(name, 70);
  const description = clip(seo.description, 300) || own.description;
  const image = safeUrl(seo.image) || safeUrl(own.image);
  const favicon = safeUrl(seo.favicon) || safeUrl(own.favicon);
  const lang = /^[a-z]{2}(-[A-Za-z]{2})?$/.test(seo.language || '') ? seo.language! : '';
  const absolute = (u: string) => (u.startsWith('/') && siteUrl ? siteUrl.replace(/\/$/, '') + u : u);

  let out = html;
  // Remove the tags written below so they're not doubled. Others the page has, such as og:site_name, stay.
  const ours = /\s(name|property)=["'](description|robots|og:(type|title|description|url|image)|twitter:(card|title|description|image))["']/i;
  out = out.replace(/<meta\b(?:"[^"]*"|'[^']*'|[^'">])*>\s*/gi, (tag) => (ours.test(tag) ? '' : tag));
  const links = favicon ? /\srel=["'](canonical|(shortcut )?icon)["']/i : /\srel=["']canonical["']/i;
  out = out.replace(/<link\b(?:"[^"]*"|'[^']*'|[^'">])*>\s*/gi, (tag) => (links.test(tag) ? '' : tag));
  if (title) {
    const tag = `<title>${esc(title)}</title>`;
    out = /<title[^>]*>[\s\S]*?<\/title>/i.test(out)
      ? out.replace(/<title[^>]*>[\s\S]*?<\/title>/i, () => tag)
      : out.replace(/<head\b[^>]*>/i, (head) => `${head}\n    ${tag}`);
  }
  if (lang) {
    out = /<html[^>]*\slang=/i.test(out)
      ? out.replace(/(<html[^>]*\slang=)["'][^"']*["']/i, `$1"${lang}"`)
      : out.replace(/<html/i, `<html lang="${lang}"`);
  }

  const tags: string[] = [];
  if (description) tags.push(`<meta name="description" content="${esc(description)}" />`);
  tags.push(`<meta name="robots" content="${isHidden(seo, html) ? 'noindex, nofollow' : 'index, follow'}" />`);
  if (favicon) tags.push(`<link rel="icon" href="${esc(favicon)}" />`);
  tags.push(`<meta property="og:type" content="website" />`);
  if (title) tags.push(`<meta property="og:title" content="${esc(title)}" />`);
  if (description) tags.push(`<meta property="og:description" content="${esc(description)}" />`);
  if (image) tags.push(`<meta property="og:image" content="${esc(absolute(image))}" />`);
  tags.push(`<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />`);
  if (title) tags.push(`<meta name="twitter:title" content="${esc(title)}" />`);
  if (description) tags.push(`<meta name="twitter:description" content="${esc(description)}" />`);
  if (image) tags.push(`<meta name="twitter:image" content="${esc(absolute(image))}" />`);
  if (gaId && GA_ID.test(gaId) && !out.includes('googletagmanager.com/gtag/js')) {
    tags.push(
      `<script async src="https://www.googletagmanager.com/gtag/js?id=${gaId}"></script>`,
      `<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${gaId}');</script>`
    );
  }

  const block = `    <!-- Added by Studio Cloud when publishing -->\n    ${tags.join('\n    ')}\n  `;
  return /<\/head>/i.test(out) ? out.replace(/<\/head>/i, () => `${block}</head>`) : block + out;
}

/** Routes found in the app's code (React Router style), for the sitemap. */
export function findRoutes(sources: string[]) {
  const routes = new Set<string>(['/']);
  const re = /\bpath\s*[=:]\s*["'`](\/[a-zA-Z0-9\-_/]*)["'`]/g;
  for (const src of sources) {
    for (const m of src.matchAll(re)) {
      const p = m[1].replace(/\/+$/, '') || '/';
      if (!p.includes(':') && !p.includes('*')) routes.add(p);
    }
  }
  return [...routes].sort().slice(0, 500);
}

export function robotsTxt(siteUrl: string, noindex?: boolean) {
  if (noindex) return 'User-agent: *\nDisallow: /\n';
  return `User-agent: *\nAllow: /\n${siteUrl ? `\nSitemap: ${siteUrl.replace(/\/$/, '')}/sitemap.xml\n` : ''}`;
}

export function sitemapXml(siteUrl: string, routes: string[]) {
  const base = siteUrl.replace(/\/$/, '');
  const today = new Date().toISOString().slice(0, 10);
  const urls = routes
    .map((r) => `  <url><loc>${esc(base + (r === '/' ? '/' : r))}</loc><lastmod>${today}</lastmod></url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/**
 * Opens the app for every address that has no file of its own, except /api functions. With pages
 * written out (see prerender.mjs), index.html holds the start page's text, so a copy without it opens.
 */
export const vercelJson = (pages: boolean) =>
  JSON.stringify(
    {
      rewrites: [{ source: '/((?!api/).*)', destination: pages ? '/studio/app.html' : '/index.html' }],
      ...(pages && { headers: [{ source: '/studio/pages.json', headers: [{ key: 'Access-Control-Allow-Origin', value: '*' }] }] }),
    },
    null,
    2
  );
