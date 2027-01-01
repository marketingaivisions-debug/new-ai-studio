'use client';

import { brand } from '@/config/brand';
import { useCallback, useEffect, useState } from 'react';
import { getStoredAnthropicKey, getStoredProviderKeys } from '@/lib/ai/client-keys';
import { parseApiModelId } from '@/lib/ai/api-providers';
import { isFreeModel, type FreeAiStatus } from '@/lib/ai/free-ai';
import { COMPANY_MODEL_ID, COMPANY_PRO_MODEL_ID, formatTokens, isCompanyModel, type CompanyAiStatus } from '@/lib/ai/company-ai';
import { DEFAULT_STUDIO_MODEL, OTHER_MODELS, STUDIO_MODELS, modelAccessKey, normalizeModel, studioModel } from '@/config/app.config';
import { planOver, type PlanInfo } from '@/lib/plans';
import { authClient } from '@/lib/auth/browser';
import { authEnabled } from '@/lib/auth/config';
import { aiRpc } from '@/lib/auth/visit';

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

/**
 * The model to start with when this browser remembers none: AI STUDIO CORE, which needs no setup, when it's on for
 * this person. Null: something was picked before, or CORE isn't open to them.
 */
export async function coreByDefault(): Promise<string | null> {
  if (rememberedModel()) return null;
  const [access, company] = await Promise.all([loadAiAccess(), loadCompanyAi()]);
  return company?.available && modelAllowed(access, COMPANY_MODEL_ID) && !rememberedModel() ? COMPANY_MODEL_ID : null;
}

export const isSubscriptionModel = (m: string) => m.startsWith('claude-code/') || m.startsWith('codex/') || m.startsWith('antigravity/');

// ---------------------------------------------------------------------------
// What the signed-in person may use (set by admins; the server enforces the same rules)
// ---------------------------------------------------------------------------

export interface AiAccessInfo {
  role: string;
  ai_paused: boolean;
  ai_paused_reason: string | null;
  require_claude_code: boolean;
  /** Models turned off for this person's role (see modelAccessKey); always empty for Super Admins */
  blocked_models?: string[];
  /**
   * The AI account (plan login email) linked to this person: the one they connected themselves. Each AI
   * account belongs to one person at a time (report_claude_connection).
   */
  assigned_email: string | null;
  claude: { state: string; email: string | null; plan: string | null; checked_at: string } | null;
  /** The workspace AI key a Super Admin connected, and whether this person may build with it */
  workspace_ai?: WorkspaceAiInfo;
  /** Their newest free trial (lib/trials.ts); `blocked` when it is over and keeps them from running AI */
  trial?: { blocked?: boolean } | null;
  /** Their plan (lib/plans.ts); null while plans are off, and for admin roles */
  plan?: PlanInfo | null;
  /** On the Pro plan, also while plans are off: the menu offers AI STUDIO PRO too */
  pro?: boolean;
  /** Features an admin turned off for this account */
  off?: string[];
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
    accessRequest = aiRpc(sb, 'my_ai_access').then(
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

/** Whether the person's plan lets them build with `model` (same rule as checkAiAccess in lib/auth/server.ts) */
export const planAllows = (a: AiAccessInfo | null, model: string) => {
  return !planAiOnly(a) || isCompanyModel(model) || isFreeModel(model) || (model.startsWith('anthropic/') && workspaceAiReady(a));
};
/** Their plan, or an admin's change to their account, leaves out "own AI": no API keys, no subscriptions of their own */
export const planAiOnly = (a: AiAccessInfo | null) => a?.role === 'customer' && (ownAiOff(a) || (!!a.plan && !planOver(a.plan) && !a.plan.own_ai));
/** An admin turned it off, so a bigger plan wouldn't bring it back */
export const ownAiOff = (a: AiAccessInfo | null) => a?.role === 'customer' && !!a.off?.includes('own_ai');

/** A Super Admin connected the workspace AI key, and an admin lets this person build with it. */
export const workspaceAiReady = (a: AiAccessInfo | null) => !!a?.workspace_ai?.connected && !!a.workspace_ai.allowed;

/** Builds left this month with the workspace AI key; null when there's no limit. */
export const workspaceBuildsLeft = (a: AiAccessInfo | null): number | null => {
  const w = a?.workspace_ai;
  return w && w.limit != null ? Math.max(0, w.limit - w.used) : null;
};

/**
 * Whether an API-key model (anthropic/...) builds with the workspace AI key for this person: they may use it,
 * and they have no key of their own in this browser. Same order as anthropicForBuild in lib/ai/workspace-key.ts.
 */
export const buildsWithWorkspaceKey = (a: AiAccessInfo | null) => workspaceAiReady(a) && !getStoredAnthropicKey();

/**
 * Whether this browser holds the person's own key for `model`: their Anthropic key for an API-key model, or their
 * key for that provider (More, AI). Their own key is their own account, so the own-plan rule allows it
 * (usesOwnKey in lib/auth/server.ts).
 */
export const ownKeyFor = (model: string) => {
  if (model.startsWith('anthropic/')) return !!getStoredAnthropicKey();
  const ref = parseApiModelId(model);
  return !!ref && ref.provider.kind === 'cloud' && !!getStoredProviderKeys()[ref.provider.id];
};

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

// Where to look when someone's model is turned off: the default first, then the other latest models
// (the cheaper ones before the most capable), then earlier versions
const FALLBACK_ORDER = (() => {
  const latest = STUDIO_MODELS.filter((m) => m.latest).map((m) => m.id);
  const i = Math.max(0, latest.indexOf(DEFAULT_STUDIO_MODEL));
  return [...latest.slice(i), ...latest.slice(0, i), ...STUDIO_MODELS.filter((m) => !m.latest).map((m) => m.id)];
})();

/**
 * The model to build with under the admin's rules: the same model on the person's own plan when they must
 * use it (a model stays when they may use the workspace AI key or brought their own key for it), and the nearest allowed model when
 * theirs is turned off for their role. Returns `model` itself when it's fine, or when nothing is allowed
 * (the server then explains why it can't build).
 */
export function fitModelToAccess(a: AiAccessInfo | null, model: string): string {
  if (!a) return model;
  // AI STUDIO PRO is the Pro plan's name for the same AI
  if (model === COMPANY_PRO_MODEL_ID && !a.pro) model = COMPANY_MODEL_ID;
  // A plan without "own AI": the AI it includes
  if (!planAllows(a, model)) return COMPANY_MODEL_ID;
  const ownPlanNeeded =
    claudeCodeOnly(a) &&
    !model.startsWith('claude-code/') &&
    !model.startsWith('codex/') &&
    !model.startsWith('antigravity/') &&
    !isFreeModel(model) &&
    !isCompanyModel(model) &&
    !(model.startsWith('anthropic/') && workspaceAiReady(a)) &&
    !ownKeyFor(model);
  const m = ownPlanNeeded ? toClaudeCodeModel(model) : model;
  if (modelAllowed(a, m)) return m;
  const source = m.startsWith('claude-code/') ? 'claude-code' : 'anthropic';
  const sameSource = FALLBACK_ORDER.map((id) => `${source}/${id}`).find((id) => modelAllowed(a, id));
  if (sameSource || claudeCodeOnly(a)) return sameSource || m;
  return OTHER_MODELS.map((o) => o.id).find((id) => modelAllowed(a, id)) || m;
}

// ---------------------------------------------------------------------------
// Free AI (lib/ai/free-ai.ts): free builds per day on the company's OpenRouter key
// ---------------------------------------------------------------------------

let freeRequest: Promise<FreeAiStatus | null> | null = null;

export function loadFreeAi(force = false): Promise<FreeAiStatus | null> {
  if (!authEnabled) return Promise.resolve(null);
  if (!freeRequest || force) {
    freeRequest = fetch('/api/free-ai', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<FreeAiStatus>) : null))
      .catch(() => null);
  }
  return freeRequest;
}

/** `fresh`: ask again when the component appears, for today's up-to-date count */
export function useFreeAi(fresh = false) {
  const [free, setFree] = useState<FreeAiStatus | null>(null);
  useEffect(() => {
    let alive = true;
    loadFreeAi(fresh).then((f) => alive && setFree(f));
    return () => {
      alive = false;
    };
  }, [fresh]);
  const reload = useCallback(() => loadFreeAi(true).then(setFree), []);
  return { free, reload };
}

// ---------------------------------------------------------------------------
// Company AI (lib/ai/company-ai.ts): the company's DeepSeek key, within the token limits an admin set
// ---------------------------------------------------------------------------

let companyRequest: Promise<CompanyAiStatus | null> | null = null;

export function loadCompanyAi(force = false): Promise<CompanyAiStatus | null> {
  if (!authEnabled) return Promise.resolve(null);
  if (!companyRequest || force) {
    companyRequest = fetch('/api/company-ai', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<CompanyAiStatus>) : null))
      .catch(() => null);
  }
  return companyRequest;
}

export function useCompanyAi(fresh = false) {
  const [company, setCompany] = useState<CompanyAiStatus | null>(null);
  useEffect(() => {
    let alive = true;
    loadCompanyAi(fresh).then((c) => alive && setCompany(c));
    return () => {
      alive = false;
    };
  }, [fresh]);
  const reload = useCallback(() => loadCompanyAi(true).then(setCompany), []);
  return { company, reload };
}

/** "120K of 1M tokens left in these 5 hours · 2M of 2.5M left this week · 1.2M of 5M left this month", or that there's no limit */
export function companyUsageText(c: CompanyAiStatus | null): string {
  if (!c) return '';
  const parts: string[] = [];
  if (c.windowTokens != null) parts.push(`${formatTokens(Math.max(0, c.windowTokens - c.usedWindow))} of ${formatTokens(c.windowTokens)} tokens left in these ${c.windowHours} hours`);
  if (c.weeklyTokens != null) parts.push(`${formatTokens(Math.max(0, c.weeklyTokens - c.usedWeek))} of ${formatTokens(c.weeklyTokens)} left this week`);
  if (c.monthlyTokens != null) parts.push(`${formatTokens(Math.max(0, c.monthlyTokens - c.usedMonth))} of ${formatTokens(c.monthlyTokens)} left this month`);
  const extras = companyExtrasText(c);
  if (extras) parts.push(extras.replace(/\.$/, ''));
  return parts.length ? parts.join(' · ') + '.' : 'No token limit.';
}

/** What comes beside the limits: extra tokens, pay-per-use, and why it is paused */
export function companyExtrasText(c: CompanyAiStatus): string {
  const parts: string[] = [];
  if (c.extraTokens > 0) parts.push(`${formatTokens(c.extraTokens)} extra tokens, used after your limits`);
  if (c.blocked === 'budget') parts.push('Paused until the 1st: your company reached its monthly spending limit');
  else if (c.blocked && !c.paygAllowed) parts.push('The tokens your company shares are used up for now');
  if (c.paygAllowed && c.paygPricePerMillion > 0) {
    parts.push(`Pay-per-use on: $${c.paygPricePerMillion.toFixed(2)} per million extra tokens`);
  }
  if (c.owed > 0) parts.push(`$${c.owed.toFixed(2)} owed for pay-per-use${c.paygCapUsd != null ? ` (limit $${c.paygCapUsd.toFixed(2)})` : ''}`);
  return parts.length ? parts.join(' · ') + '.' : '';
}

/** "7 of 10 free builds left today", or that there's no limit */
export function freeUsageText(f: FreeAiStatus | null): string {
  if (!f) return '';
  if (f.limit === null) return `No daily limit. ${f.used} free ${f.used === 1 ? 'build' : 'builds'} today.`;
  const left = Math.max(0, f.limit - f.used);
  return `${left} of ${f.limit} free ${f.limit === 1 ? 'build' : 'builds'} left today. Resets at midnight (UTC).`;
}

export const pausedMessage = (a: AiAccessInfo) =>
  `An administrator has paused AI for your account, so ${brand.shortName} can't build right now.${a.ai_paused_reason ? ` Reason: ${a.ai_paused_reason}` : ''}`;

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

// A key added or removed in this browser changes which providers there are: ask again next time
if (typeof window !== 'undefined') {
  window.addEventListener('lumen:api-key-changed', () => {
    apiModelsRequest = null;
  });
}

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
