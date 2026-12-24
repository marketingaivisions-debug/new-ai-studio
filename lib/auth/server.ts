import { brand } from '@/config/brand';
import { createServerClient } from '@supabase/ssr';
import type { NextRequest } from 'next/server';
import { modelAccessKey, modelAccessName, normalizeModel } from '@/config/app.config';
import { CLAUDE_ONLY_MESSAGE, providerAllowed } from '@/lib/ai/provider-policy';
import { getUserAnthropicKey, getUserProviderKeys } from '@/lib/ai/request-keys';
import { parseApiModelId } from '@/lib/ai/api-providers';
import { isFreeModel } from '@/lib/ai/free-ai';
import { isCompanyModel } from '@/lib/ai/company-ai';
import { CHOOSE_PLAN_MESSAGE, OWN_AI_MESSAGE, OWN_AI_OFF, planOver, type PlanInfo } from '@/lib/plans';
import { TRIAL_ENDED_MESSAGE, type Trial } from '@/lib/trials';
import { clientOn, parkedCookies, visitIdOf } from './visit-server';
import { LUMEN_AUTH_KEY, LUMEN_AUTH_URL, authEnabled, type LumenRole } from './config';

/**
 * A Supabase client acting as the signed-in person, from the request's cookies.
 * It can only do what that person is allowed to do (row-level security and the
 * permission checks inside each database function apply).
 */
export function authForRequest(request: NextRequest) {
  if (!authEnabled) return null;
  return createServerClient(LUMEN_AUTH_URL!, LUMEN_AUTH_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: () => {
        /* middleware refreshes the session; route handlers only read it */
      },
    },
  });
}

/**
 * Whose AI a request uses: the signed-in person's, or during a visit to a customer's account ("Switch to
 * account", lib/auth/visit.ts) the admin's own. Everything about AI plans, keys, limits and counting goes
 * through here, so a customer's AI plan is never used by somebody else.
 */
export function aiAuthForRequest(request: NextRequest) {
  return authEnabled && visitIdOf(request) ? clientOn(parkedCookies(request)) : authForRequest(request);
}

export interface AiAccess {
  role: LumenRole;
  status: string;
  ai_paused: boolean;
  ai_paused_reason: string | null;
  require_claude_code: boolean;
  /** Models turned off for this person's role (modelAccessKey ids); always empty for Super Admins */
  blocked_models?: string[];
  /**
   * The AI account linked to this person: the one they connected themselves (report_claude_connection).
   * Each AI account belongs to one person at a time (checked in lib/auth/ai-account.ts).
   */
  assigned_email: string | null;
  claude: { state: string; email: string | null; plan: string | null; checked_at: string } | null;
  /** The workspace AI key (lib/ai/workspace-key.ts): whether one is connected and this person may build with it */
  workspace_ai?: WorkspaceAiAccess;
  /** This person's newest free trial (lib/trials.ts); `blocked` when it has ended and keeps them from running AI */
  trial?: Trial | null;
  /** Their plan (lib/plans.ts); null while plans are off, and for admin roles */
  plan?: PlanInfo | null;
  /** Features an admin turned off for this account (Admin, User management, an account) */
  off?: string[];
}

export interface WorkspaceAiAccess {
  connected: boolean;
  /** An admin lets them use it (Super Admins always may) */
  allowed: boolean;
  /** Monthly build limit; null means no limit */
  limit: number | null;
  /** Builds with it this calendar month (UTC) */
  used: number;
}

/** A customer who must use their own AI plan may still build with the workspace AI key when an admin allows it. */
const usesWorkspaceKey = (access: AiAccess, model: string) =>
  model.startsWith('anthropic/') && !!access.workspace_ai?.connected && !!access.workspace_ai.allowed;

/**
 * The person brought their own key for this model: their own Anthropic key for an API-key model, or their own key
 * for that provider (More, AI). It bills their own account, so the own-plan rule allows it like their own plan.
 */
const usesOwnKey = (request: Request, model: string) => {
  if (model.startsWith('anthropic/')) return !!getUserAnthropicKey(request);
  const ref = parseApiModelId(model);
  return !!ref && ref.provider.kind === 'cloud' && !!getUserProviderKeys(request)[ref.provider.id];
};

export const CLAUDE_CODE_REQUIRED =
  `${brand.shortName} builds with your own AI plan. Open More, then AI, connect your AI plan, then try again.`;

/**
 * Whether this person may run AI with `model`. Enforced on the server for every AI request:
 * - an admin can pause someone's AI use;
 * - when "require own AI plan" is on, customers can only use their own plan, their own API key, or the
 *   workspace AI key when an admin lets them (lib/ai/workspace-key.ts picks the key and counts the build);
 * - admins can turn models off per role (Super Admins always keep every model).
 * Staff roles keep every option the role rules allow. Each person connects their own AI plan themselves;
 * checkAiAccount (lib/auth/ai-account.ts) makes sure it isn't someone else's.
 */
export async function checkAiAccess(
  request: NextRequest,
  model: string
): Promise<{ ok: true; access: AiAccess | null } | { ok: false; status: number; error: string; reason: string }> {
  // Claude only, unless the server owner turned the other providers on, or the person brought their own key
  // for this provider (lib/ai/provider-policy.ts)
  if (!providerAllowed(model, new Set(Object.keys(getUserProviderKeys(request))))) {
    const ref = parseApiModelId(model);
    // A provider people can bring their own key for: say so, instead of "Claude only"
    if (ref?.provider.kind === 'cloud') {
      return { ok: false, status: 403, error: `Add your own ${ref.provider.label} key under More, then AI, to build with this model.`, reason: 'own_key_needed' };
    }
    return { ok: false, status: 403, error: CLAUDE_ONLY_MESSAGE, reason: 'claude_only' };
  }
  const sb = aiAuthForRequest(request);
  if (!sb) return { ok: true, access: null };
  const { data, error } = await sb.rpc('my_ai_access');
  if (error || !data) return { ok: false, status: 401, error: `Sign in to ${brand.shortName} to continue.`, reason: 'signed_out' };
  const access = data as AiAccess;
  if (access.status !== 'approved') return { ok: false, status: 403, error: 'Your account is not approved yet.', reason: access.status };
  // A customer whose free trial ended or was revoked can't run AI until an admin gives more time or marks
  // them paid. The database decides (trial_blocks), from its own clock. Members never on a trial aren't affected.
  // With plans on, their plan says so instead (below): after a trial they choose one.
  if (access.trial?.blocked && !access.plan) {
    return {
      ok: false,
      status: 403,
      error: access.trial.status === 'revoked'
        ? `Your free trial was ended by an administrator. Upgrade your account or contact our team to keep building with ${brand.shortName}.`
        : TRIAL_ENDED_MESSAGE,
      reason: 'trial_ended',
    };
  }
  if (access.ai_paused) {
    return {
      ok: false,
      status: 403,
      error: `An administrator has paused AI for your account.${access.ai_paused_reason ? ` Reason: ${access.ai_paused_reason}` : ''}`,
      reason: 'ai_paused',
    };
  }
  // Plans: someone without one (or whose plan ended) chooses one first. A plan without "own AI" builds only with
  // AI STUDIO CORE, Free AI when it's on, and the workspace key when an admin gave it to them.
  const plan = access.role === 'customer' ? access.plan : null;
  const included = isCompanyModel(model) || isFreeModel(model) || usesWorkspaceKey(access, model);
  if (plan) {
    if (planOver(plan)) return { ok: false, status: 402, error: CHOOSE_PLAN_MESSAGE, reason: 'plan_needed' };
  }
  if (access.role === 'customer' && access.off?.includes('own_ai') && !included) {
    return { ok: false, status: 403, error: OWN_AI_OFF, reason: 'not_included' };
  }
  if (plan && !plan.own_ai && !included) return { ok: false, status: 402, error: OWN_AI_MESSAGE, reason: 'plan_upgrade' };
  // Their own API key (Anthropic, or another provider's, saved in their browser) is their own account too
  // Free AI and company AI are allowances an admin turned on for everyone, so the own-plan rule allows them too
  if (
    access.role === 'customer' &&
    access.require_claude_code &&
    !model.startsWith('claude-code/') &&
    !model.startsWith('codex/') &&
    !model.startsWith('antigravity/') &&
    !isFreeModel(model) &&
    !isCompanyModel(model) &&
    !usesWorkspaceKey(access, model) &&
    !usesOwnKey(request, model)
  ) {
    return { ok: false, status: 403, error: CLAUDE_CODE_REQUIRED, reason: 'claude_code_required' };
  }
  // Once any model is turned off for a role, that role may only use models from the menu, so another
  // spelling of a turned-off model (an alias, a suffix) can't get past the check
  if (access.blocked_models?.length) {
    const key = modelAccessKey(model);
    const known = normalizeModel(model) !== null;
    if (!known || access.blocked_models.includes(key)) {
      return {
        ok: false,
        status: 403,
        error: known
          ? `Your admin has turned off ${modelAccessName(key)} for your account. Choose another model from the model menu, then try again.`
          : 'Your admin limits which models your account can use. Choose a model from the model menu, then try again.',
        reason: 'model_not_allowed',
      };
    }
  }
  return { ok: true, access };
}

/** Count a build made with the person's own Claude Code (best effort, never blocks the build). */
export function recordClaudeBuild(request: NextRequest) {
  const sb = aiAuthForRequest(request);
  if (!sb) return;
  sb.rpc('record_claude_build').then(
    () => {},
    () => {}
  );
}
