import { brand } from '@/config/brand';
import { NextRequest } from 'next/server';
import { isPreviewId, loadPreview } from '@/lib/preview/store';
import { buildPreview } from '@/lib/preview/build';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * The live preview of an app: /preview/<id>/ and any page path under it.
 *
 * Its address is the key (a long random id, like the cloud previews before). Every answer carries a
 * "sandbox" security policy, so the app's code runs as a page of its own, with no access to AI Studio,
 * its sign-in or anyone's data, whether it is shown in the builder or opened in a new tab.
 */

const LOCKED = {
  'Content-Security-Policy': 'sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
};

const TYPES: Record<string, string> = {
  svg: 'image/svg+xml',
  json: 'application/json',
  txt: 'text/plain; charset=utf-8',
  xml: 'application/xml',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  webmanifest: 'application/manifest+json',
  ico: 'image/x-icon',
};

const page = (html: string, status = 200) => new Response(html, { status, headers: { ...LOCKED, 'Content-Type': 'text/html; charset=utf-8' } });

const ENDED = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><title>Preview</title>
<style>body{margin:0;display:grid;place-items:center;min-height:100vh;font:14px/1.5 system-ui,sans-serif;color:#55555c;background:#fafafa}div{max-width:420px;text-align:center;padding:24px}b{color:#1f1f23}</style></head>
<body><div><b>This preview isn’t open right now.</b><br />Open the project again in ${brand.shortName} and its preview comes back with your latest changes.</div>
<script>try{parent!==window&&parent.postMessage({source:'ai-studio',type:'preview-ended'},'*')}catch(e){}</script></body></html>`;

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string; path?: string[] }> }) {
  const { id, path = [] } = await params;
  if (!isPreviewId(id)) return page(ENDED, 404);
  const rec = await loadPreview(id);
  if (!rec) return page(ENDED, 404);

  // A file of the app's public folder (pictures, icons, robots.txt…)
  const sub = path.map((p) => { try { return decodeURIComponent(p); } catch { return p; } }).join("/");
  if (sub && !sub.split('/').some((p) => p === '..' || p === '.')) {
    const file = rec.files.get(`public/${sub}`);
    if (file !== undefined) {
      const ext = sub.split('.').pop()?.toLowerCase() || '';
      return new Response(file, { headers: { ...LOCKED, 'Content-Type': TYPES[ext] || 'text/plain; charset=utf-8' } });
    }
    // An address with a file ending that isn't there: not a page of the app
    if (/\.[a-z0-9]{2,5}$/i.test(sub)) return new Response('Not found', { status: 404, headers: LOCKED });
  }

  try {
    const built = await buildPreview(rec);
    return page(built.html);
  } catch (e) {
    console.error('[preview] build failed:', e);
    return page(`<!DOCTYPE html><html><body style="font:14px system-ui;padding:24px">The preview could not be prepared. Reload to try again.</body></html>`, 500);
  }
}

export const HEAD = GET;
