import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { authForRequest } from '@/lib/auth/server';
import { previewOwner } from '@/lib/auth/visit-server';
import { LUMEN_AUTH_URL } from '@/lib/auth/config';
import { APP_KEY, LUMEN_SDK_PATH, lumenSdkSource } from '@/lib/cloud/lumen-sdk';
import { addSiteScript } from '@/lib/cloud/site-script';

export const dynamic = 'force-dynamic';

/**
 * Writes the Lumen Cloud library (src/lib/lumen.js) into the active sandbox, so the app can use its
 * backend, and the script that counts visits and shows the chat. An app with its own database only
 * gets the script. Only the app's public key is sent here; the address is always this Lumen's own function.
 */
export async function POST(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return NextResponse.json({ error: 'Sign-in is off, so Studio Cloud is unavailable.' }, { status: 400 });
  const { data } = await sb.auth.getUser();
  if (!data.user) return NextResponse.json({ error: 'Sign in again.' }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  if (typeof body.key !== 'string' || !APP_KEY.test(body.key)) return NextResponse.json({ error: 'Invalid app key' }, { status: 400 });

  // This person's own sandbox (keyed by the user id the sign-in service just confirmed)
  const provider = await sandboxManager.getReadyProvider(previewOwner(request, data.user.id));
  if (!provider) return NextResponse.json({ error: 'The sandbox is not ready yet.' }, { status: 409 });

  const url = `${LUMEN_AUTH_URL}/functions/v1/lumen-app`;
  try {
    let changed = false;
    if (body.scriptOnly !== true) {
      const source = lumenSdkSource(url, body.key);
      changed = (await provider.readFile(LUMEN_SDK_PATH).catch(() => null)) !== source;
      if (changed) await provider.writeFile(LUMEN_SDK_PATH, source);
    }
    changed = (await addSiteScript(provider, url, body.key)) || changed;
    return NextResponse.json({ ok: true, path: LUMEN_SDK_PATH, changed });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
