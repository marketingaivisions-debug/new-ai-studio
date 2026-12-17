import type { NextRequest } from 'next/server';
import { planHomeForRequest } from '@/lib/auth/ai-account';
import { authForRequest } from '@/lib/auth/server';
import { antigravityAccountHash } from './antigravity';
import { plansOnServer } from './plan-homes';

type SupabaseClient = NonNullable<ReturnType<typeof authForRequest>>;

/** Links the connected Google account to this person; 'taken' when another AI Studio account already has it */
export async function claimAntigravityAccount(sb: SupabaseClient, home: string): Promise<'ok' | 'taken' | 'unknown'> {
  const hash = await antigravityAccountHash(home);
  if (!hash) return 'unknown';
  const { data, error } = await sb.rpc('claim_antigravity_account', { p_account_hash: hash });
  if (error) return 'unknown';
  return (data as { verdict?: string })?.verdict === 'taken' ? 'taken' : 'ok';
}

/** Before a build with Antigravity: the Google account connected must be this person's own */
export async function checkAntigravityAccount(request: NextRequest): Promise<{ ok: true } | { ok: false; error: string; reason: string }> {
  if (!plansOnServer()) return { ok: false, error: 'Google Antigravity connects only on the AI Studio server.', reason: 'not_on_server' };
  const sb = authForRequest(request);
  const plan = await planHomeForRequest(request).catch(() => null);
  if (!sb || !plan?.ok || !plan.home) return { ok: false, error: 'Sign in to AI Studio to use Antigravity.', reason: 'signed_out' };
  if ((await claimAntigravityAccount(sb, plan.home)) === 'taken') {
    return {
      ok: false,
      error: 'The Google account connected to Antigravity belongs to another AI Studio account. Open More, then AI, disconnect Antigravity and connect your own.',
      reason: 'ai_account_taken',
    };
  }
  return { ok: true };
}
