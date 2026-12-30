import { brand } from '@/config/brand';
import { NextResponse, type NextRequest } from 'next/server';
import { apiEnvForRequest, tryProviderKey } from '@/lib/ai/api-provider-server';
import { apiProviderById, apiProviderSettings } from '@/lib/ai/api-providers';
import { aiAuthForRequest, type AiAccess } from '@/lib/auth/server';

export const dynamic = 'force-dynamic';

const answer = (body: object, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * POST /api/check-provider-key { provider }: whether the person's own key for that provider, sent in the usual header,
 * really writes, before the browser saves it. Gives the model to start with, or why the key can't be used.
 * The key is used for this check only: never stored, logged or returned.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { provider?: unknown } | null;
  const provider = typeof body?.provider === 'string' ? apiProviderById(body.provider) : undefined;
  const { env, own } = apiEnvForRequest(request);
  const settings = provider && own.has(provider.id) ? apiProviderSettings(provider, env) : null;
  if (!provider || !settings) return answer({ error: 'That doesn’t look like an API key. Copy it again, without spaces.' }, 400);
  const sb = aiAuthForRequest(request);
  if (sb) {
    const { data, error } = await sb.rpc('my_ai_access');
    if (error || !data) return answer({ error: `Sign in to ${brand.shortName} to continue.` }, 401);
    if ((data as AiAccess).status !== 'approved') return answer({ error: 'Your account is not approved yet.' }, 403);
  }
  return answer(await tryProviderKey(provider, settings));
}
