import { brand } from '@/config/brand';
import type { NextRequest } from 'next/server';
import { planHomeForRequest } from '@/lib/auth/ai-account';
import { aiAuthForRequest } from '@/lib/auth/server';
import { codexAccountHash } from './codex-sign-in';
import { plansOnServer } from './plan-homes';

type SupabaseClient = NonNullable<ReturnType<typeof aiAuthForRequest>>;

/** Links the connected ChatGPT account to this person; 'taken' when another AI Studio account already has it */
export async function claimCodexAccount(sb: SupabaseClient, home: string): Promise<'ok' | 'taken' | 'unknown'> {
  const hash = await codexAccountHash(home);
  if (!hash) return 'unknown';
  const { data, error } = await sb.rpc('claim_codex_account', { p_account_hash: hash });
  if (error) return 'unknown';
  return (data as { verdict?: string })?.verdict === 'taken' ? 'taken' : 'ok';
}

/** Before a build with Codex on this server: the ChatGPT account connected must be this person's own */
export async function checkCodexAccount(request: NextRequest): Promise<{ ok: true } | { ok: false; error: string; reason: string }> {
  if (!plansOnServer()) return { ok: true };
  const sb = aiAuthForRequest(request);
  const plan = await planHomeForRequest(request).catch(() => null);
  if (!sb || !plan?.ok || !plan.home) return { ok: false, error: `Sign in to ${brand.shortName} to use Codex.`, reason: 'signed_out' };
  const verdict = await claimCodexAccount(sb, plan.home);
  if (verdict === 'taken') {
    return {
      ok: false,
      error: `The ChatGPT account connected to Codex belongs to another ${brand.shortName} account. Open More, then AI, disconnect Codex and connect your own.`,
      reason: 'ai_account_taken',
    };
  }
  return { ok: true };
}
