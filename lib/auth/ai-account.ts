import type { NextRequest } from 'next/server';
import { ensurePlanHome, planHomeFor, plansOnServer } from '@/lib/ai/plan-homes';
import { engineStatus, subscriptionsAllowed, type EngineStatus } from '@/lib/ai/subscription-engines';
import { authForRequest } from './server';

// Reading the signed-in account takes about a second, so builds reuse a recent answer: one per folder
// (this computer's own sign-in, or each person's own folder when AI plans connect on this server).
const FRESH_MS = 30_000;
const COMPUTER = '';
// On globalThis so a sign-in or sign-out in one route clears what every build route reads
const shared = globalThis as typeof globalThis & { __aiStudioPlanStatus?: Map<string, { at: number; status: EngineStatus }> };
const cache = (shared.__aiStudioPlanStatus ??= new Map());

async function planStatus(fresh: boolean, home: string | null): Promise<{ status: EngineStatus; fromCache: boolean }> {
  const key = home ?? COMPUTER;
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < FRESH_MS) return { status: hit.status, fromCache: true };
  const status = await engineStatus('claude-code', home);
  cache.set(key, { at: Date.now(), status });
  return { status, fromCache: false };
}

/** After a sign-in or sign-out, the next check reads the folder again. */
export function forgetPlanStatus(home: string | null) {
  cache.delete(home ?? COMPUTER);
}

export type PlanHome = { ok: true; home: string | null } | { ok: false; error: string };

/**
 * Which sign-in the AI program uses for this request: this computer's own (home null), or, when AI plans
 * connect on this server, the signed-in person's own folder. The person comes from their sign-in as checked
 * by the sign-in service, never from the cookie alone, so nobody can build with someone else's plan.
 */
export async function planHomeForRequest(request: NextRequest): Promise<PlanHome> {
  if (!plansOnServer()) return { ok: true, home: null };
  const sb = authForRequest(request);
  if (!sb) return { ok: false, error: 'AI plans connect on the server only when AI Studio sign-in is turned on.' };
  const { data, error } = await sb.auth.getUser();
  if (error || !data.user) return { ok: false, error: 'Sign in to AI Studio to use your AI plan.' };
  const home = planHomeFor(data.user.id);
  await ensurePlanHome(home);
  return { ok: true, home };
}

const stateOf = (s: EngineStatus) =>
  !s.installed ? 'not_installed' : s.signedIn === false ? 'signed_out' : s.account?.usesApiKey ? 'api_key' : s.signedIn ? 'connected' : null;

/**
 * Keep the admin panel's view of this person's connected AI account current. Only the account email,
 * plan and sign-in method are stored, never a login. With automatic linking on, a first connection
 * assigns the account to them (report_claude_connection).
 */
export async function reportPlanConnection(request: NextRequest, s: EngineStatus): Promise<boolean> {
  const sb = authForRequest(request);
  const state = stateOf(s);
  if (!sb || !state) return false;
  const { error } = await sb.rpc('report_claude_connection', {
    p_state: state,
    p_email: s.account?.email ?? null,
    p_plan: s.account?.plan ?? null,
    p_method: s.account?.method ?? null,
  });
  return !error;
}

type Verdict = { assigned: string | null; verdict: 'ok' | 'mismatch' | 'taken' };

/**
 * Before a build with the person's own AI plan: the account signed in (on this computer, or in their own
 * folder on this server) must be the one an admin assigned to them, and must not be assigned to anyone
 * else (one account per person). The AI tab shows the same rule (verify_ai_account).
 */
export async function checkAiAccount(request: NextRequest): Promise<{ ok: true } | { ok: false; error: string; reason: string }> {
  const sb = authForRequest(request);
  // Sign-in off, or the plan can't run from here anyway (the build explains why)
  if (!sb || !subscriptionsAllowed(request).ok) return { ok: true };

  try {
    const plan = await planHomeForRequest(request);
    if (!plan.ok) return { ok: false, error: plan.error, reason: 'signed_out' };
    const home = plan.home;

    const verify = async (fresh: boolean) => {
      const { status, fromCache } = await planStatus(fresh, home);
      const email = status.signedIn ? status.account?.email ?? null : null;
      const { data, error } = await sb.rpc('verify_ai_account', { p_email: email });
      return { status, fromCache, email, result: error ? null : (data as Verdict | null) };
    };

    let v = await verify(false);
    // They may have just switched accounts: look again before refusing
    if (v.fromCache && (v.result?.verdict !== 'ok' || (home && v.status.signedIn === false))) v = await verify(true);
    if (!v.fromCache) reportPlanConnection(request, v.status).catch(() => {});
    if (!v.status.installed) {
      // On a computer the build says how to install it; on the server only an admin can
      return home ? { ok: false, error: v.status.detail, reason: 'ai_plan_unavailable' } : { ok: true };
    }
    if (home && v.status.signedIn === false) {
      return {
        ok: false,
        reason: 'ai_plan_not_connected',
        error: 'Connect your AI plan first: open the AI tab, press Connect your AI plan and sign in with your own account, then try again.',
      };
    }
    if (!v.result) return { ok: false, error: 'Could not check your AI account. Try again in a moment.', reason: 'ai_account_unknown' };
    if (v.result.verdict === 'mismatch') {
      forgetPlanStatus(home);
      return {
        ok: false,
        reason: 'ai_account_mismatch',
        error: home
          ? `The AI account assigned to you is ${v.result.assigned}${v.email ? `, but your connected AI plan is ${v.email}` : ''}. Open the AI tab, connect ${v.result.assigned}, then try again.`
          : `The AI account assigned to you is ${v.result.assigned}${
              v.email ? `, but this computer is signed in as ${v.email}` : ''
            }. Open the AI tab, sign in with ${v.result.assigned}, then try again.`,
      };
    }
    if (v.result.verdict === 'taken') {
      forgetPlanStatus(home);
      return {
        ok: false,
        reason: 'ai_account_taken',
        error: home
          ? `Your connected AI plan (${v.email}) is assigned to someone else, and each AI account can belong to one person. Open the AI tab and connect your own account.`
          : `The AI account signed in on this computer (${v.email}) is assigned to someone else, and each AI account can belong to one person. Open the AI tab and sign in with your own account.`,
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not check your AI account. Try again in a moment.', reason: 'ai_account_unknown' };
  }
}
