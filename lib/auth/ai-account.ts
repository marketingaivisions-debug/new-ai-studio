import type { NextRequest } from 'next/server';
import { engineStatus, subscriptionsAllowed, type EngineStatus } from '@/lib/ai/subscription-engines';
import { authForRequest } from './server';

// Reading the signed-in account takes about a second, so builds reuse a recent answer.
const FRESH_MS = 30_000;
let cached: { at: number; status: EngineStatus } | null = null;

async function planStatus(fresh: boolean): Promise<{ status: EngineStatus; fromCache: boolean }> {
  if (!fresh && cached && Date.now() - cached.at < FRESH_MS) return { status: cached.status, fromCache: true };
  const status = await engineStatus('claude-code');
  cached = { at: Date.now(), status };
  return { status, fromCache: false };
}

/** Keep the admin panel's view of this person's connected AI account current (best effort). */
function report(request: NextRequest, s: EngineStatus) {
  const sb = authForRequest(request);
  const state = !s.installed ? 'not_installed' : s.signedIn === false ? 'signed_out' : s.account?.usesApiKey ? 'api_key' : s.signedIn ? 'connected' : null;
  if (!sb || !state) return;
  Promise.resolve(
    sb.rpc('report_claude_connection', {
      p_state: state,
      p_email: s.account?.email ?? null,
      p_plan: s.account?.plan ?? null,
      p_method: s.account?.method ?? null,
    }),
  ).catch(() => {});
}

type Verdict = { assigned: string | null; verdict: 'ok' | 'mismatch' | 'taken' };

/**
 * Before a build with the person's own AI plan: the account signed in on this computer must be the
 * one an admin assigned to them, and must not be assigned to anyone else (one account per person).
 * The AI tab shows the same rule (verify_ai_account).
 */
export async function checkAiAccount(request: NextRequest): Promise<{ ok: true } | { ok: false; error: string; reason: string }> {
  const sb = authForRequest(request);
  // Sign-in off, or the plan can't run from here anyway (the build explains why)
  if (!sb || !subscriptionsAllowed(request).ok) return { ok: true };

  const verify = async (fresh: boolean) => {
    const { status, fromCache } = await planStatus(fresh);
    const email = status.signedIn ? status.account?.email ?? null : null;
    const { data, error } = await sb.rpc('verify_ai_account', { p_email: email });
    return { status, fromCache, email, result: error ? null : (data as Verdict | null) };
  };

  try {
    let v = await verify(false);
    // They may have just switched accounts: look again before refusing
    if (v.fromCache && v.result?.verdict !== 'ok') v = await verify(true);
    if (!v.fromCache) report(request, v.status);
    if (!v.status.installed) return { ok: true }; // the build says how to install it
    if (!v.result) return { ok: false, error: 'Could not check your AI account. Try again in a moment.', reason: 'ai_account_unknown' };
    if (v.result.verdict === 'mismatch') {
      cached = null;
      return {
        ok: false,
        reason: 'ai_account_mismatch',
        error: `The AI account assigned to you is ${v.result.assigned}${
          v.email ? `, but this computer is signed in as ${v.email}` : ''
        }. Open the AI tab, sign in with ${v.result.assigned}, then try again.`,
      };
    }
    if (v.result.verdict === 'taken') {
      cached = null;
      return {
        ok: false,
        reason: 'ai_account_taken',
        error: `The AI account signed in on this computer (${v.email}) is assigned to someone else, and each AI account can belong to one person. Open the AI tab and sign in with your own account.`,
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not check your AI account. Try again in a moment.', reason: 'ai_account_unknown' };
  }
}
