import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { authForRequest } from '@/lib/auth/server';
import { LUMEN_AUTH_KEY, LUMEN_AUTH_URL } from '@/lib/auth/config';
import { AppProblem, gatherFiles, prepareApp, readChoices } from '@/lib/cloud/publish-files';
import { SITE_SCRIPT_PATH, siteScript, VISIT_RELAY_PATH, visitRelay, withSiteScript } from '@/lib/cloud/site-script';
import { ownerDenied, sandboxOwnerForRequest } from '@/lib/sandbox/owner';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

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
 * Gathers the files and prepares them for hosting (see publish-files.ts), adds visits and chat, and hands
 * them to the lumen-cloud function, which holds the hosting credentials.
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
  await sandboxManager.revive(who.owner).catch(() => {});
  const provider = sandboxManager.getProvider(who.owner);
  if (!provider) return NextResponse.json({ error: 'There is no app to publish yet. Build something first.' }, { status: 400 });

  const body = await request.json().catch(() => ({}));
  // The preview was replaced meanwhile (another project in another tab): that app must not go onto this site
  if (typeof body.sandboxId === 'string' && body.sandboxId !== sandboxManager.person(who.owner).sandboxId) {
    return NextResponse.json({ error: 'The preview of this project has stopped. Open the project again, then publish.' }, { status: 409 });
  }

  try {
    const { files: out, html, stamp } = await prepareApp(await gatherFiles(provider), readChoices(body));

    // Visits and the chat: the script in the pages, and the small server that knows a visitor's city
    const keys = await backendKeys(token, body.backendId);
    if (keys) {
      const api = `${LUMEN_AUTH_URL}/functions/v1/lumen-app`;
      out.set(SITE_SCRIPT_PATH, Buffer.from(await siteScript(api, keys.key)));
      out.set(VISIT_RELAY_PATH, Buffer.from(visitRelay(api, keys.relay)));
      out.set('index.html', Buffer.from(withSiteScript(html)));
    }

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
    return NextResponse.json({ ...result, fileCount: files.length, stamp }, { status: res.status });
  } catch (e) {
    if (e instanceof AppProblem) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error('[cloud/publish]', e);
    return NextResponse.json({ error: (e as Error).message || 'Publishing failed' }, { status: 500 });
  }
}
