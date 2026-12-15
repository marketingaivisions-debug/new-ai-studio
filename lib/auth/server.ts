import { createServerClient } from '@supabase/ssr';
import type { NextRequest } from 'next/server';
import { modelAccessKey, modelAccessName, normalizeModel } from '@/config/app.config';
import { CLAUDE_ONLY_MESSAGE, providerAllowed } from '@/lib/ai/provider-policy';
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

export interface AiAccess {
  role: LumenRole;
  status: string;
  ai_paused: boolean;
  ai_paused_reason: string | null;
  require_claude_code: boolean;
  /** Customers build with their own plan only once an admin has assigned them an AI account */
  require_assigned_ai?: boolean;
  /** The first AI account a customer connects on their computer is assigned to them (report_claude_connection) */
  auto_link_ai?: boolean;
  /** Models turned off for this person's role (modelAccessKey ids); always empty for Super Admins */
  blocked_models?: string[];
  /** The AI account an admin assigned to this person, if any (checked in lib/auth/ai-account.ts) */
  assigned_email: string | null;
  claude: { state: string; email: string | null; plan: string | null; checked_at: string } | null;
  /** The workspace AI key (lib/ai/workspace-key.ts): whether one is connected and this person may build with it */
  workspace_ai?: WorkspaceAiAccess;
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

export const CLAUDE_CODE_REQUIRED =
  'AI Studio builds with your own AI plan. Open the AI tab, connect your AI plan, then try again.';

/** Same text as ASSIGNED_ACCOUNT_MESSAGE in components/lovable/useAiConfig.ts (that file is client-only) */
export const AI_ACCOUNT_REQUIRED =
  "Your admin hasn't assigned an AI account to you yet, so AI Studio can't build with your plan. Ask your admin to assign one, then try again.";

/** With automatic linking on, connecting their plan assigns it. Same text as CONNECT_ACCOUNT_MESSAGE in useAiConfig.ts */
export const AI_ACCOUNT_CONNECT_FIRST =
  'Connect your AI plan first: open the AI tab and connect it with your own account. The first AI account you connect becomes yours, then try again.';

/**
 * Whether this person may run AI with `model`. Enforced on the server for every AI request:
 * - an admin can pause someone's AI use;
 * - when "require own AI plan" is on, customers can only use their own plan, or the workspace AI key
 *   when an admin lets them (lib/ai/workspace-key.ts picks the key and counts the build);
 * - admins can turn models off per role (Super Admins always keep every model);
 * - when "require an assigned AI account" is on, customers need one before building with their plan.
 * Staff roles keep every option the role rules allow.
 */
export async function checkAiAccess(
  request: NextRequest,
  model: string
): Promise<{ ok: true; access: AiAccess | null } | { ok: false; status: number; error: string; reason: string }> {
  // Claude only, unless the server owner turned the other providers on (lib/ai/provider-policy.ts)
  if (!providerAllowed(model)) return { ok: false, status: 403, error: CLAUDE_ONLY_MESSAGE, reason: 'claude_only' };
  const sb = authForRequest(request);
  if (!sb) return { ok: true, access: null };
  const { data, error } = await sb.rpc('my_ai_access');
  if (error || !data) return { ok: false, status: 401, error: 'Sign in to AI Studio to continue.', reason: 'signed_out' };
  const access = data as AiAccess;
  if (access.status !== 'approved') return { ok: false, status: 403, error: 'Your account is not approved yet.', reason: access.status };
  if (access.ai_paused) {
    return {
      ok: false,
      status: 403,
      error: `An administrator has paused AI for your account.${access.ai_paused_reason ? ` Reason: ${access.ai_paused_reason}` : ''}`,
      reason: 'ai_paused',
    };
  }
  if (access.role === 'customer' && access.require_claude_code && !model.startsWith('claude-code/') && !usesWorkspaceKey(access, model)) {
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
  if (access.role === 'customer' && access.require_assigned_ai && model.startsWith('claude-code/') && !access.assigned_email) {
    return { ok: false, status: 403, error: access.auto_link_ai ? AI_ACCOUNT_CONNECT_FIRST : AI_ACCOUNT_REQUIRED, reason: 'ai_account_unassigned' };
  }
  return { ok: true, access };
}

/** Count a build made with the person's own Claude Code (best effort, never blocks the build). */
export function recordClaudeBuild(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return;
  sb.rpc('record_claude_build').then(
    () => {},
    () => {}
  );
}
