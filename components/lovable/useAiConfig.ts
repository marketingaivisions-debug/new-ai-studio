'use client';

import { useCallback, useEffect, useState } from 'react';
import { getStoredAnthropicKey } from '@/lib/ai/client-keys';
import { DEFAULT_STUDIO_MODEL, OTHER_MODELS, STUDIO_MODELS, modelAccessKey, normalizeModel, studioModel } from '@/config/app.config';
import { authClient } from '@/lib/auth/browser';
import { authEnabled } from '@/lib/auth/config';

const MODEL_KEY = 'lumen.model';

/** Remember the model the person picked, so new prompts keep using it. */
export function rememberModel(model: string) {
  try {
    const m = normalizeModel(model);
    if (m) localStorage.setItem(MODEL_KEY, m);
  } catch {}
}

export function rememberedModel(): string | null {
  try {
    return normalizeModel(localStorage.getItem(MODEL_KEY));
  } catch {
    return null;
  }
}

export const isSubscriptionModel = (m: string) => m.startsWith('claude-code/') || m.startsWith('codex/');

// ---------------------------------------------------------------------------
// What the signed-in person may use (set by admins; the server enforces the same rules)
// ---------------------------------------------------------------------------

export interface AiAccessInfo {
  role: string;
  ai_paused: boolean;
  ai_paused_reason: string | null;
  require_claude_code: boolean;
  /** Customers build with their own plan only once an admin has assigned them an AI account */
  require_assigned_ai?: boolean;
  /** The first AI account a customer connects on this computer is assigned to them (when they have none) */
  auto_link_ai?: boolean;
  /** Models turned off for this person's role (see modelAccessKey); always empty for Super Admins */
  blocked_models?: string[];
  /** The AI account (plan login email) an admin assigned to this person, if any */
  assigned_email: string | null;
  claude: { state: string; email: string | null; plan: string | null; checked_at: string } | null;
  /** The workspace AI key a Super Admin connected, and whether this person may build with it */
  workspace_ai?: WorkspaceAiInfo;
}

export interface WorkspaceAiInfo {
  connected: boolean;
  /** An admin lets them use it (Super Admins always may) */
  allowed: boolean;
  /** Monthly build limit; null means no limit */
  limit: number | null;
  /** Builds with it this calendar month (UTC) */
  used: number;
  last_build_at: string | null;
}

let accessRequest: Promise<AiAccessInfo | null> | null = null;

export function loadAiAccess(force = false): Promise<AiAccessInfo | null> {
  const sb = authEnabled ? authClient() : null;
  if (!sb) return Promise.resolve(null);
  if (!accessRequest || force) {
    accessRequest = Promise.resolve(sb.rpc('my_ai_access')).then(
      ({ data, error }) => (error ? null : (data as AiAccessInfo)),
      () => null
    );
  }
  return accessRequest;
}

/** `fresh`: ask the server again when the component appears, for up-to-date numbers (builds left this month) */
export function useAiAccess(fresh = false) {
  const [access, setAccess] = useState<AiAccessInfo | null>(null);
  useEffect(() => {
    let alive = true;
    loadAiAccess(fresh).then((a) => alive && setAccess(a));
    return () => {
      alive = false;
    };
  }, [fresh]);
  const reload = useCallback(() => loadAiAccess(true).then(setAccess), []);
  return { access, reload };
}

/**
 * Customers build only with their own AI plan when the admin setting requires it, apart from the
 * workspace AI key when an admin lets them use it (see workspaceAiReady).
 */
export const claudeCodeOnly = (a: AiAccessInfo | null) => !!a && a.role === 'customer' && a.require_claude_code;

/** A Super Admin connected the workspace AI key, and an admin lets this person build with it. */
export const workspaceAiReady = (a: AiAccessInfo | null) => !!a?.workspace_ai?.connected && !!a.workspace_ai.allowed;

/** Builds left this month with the workspace AI key; null when there's no limit. */
export const workspaceBuildsLeft = (a: AiAccessInfo | null): number | null => {
  const w = a?.workspace_ai;
  return w && w.limit != null ? Math.max(0, w.limit - w.used) : null;
};

/**
 * Whether an API-key model (anthropic/...) builds with the workspace AI key for this person: they may use it,
 * and they have no key of their own in this browser (customers on the own-plan rule can't use their own key).
 * Same order as anthropicForBuild in lib/ai/workspace-key.ts.
 */
export const buildsWithWorkspaceKey = (a: AiAccessInfo | null) =>
  workspaceAiReady(a) && (claudeCodeOnly(a) || !getStoredAnthropicKey());

/** Same text as workspaceLimitMessage in lib/ai/workspace-key.ts (that file is server-only) */
export const workspaceLimitMessage = (a: AiAccessInfo | null) =>
  `You've used all ${a?.workspace_ai?.limit ?? 'your'} builds your admin gave you with the workspace AI key this month. Ask your admin to raise your limit, or wait until it resets on the 1st.`;

/** "12 of 50 builds left this month", or that there's no limit */
export function workspaceUsageText(a: AiAccessInfo | null): string {
  const w = a?.workspace_ai;
  if (!w) return '';
  const left = workspaceBuildsLeft(a);
  if (left === null) return `No monthly limit. ${w.used} ${w.used === 1 ? 'build' : 'builds'} this month.`;
  return `${left} of ${w.limit} ${w.limit === 1 ? 'build' : 'builds'} left this month. Resets on the 1st.`;
}

/** The same model on the person's own plan (an API-key model keeps its version; anything else gets the default). */
export const toClaudeCodeModel = (m: string) => {
  const own = normalizeModel(m);
  if (own?.startsWith('claude-code/')) return own;
  return `claude-code/${studioModel(m)?.id || DEFAULT_STUDIO_MODEL}`;
};

/**
 * Whether this person's role may use `model`. Admins turn models off per role, and once any is off the role
 * may only use models from the menu. The server applies the same rule (checkAiAccess in lib/auth/server.ts).
 */
export const modelAllowed = (a: AiAccessInfo | null, model: string) =>
  !a?.blocked_models?.length || (normalizeModel(model) !== null && !a.blocked_models.includes(modelAccessKey(model)));

/** A customer who can't build with their own plan yet: the admin requires an assigned AI account and none is assigned. */
export const needsAssignedAccount = (a: AiAccessInfo | null) =>
  !!a && a.role === 'customer' && !!a.require_assigned_ai && !a.assigned_email;

export const ASSIGNED_ACCOUNT_MESSAGE =
  "Your admin hasn't assigned an AI account to you yet, so AI Studio can't build with your plan. Ask your admin to assign one, then try again.";

/** Same text as AI_ACCOUNT_CONNECT_FIRST in lib/auth/server.ts (that file is server-only) */
export const CONNECT_ACCOUNT_MESSAGE =
  'Connect your AI plan first: open the AI tab and connect it with your own account. The first AI account you connect becomes yours, then try again.';

/** What to tell a customer with no assigned AI account: with automatic linking on, connecting their plan is enough. */
export const assignedAccountMessage = (a: AiAccessInfo | null) => (a?.auto_link_ai ? CONNECT_ACCOUNT_MESSAGE : ASSIGNED_ACCOUNT_MESSAGE);

// Where to look when someone's model is turned off: the default first, then the other latest models
// (the cheaper ones before the most capable), then earlier versions
const FALLBACK_ORDER = (() => {
  const latest = STUDIO_MODELS.filter((m) => m.latest).map((m) => m.id);
  const i = Math.max(0, latest.indexOf(DEFAULT_STUDIO_MODEL));
  return [...latest.slice(i), ...latest.slice(0, i), ...STUDIO_MODELS.filter((m) => !m.latest).map((m) => m.id)];
})();

/**
 * The model to build with under the admin's rules: the same model on the person's own plan when they must
 * use it (an API-key model stays when they may use the workspace AI key), and the nearest allowed model when
 * theirs is turned off for their role. Returns `model` itself when it's fine, or when nothing is allowed
 * (the server then explains why it can't build).
 */
export function fitModelToAccess(a: AiAccessInfo | null, model: string): string {
  if (!a) return model;
  const ownPlanNeeded = claudeCodeOnly(a) && !model.startsWith('claude-code/') && !(model.startsWith('anthropic/') && workspaceAiReady(a));
  const m = ownPlanNeeded ? toClaudeCodeModel(model) : model;
  if (modelAllowed(a, m)) return m;
  const source = m.startsWith('claude-code/') ? 'claude-code' : 'anthropic';
  const sameSource = FALLBACK_ORDER.map((id) => `${source}/${id}`).find((id) => modelAllowed(a, id));
  if (sameSource || claudeCodeOnly(a)) return sameSource || m;
  return OTHER_MODELS.map((o) => o.id).find((id) => modelAllowed(a, id)) || m;
}

export const pausedMessage = (a: AiAccessInfo) =>
  `An administrator has paused AI for your account, so AI Studio can't build right now.${a.ai_paused_reason ? ` Reason: ${a.ai_paused_reason}` : ''}`;

/**
 * The subscription model to use instead of `current` when it can't run (no key):
 * the person's own AI plan if it's signed in on this computer (same model version), else Codex. Null if neither.
 */
export async function connectedSubscriptionModel(current: string): Promise<string | null> {
  try {
    const s = await (await fetch('/api/ai-subscriptions', { cache: 'no-store' })).json();
    if (!s.allowed) return null;
    if (s.claudeCode?.installed && s.claudeCode.signedIn) return toClaudeCodeModel(current);
    if (s.codex?.installed && s.codex.signedIn) return 'codex/default';
  } catch {}
  return null;
}

export interface AiConfig {
  ai: {
    defaultModel: string;
    models: { id: string; name: string; provider: string }[];
    providers: Record<'anthropic' | 'aiGateway' | 'openai' | 'google' | 'groq' | 'morph', boolean>;
    /** OpenAI-compatible providers (lib/ai/api-providers.ts), by id: set up on the server or not */
    apiProviders?: Record<string, boolean>;
  };
  cloud: {
    sandboxProvider: string;
    sandboxConfigured: boolean;
    sandboxTimeoutMinutes: number;
    webScraping: boolean;
  };
}

export function useAiConfig() {
  const [config, setConfig] = useState<AiConfig | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch('/api/ai-config')
      .then((r) => r.json())
      .then((d) => alive && setConfig(d))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, []);

  return { config, error };
}

/** One OpenAI-compatible provider the server has set up, with its chat models (from /api/ai-models) */
export interface ApiModelGroup {
  id: string;
  label: string;
  /** Model ids are "api:<provider>/<model>" */
  models: { id: string; label: string }[];
  /** Why its models couldn't be loaded, in plain words */
  error?: string;
}

const API_MODELS_FRESH_MS = 5 * 60_000;
let apiModelsRequest: { at: number; groups: Promise<ApiModelGroup[] | null> } | null = null;

/** The models of the providers the server has set up; null when they couldn't be loaded. Kept for a few minutes. */
export function loadApiModels(force = false): Promise<ApiModelGroup[] | null> {
  if (!force && apiModelsRequest && Date.now() - apiModelsRequest.at < API_MODELS_FRESH_MS) return apiModelsRequest.groups;
  const request = {
    at: Date.now(),
    groups: fetch('/api/ai-models', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (Array.isArray(d?.providers) ? (d.providers as ApiModelGroup[]) : null))
      .catch(() => null),
  };
  apiModelsRequest = request;
  // A failed load isn't kept: the next look asks again
  void request.groups.then((groups) => {
    if (!groups && apiModelsRequest === request) apiModelsRequest = null;
  });
  return request.groups;
}

/** The providers' models, loaded only once `wanted` (for example when the model menu opens) */
export function useApiModels(wanted: boolean) {
  const [groups, setGroups] = useState<ApiModelGroup[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    loadApiModels(attempt > 0).then((list) => {
      if (!alive) return;
      if (list) setGroups(list);
      setFailed(!list);
    });
    return () => {
      alive = false;
    };
  }, [wanted, attempt]);
  const retry = useCallback(() => {
    setFailed(false);
    setAttempt((n) => n + 1);
  }, []);
  return { groups, loading: wanted && !groups && !failed, failed: failed && !groups, retry };
}

/**
 * True when a Claude model is selected but neither the server (ANTHROPIC_API_KEY or
 * AI Gateway), this browser, nor the workspace AI key has a key for it, so generation would fail.
 */
export async function missingClaudeKey(model: string, access?: AiAccessInfo | null): Promise<boolean> {
  if (!model.startsWith('anthropic/')) return false;
  if (workspaceAiReady(access === undefined ? await loadAiAccess() : access)) return false;
  if (getStoredAnthropicKey()) return false;
  try {
    const d: AiConfig = await (await fetch('/api/ai-config', { cache: 'no-store' })).json();
    return !d.ai.providers.anthropic && !d.ai.providers.aiGateway;
  } catch {
    return false;
  }
}
