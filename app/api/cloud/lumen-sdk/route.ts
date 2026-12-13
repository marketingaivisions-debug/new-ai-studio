import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { authForRequest } from '@/lib/auth/server';
import { LUMEN_AUTH_URL } from '@/lib/auth/config';
import { APP_KEY, LUMEN_SDK_PATH, lumenSdkSource } from '@/lib/cloud/lumen-sdk';

export const dynamic = 'force-dynamic';

/**
 * Writes the Lumen Cloud library (src/lib/lumen.js) into the active sandbox, so the app can use its
 * backend. Only the app's public key is sent here; the address is always this Lumen's own function.
 */
export async function POST(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return NextResponse.json({ error: 'Sign-in is off, so Studio Cloud is unavailable.' }, { status: 400 });
  const { data } = await sb.auth.getUser();
  if (!data.user) return NextResponse.json({ error: 'Sign in again.' }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  if (typeof body.key !== 'string' || !APP_KEY.test(body.key)) return NextResponse.json({ error: 'Invalid app key' }, { status: 400 });

  // This person's own sandbox (keyed by the user id the sign-in service just confirmed)
  const provider = await sandboxManager.getReadyProvider(data.user.id);
  if (!provider) return NextResponse.json({ error: 'The sandbox is not ready yet.' }, { status: 409 });

  const source = lumenSdkSource(`${LUMEN_AUTH_URL}/functions/v1/lumen-app`, body.key);
  try {
    const existing = await provider.readFile(LUMEN_SDK_PATH).catch(() => null);
    if (existing !== source) await provider.writeFile(LUMEN_SDK_PATH, source);
    return NextResponse.json({ ok: true, path: LUMEN_SDK_PATH, changed: existing !== source });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
