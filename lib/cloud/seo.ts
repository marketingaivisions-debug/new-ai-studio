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

/** Adds title, description, social cards, canonical URL, favicon, robots and analytics to index.html. */
export function applySeo(html: string, seo: SiteSeo, siteUrl: string, gaId?: string) {
  const title = clip(seo.title, 70);
  const description = clip(seo.description, 300);
  const image = safeUrl(seo.image);
  const favicon = safeUrl(seo.favicon);
  const lang = /^[a-z]{2}(-[A-Za-z]{2})?$/.test(seo.language || '') ? seo.language! : '';
  const absolute = (u: string) => (u.startsWith('/') && siteUrl ? siteUrl.replace(/\/$/, '') + u : u);

  let out = html;
  // Remove tags we manage so they're not doubled
  out = out.replace(/<meta\s+[^>]*(name|property)=["'](description|robots|og:[^"']+|twitter:[^"']+)["'][^>]*>\s*/gi, '');
  out = out.replace(/<link\s+[^>]*rel=["']canonical["'][^>]*>\s*/gi, '');
  if (favicon) out = out.replace(/<link\s+[^>]*rel=["'](shortcut )?icon["'][^>]*>\s*/gi, '');
  if (title) {
    out = /<title>[\s\S]*?<\/title>/i.test(out)
      ? out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(title)}</title>`)
      : out.replace(/<head([^>]*)>/i, `<head$1>\n    <title>${esc(title)}</title>`);
  }
  if (lang) {
    out = /<html[^>]*\slang=/i.test(out)
      ? out.replace(/(<html[^>]*\slang=)["'][^"']*["']/i, `$1"${lang}"`)
      : out.replace(/<html/i, `<html lang="${lang}"`);
  }

  const shownTitle = title || (out.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '').trim();
  const tags: string[] = [];
  if (description) tags.push(`<meta name="description" content="${esc(description)}" />`);
  tags.push(`<meta name="robots" content="${seo.noindex ? 'noindex, nofollow' : 'index, follow'}" />`);
  if (siteUrl) tags.push(`<link rel="canonical" href="${esc(siteUrl)}" />`);
  if (favicon) tags.push(`<link rel="icon" href="${esc(favicon)}" />`);
  tags.push(`<meta property="og:type" content="website" />`);
  if (shownTitle) tags.push(`<meta property="og:title" content="${esc(shownTitle)}" />`);
  if (description) tags.push(`<meta property="og:description" content="${esc(description)}" />`);
  if (siteUrl) tags.push(`<meta property="og:url" content="${esc(siteUrl)}" />`);
  if (image) tags.push(`<meta property="og:image" content="${esc(absolute(image))}" />`);
  tags.push(`<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />`);
  if (shownTitle) tags.push(`<meta name="twitter:title" content="${esc(shownTitle)}" />`);
  if (description) tags.push(`<meta name="twitter:description" content="${esc(description)}" />`);
  if (image) tags.push(`<meta name="twitter:image" content="${esc(absolute(image))}" />`);
  if (gaId && GA_ID.test(gaId) && !out.includes('googletagmanager.com/gtag/js')) {
    tags.push(
      `<script async src="https://www.googletagmanager.com/gtag/js?id=${gaId}"></script>`,
      `<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${gaId}');</script>`
    );
  }

  const block = `    <!-- Added by Studio Cloud when publishing -->\n    ${tags.join('\n    ')}\n  `;
  return /<\/head>/i.test(out) ? out.replace(/<\/head>/i, `${block}</head>`) : block + out;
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

/** Serves the single-page app for every path except files and /api functions. */
export const SPA_VERCEL_JSON = JSON.stringify(
  { rewrites: [{ source: '/((?!api/).*)', destination: '/index.html' }] },
  null,
  2
);
