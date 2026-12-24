import { brand } from '@/config/brand';
import { NextResponse, type NextRequest } from 'next/server';
import { apiEnvForRequest, configuredApiProviders, providerModels } from '@/lib/ai/api-provider-server';
import { OTHER_PROVIDERS_ON } from '@/lib/ai/provider-policy';
import { aiAuthForRequest, CLAUDE_CODE_REQUIRED, type AiAccess } from '@/lib/auth/server';

export const dynamic = 'force-dynamic';

const answer = (body: object, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * The chat models of each OpenAI-compatible provider the app owner set up on this server (lib/ai/api-providers.ts),
 * for the model menu: { providers: [{ id, label, models: [{ id: "api:...", label }], error? }] }. Signed in like
 * every /api route (middleware.ts). Never returns a key or an address. The same rules as at build time apply:
 * customers who must build with their own AI plan get no API-key models, and models an admin turned off for
 * the person's role (blocked_models, by exact id) are left out.
 */
export async function GET(request: NextRequest) {
  // Claude only (the default): no other provider's models are offered, except the providers this person
  // brought their own key for (lib/ai/provider-policy.ts)
  const { env, own } = apiEnvForRequest(request);
  if (!OTHER_PROVIDERS_ON && own.size === 0) return answer({ providers: [] });
  // Whether the server's own provider keys may be offered too (not to customers on the own-plan rule)
  let serverKeysToo = OTHER_PROVIDERS_ON;
  let blocked: string[] = [];
  const sb = aiAuthForRequest(request);
  if (sb) {
    const { data, error } = await sb.rpc('my_ai_access');
    if (error || !data) return answer({ providers: [], error: `Sign in to ${brand.shortName} to continue.`, reason: 'signed_out' }, 401);
    const access = data as AiAccess;
    // As checkAiAccess in lib/auth/server.ts: the workspace AI key never covers these models
    // Their own keys are their own accounts: those providers stay theirs to use under the own-plan rule
    if (access.role === 'customer' && access.require_claude_code) {
      if (own.size === 0) return answer({ providers: [], error: CLAUDE_CODE_REQUIRED, reason: 'claude_code_required' }, 403);
      serverKeysToo = false;
    }
    blocked = access.blocked_models ?? [];
  }

  const providers = await Promise.all(
    configuredApiProviders(env)
      .filter(({ provider }) => serverKeysToo || own.has(provider.id))
      .map(async ({ provider, settings }) => {
      const list = await providerModels(provider, settings);
      return {
        id: provider.id,
        label: settings.label,
        models: list.models.filter((m) => !blocked.includes(m.id)),
        // Their own key, so it's theirs to check, not the server's
        ...(list.error ? { error: own.has(provider.id) ? list.error.replace(/the server's API key \(\w+\)\./, 'your API key. Check it and try again.') : list.error } : {}),
      };
    })
  );
  return answer({ providers });
}
