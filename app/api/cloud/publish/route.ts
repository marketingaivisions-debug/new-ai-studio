import { promises as fs } from 'fs';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { BASE_PACKAGE_JSON } from '@/lib/sandbox/providers/local-provider';
import { authForRequest } from '@/lib/auth/server';
import { LUMEN_AUTH_KEY, LUMEN_AUTH_URL } from '@/lib/auth/config';
import { applySeo, findRoutes, isHidden, robotsTxt, sitemapXml, vercelJson, type SiteSeo } from '@/lib/cloud/seo';
import { SITE_SCRIPT_PATH, siteScript, VISIT_RELAY_PATH, visitRelay, withSiteScript } from '@/lib/cloud/site-script';
import { ownerDenied, sandboxOwnerForRequest } from '@/lib/sandbox/owner';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const SKIP = /(^|\/)(node_modules|\.git|\.next|dist|build|\.vite|\.vercel)(\/|$)/;
const PRIVATE = /(^|\/)\.env(\..*)?$|\.(log|pem|key)$/i;
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp3|mp4|webm|wav|ogg|pdf|zip|gz)$/i;
const MAX_BYTES = 20 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the site needs to count visits and show its chat. Without it the site is published all the same. */
async function backendKeys(token: string, appId: unknown): Promise<{ key: string; relay: string } | null> {
  if (typeof appId !== 'string' || !UUID.test(appId)) return null;
  try {
    const res = await fetch(`${LUMEN_AUTH_URL}/functions/v1/lumen-app`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, apikey: LUMEN_AUTH_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'owner.visit_relay', appId }),
      signal: AbortSignal.timeout(20_000),
    });
    const out = await res.json();
    if (!res.ok) throw new Error(out?.error || `Answered with ${res.status}`);
    return out;
  } catch (e) {
    console.warn('[cloud/publish] visits and chat:', (e as Error).message);
    return null;
  }
}

/**
 * Publishes the app in the active sandbox to Lumen Cloud.
 * Gathers the files here (the sandbox runs on this computer), prepares them for hosting
 * (dependencies, SEO tags, robots.txt, sitemap.xml, page routing, visits and chat, pages search
 * engines can read) and hands them to the lumen-cloud function, which holds the hosting credentials.
 */
export async function POST(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return NextResponse.json({ error: 'Sign-in is off, so Studio Cloud is unavailable.' }, { status: 400 });
  const { data: sess } = await sb.auth.getSession();
  const token = sess.session?.access_token;
  if (!token) return NextResponse.json({ error: 'Sign in again to publish.' }, { status: 401 });

  // The app in the signed-in person's own sandbox (their user id as the sign-in service confirms it)
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);
  const provider = sandboxManager.getProvider(who.owner);
  if (!provider) return NextResponse.json({ error: 'There is no app to publish yet. Build something first.' }, { status: 400 });

  const body = await request.json().catch(() => ({}));
  // The preview was replaced meanwhile (another project in another tab): that app must not go onto this site
  if (typeof body.sandboxId === 'string' && body.sandboxId !== sandboxManager.person(who.owner).sandboxId) {
    return NextResponse.json({ error: 'The preview of this project has stopped. Open the project again, then publish.' }, { status: 409 });
  }
  const seo: SiteSeo = body.seo && typeof body.seo === 'object' ? body.seo : {};
  const siteUrl = typeof body.siteUrl === 'string' && /^https:\/\/[^\s"'<>]+$/.test(body.siteUrl) ? body.siteUrl.replace(/\/$/, '') : '';
  const gaId = typeof body.gaId === 'string' ? body.gaId : undefined;

  try {
    const paths: string[] = (await provider.listFiles())
      .map((p: string) => p.replace(/\\/g, '/').replace(/^\.\//, ''))
      .filter((p: string) => p && !SKIP.test(p) && !PRIVATE.test(p));
    if (!paths.includes('index.html') || !paths.includes('package.json')) {
      return NextResponse.json({ error: 'The app is missing index.html or package.json.' }, { status: 400 });
    }

    const out = new Map<string, Buffer>();
    const texts: string[] = [];
    let total = 0;
    for (const p of paths.sort()) {
      let data: Buffer;
      if (BINARY.test(p)) {
        // Binary files are read as bytes when the sandbox is on this computer; remote sandboxes only return text
        if (typeof (provider as any).resolve !== 'function') continue;
        data = await fs.readFile((provider as any).resolve(p));
      } else {
        const text: string = await provider.readFile(p);
        if (/\.(jsx?|tsx?)$/.test(p) && p.startsWith('src/')) texts.push(text);
        data = Buffer.from(text, 'utf8');
      }
      total += data.length;
      if (total > MAX_BYTES) return NextResponse.json({ error: 'The app is larger than 20 MB. Remove large images or videos and try again.' }, { status: 400 });
      out.set(p, data);
    }

    // package.json: local sandboxes share React/Vite/Tailwind from a parent folder, so list them here
    const pkg = JSON.parse(out.get('package.json')!.toString('utf8'));
    const deps = { ...(pkg.dependencies || {}) };
    const dev = pkg.devDependencies || {};
    for (const [name, version] of Object.entries(BASE_PACKAGE_JSON.dependencies)) {
      if (!deps[name] && !dev[name]) deps[name] = version;
    }
    pkg.dependencies = deps;
    let build: string = pkg.scripts?.build || 'vite build';

    // SEO, robots.txt and sitemap.xml
    let html = out.get('index.html')!.toString('utf8');
    const hidden = isHidden(seo, html);
    html = applySeo(html, seo, siteUrl, { name: typeof body.name === 'string' ? body.name : '', gaId });
    if (!out.has('public/robots.txt')) out.set('public/robots.txt', Buffer.from(robotsTxt(siteUrl, hidden)));
    const ownSitemap = !hidden && !out.has('public/sitemap.xml');
    const named = findRoutes(texts);
    if (siteUrl && ownSitemap) out.set('public/sitemap.xml', Buffer.from(sitemapXml(siteUrl, named)));

    // Visits and the chat: the script in the pages, and the small server that knows a visitor's city
    const keys = await backendKeys(token, body.backendId);
    if (keys) {
      const api = `${LUMEN_AUTH_URL}/functions/v1/lumen-app`;
      out.set(SITE_SCRIPT_PATH, Buffer.from(await siteScript(api, keys.key)));
      out.set(VISIT_RELAY_PATH, Buffer.from(visitRelay(api, keys.relay)));
      html = withSiteScript(html);
    }
    out.set('index.html', Buffer.from(html));

    // Every page of the app opens directly (single-page app routing); /api stays for server functions.
    // Unless the site is hidden, the host also writes each page's text into a file of its own.
    if (!out.has('vercel.json')) {
      out.set('vercel.json', Buffer.from(vercelJson(!hidden)));
      if (!hidden) {
        const step = await fs.readFile(path.join(process.cwd(), 'lib', 'cloud', 'prerender.mjs'), 'utf8');
        const filled = { "'%SITE%'": JSON.stringify(siteUrl), "'%SITEMAP%'": ownSitemap ? "'yes'" : "'no'", "'%NAMED%'": JSON.stringify(named) };
        out.set('studio/prerender.mjs', Buffer.from(Object.entries(filled).reduce((text, [mark, value]) => text.replace(mark, () => value), step)));
        build += ' && node studio/prerender.mjs';
      }
    }
    pkg.scripts = { ...(pkg.scripts || {}), build };
    if (!pkg.engines?.node) pkg.engines = { ...(pkg.engines || {}), node: '>=18' };
    out.set('package.json', Buffer.from(JSON.stringify(pkg, null, 2)));

    const files = [...out.entries()].map(([file, data]) => ({ file, data: data.toString('base64') }));
    const res = await fetch(`${LUMEN_AUTH_URL}/functions/v1/lumen-cloud`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, apikey: LUMEN_AUTH_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'publish',
        siteId: typeof body.siteId === 'string' ? body.siteId : undefined,
        name: typeof body.name === 'string' ? body.name : undefined,
        // The name in a new site's address, when the person chose one (used only when there is no site yet)
        address: typeof body.address === 'string' ? body.address : undefined,
        files,
      }),
    });
    const result = await res.json().catch(() => ({ error: `Studio Cloud answered with ${res.status}` }));
    return NextResponse.json({ ...result, fileCount: files.length }, { status: res.status });
  } catch (e) {
    console.error('[cloud/publish]', e);
    return NextResponse.json({ error: (e as Error).message || 'Publishing failed' }, { status: 500 });
  }
}
