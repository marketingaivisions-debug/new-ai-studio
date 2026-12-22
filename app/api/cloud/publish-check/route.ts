import { NextRequest, NextResponse } from 'next/server';
import { authForRequest } from '@/lib/auth/server';
import { AppProblem, gatherFiles, liveStamp, prepareApp, readChoices } from '@/lib/cloud/publish-files';
import { scanCode } from '@/lib/cloud/security-scan';
import { readSeo } from '@/lib/cloud/seo';
import { ownerDenied, sandboxOwnerForRequest } from '@/lib/sandbox/owner';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * What the Publish panel has to know about the app in the person's preview: whether it differs from the
 * site that is live, what the security check finds in its code, and what its start page says about it.
 * Changes nothing.
 */
export async function POST(request: NextRequest) {
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);
  await sandboxManager.revive(who.owner).catch(() => {});
  const provider = sandboxManager.getProvider(who.owner);
  if (!provider) return NextResponse.json({ error: 'The preview isn’t running.' }, { status: 400 });

  const body = await request.json().catch(() => ({}));
  if (typeof body.sandboxId === 'string' && body.sandboxId !== sandboxManager.person(who.owner).sandboxId) {
    return NextResponse.json({ error: 'The preview of this project has stopped.' }, { status: 409 });
  }

  // The address comes from the person's own site in the database, not from the browser
  const siteUrl = async () => {
    const sb = authForRequest(request);
    if (!sb || typeof body.siteId !== 'string' || !UUID.test(body.siteId)) return '';
    const { data } = await sb.from('sites').select('production_url, status').eq('id', body.siteId).maybeSingle();
    return data && data.status !== 'offline' ? data.production_url || '' : '';
  };

  try {
    const [files, live] = await Promise.all([gatherFiles(provider), siteUrl().then((url) => (url ? liveStamp(url) : null))]);
    const { stamp } = await prepareApp(files, readChoices(body));
    const texts = [...files].map(([p, data]): [string, string] => [p, data.toString('utf8')]);
    return NextResponse.json({ stamp, live, findings: scanCode(texts), details: readSeo(files.get('index.html')!.toString('utf8')) });
  } catch (e) {
    if (!(e instanceof AppProblem)) console.error('[cloud/publish-check]', e);
    return NextResponse.json({ error: (e as Error).message || 'The app could not be checked.' }, { status: e instanceof AppProblem ? 400 : 500 });
  }
}
