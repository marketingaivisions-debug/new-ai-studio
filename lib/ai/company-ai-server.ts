/**
 * Company AI on the server: AI STUDIO CORE, built on the company's main key, and on the company's
 * OpenRouter key when the main one can't answer (refused key, no balance left, busy, down). A Super Admin saves both
 * keys in Admin -> Settings, encrypted by this server (lib/ai/workspace-key.ts): the database only holds ciphertext.
 *
 * It maps to a provider model here (lib/ai/deepseek-models.ts); nothing of that name reaches a browser.
 *
 * Tokens: every request adds the tokens it read and wrote to the person's count (record_company_ai_tokens), from the
 * provider's own usage report, or estimated from the text (4 characters a token) when there is none. Tokens the
 * provider had cached count for a tenth (lib/ai/token-meter.ts). The cost to the
 * company is worked out here from the price table (main) or OpenRouter's live price (backup). A build is refused once
 * the person's tokens for 5 hours, the week or the month are used up (use_company_ai), unless pay-per-use applies to them.
 */
import { brand } from '@/config/brand';
import type { NextRequest } from 'next/server';
import type { OpenAIProvider } from '@ai-sdk/openai';
import type { LanguageModelV2, LanguageModelV2Middleware, LanguageModelV2Usage } from '@ai-sdk/provider';
import { wrapLanguageModel } from 'ai';
import { aiAuthForRequest, type AiAccess } from '@/lib/auth/server';
import { apiProviderById, type ApiProviderSettings } from './api-providers';
import { chatClient, describeApiError, type ApiChatModel } from './api-provider-server';
import {
  COMPANY_AI_NAME,
  COMPANY_AI_OFF,
  COMPANY_BUDGET_MESSAGE,
  companyLimitMessage,
  companyPaygCapMessage,
  companyTeamLimitMessage,
  type CompanyAiStatus,
} from './company-ai';
import { CHOOSE_PLAN_MESSAGE } from '@/lib/plans';
import { costWithCache, deepSeekModel, pricesAt, type BackupModel } from './deepseek-models';
import { meterTokens, type MeteredTokens } from './token-meter';
import { decryptKey, ENCRYPTION_ENV } from './workspace-key';

const DEEPSEEK_MODELS_URL = 'https://api.deepseek.com/models';
const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';

/** The provider's model name */
export const COMPANY_API_MODEL = 'deepseek-flash';

/**
 * Which OpenRouter model stands in when the main key can't answer: the plain model id, else the newest
 * dated one with no ":batch" or ":tee" suffix (those are other products with other prices).
 */
const BACKUP_DATED = /^deepseek\/deepseek-v4\.1-flash-\d+$/;

export function pickBackupModel(models: BackupModel[]): BackupModel | undefined {
  const plain = models.find((m) => m.id === 'deepseek/deepseek-v4.1-flash');
  if (plain) return plain;
  return models.filter((m) => BACKUP_DATED.test(m.id)).sort((a, b) => b.id.localeCompare(a.id))[0];
}

type UseResult = {
  ok: boolean;
  reason?: string;
  period?: 'window' | 'week' | 'month';
  /** Hours in the usage window, and when the window or week that is used up ends */
  hours?: number;
  resets_at?: string | null;
  used?: number;
  limit?: number | null;
  cap?: number | null;
  owed?: number | null;
  payg?: boolean;
  /** Runs on extra tokens the person paid for */
  credit?: boolean;
  /** Their plan's name, when the limit is the plan's */
  plan?: string | null;
  month_ends?: string;
  deepseek_ciphertext?: string | null;
  backup_ciphertext?: string | null;
};

type Supabase = NonNullable<ReturnType<typeof aiAuthForRequest>>;

/** Tokens read (of which `cached` came from the provider's cache) and written */
type Tokens = { input: number; output: number; cached?: number };
type Prices = { input: number; output: number; cacheHit?: number };

/** Tokens read and written: the provider's report, or about 4 characters a token when it sent none */
function counted(usage: LanguageModelV2Usage | undefined, prompt: unknown, outChars: number): Tokens {
  const input = usage?.inputTokens ?? 0;
  const output = usage?.outputTokens ?? 0;
  if (input + output > 0) return { input, output, cached: usage?.cachedInputTokens ?? 0 };
  if ((usage?.totalTokens ?? 0) > 0) return { input: usage!.totalTokens!, output: 0 };
  return { input: Math.ceil(JSON.stringify(prompt ?? '').length / 4), output: Math.ceil(outChars / 4) };
}

const textChars = (content: ReadonlyArray<{ type: string; text?: string }> | undefined) =>
  (content || []).reduce((n, p) => n + (p.type === 'text' || p.type === 'reasoning' ? (p.text?.length ?? 0) : 0), 0);

/**
 * Adds one request's tokens and cost to the person's count. Cost: the
 * main price in effect when the request ended (peak or off-peak), or the backup's price, per million tokens.
 */
function recorder(sb: Supabase, payg: boolean, credit: boolean, prices: { main: () => Prices; backup: Prices | null }, total: MeteredTokens & { requests: number }) {
  return ({ input, output, cached = 0 }: Tokens, backup: boolean) => {
    if (!(input + output > 0)) return;
    const p = backup && prices.backup ? prices.backup : prices.main();
    const cost = costWithCache(Math.ceil(input), Math.ceil(cached), Math.ceil(output), p);
    const metered = meterTokens({ prompt_tokens: Math.ceil(input), completion_tokens: Math.ceil(output), prompt_cache_hit_tokens: Math.min(Math.ceil(cached), Math.ceil(input)) });
    total.requests++;
    total.cacheHitTokens += metered.cacheHitTokens;
    total.cacheMissTokens += metered.cacheMissTokens;
    total.outputTokens += metered.outputTokens;
    total.weightedTokens += metered.weightedTokens;
    void Promise.resolve(
      sb.rpc('record_company_ai_tokens', {
        p_input: Math.ceil(input),
        p_cached: metered.cacheHitTokens,
        p_output: Math.ceil(output),
        p_backup: backup,
        p_payg: payg,
        p_cost: cost,
        p_tier: 'core',
        ...(credit ? { p_credit: true } : {}),
      }),
    ).then(
      ({ data, error }) => {
        if (error) return console.error('[company-ai] Could not count tokens:', error.message);
        const now = (data ?? {}) as { weighted?: number; left_today?: number | null; left_week?: number | null; left_month?: number | null };
        console.log(
          '[company-ai] Tokens:',
          JSON.stringify({
            cacheHitTokens: metered.cacheHitTokens,
            cacheMissTokens: metered.cacheMissTokens,
            outputTokens: metered.outputTokens,
            weightedTokensDeducted: now.weighted ?? metered.weightedTokens,
            remainingWindow: now.left_today ?? 'no limit',
            remainingWeekly: now.left_week ?? 'no limit',
            remainingMonthly: now.left_month ?? 'no limit',
          }),
        );
      },
      (e) => console.error('[company-ai] Could not count tokens:', e instanceof Error ? e.message : e),
    );
  };
}

/**
 * Sends to the main model, and to the backup when the main one fails before answering. Counts the tokens of
 * whichever answered.
 */
export function companyMiddleware(
  backup: LanguageModelV2 | null,
  record: (tokens: Tokens, backup: boolean) => void,
  mainIsBackup = false,
): LanguageModelV2Middleware {
  const fallBack = (error: unknown) => {
    if (!backup) throw error;
    console.warn('[company-ai] The main model did not answer; using the backup.', describe(error));
    return backup;
  };
  return {
    middlewareVersion: 'v2',
    wrapGenerate: async ({ doGenerate, params }) => {
      let result;
      let usedBackup = mainIsBackup;
      try {
        result = await doGenerate();
      } catch (error) {
        result = await fallBack(error).doGenerate(params);
        usedBackup = true;
      }
      record(counted(result.usage, params.prompt, textChars(result.content as any)), usedBackup);
      return result;
    },
    wrapStream: async ({ doStream, params }) => {
      let result;
      let usedBackup = mainIsBackup;
      try {
        result = await doStream();
      } catch (error) {
        result = await fallBack(error).doStream(params);
        usedBackup = true;
      }
      let usage: LanguageModelV2Usage | undefined;
      let chars = 0;
      const stream = result.stream.pipeThrough(
        new TransformStream({
          transform(part, controller) {
            if (part.type === 'text-delta' || part.type === 'reasoning-delta') chars += part.delta.length;
            else if (part.type === 'finish') usage = part.usage;
            controller.enqueue(part);
          },
          flush() {
            record(counted(usage, params.prompt, chars), usedBackup);
          },
        }),
      );
      return { ...result, stream };
    },
  };
}

const describe = (error: unknown) => {
  const e = error as { statusCode?: unknown; message?: unknown };
  return typeof e?.statusCode === 'number' ? `HTTP ${e.statusCode}` : typeof e?.message === 'string' ? e.message.slice(0, 160) : '';
};

/** Adds settings the AI SDK has no option for to every request */
const withBody = (extra: Record<string, unknown>) => (body: string) => {
  try {
    return JSON.stringify({ ...JSON.parse(body), ...extra });
  } catch {
    return body;
  }
};

/**
 * The AI model for one request with company AI, or why it can't be used.
 * `count`: this request is a new build. Call it after checkAiAccess.
 */
export async function companyChatModel(
  request: NextRequest,
  access: AiAccess | null,
  { count }: { count: boolean },
): Promise<ApiChatModel> {
  const name = COMPANY_AI_NAME;
  const sb = access ? aiAuthForRequest(request) : null;
  if (!sb) return { ok: false, status: 401, error: `Sign in to ${brand.shortName} to use ${name}.`, reason: 'signed_out' };
  const { data, error } = await sb.rpc('use_company_ai', { p_count: count });
  const result = (error ? null : data) as UseResult | null;
  if (!result) return { ok: false, status: 503, error: `Could not check your ${name} tokens. Try again in a moment.`, reason: 'company_ai_unknown' };
  if (!result.ok) {
    if (result.reason === 'limit_reached') {
      return {
        ok: false,
        status: 429,
        error: companyLimitMessage(result.period ?? 'window', name, result.limit, result.plan, result.month_ends, { hours: result.hours, resetsAt: result.resets_at }),
        reason: 'company_ai_limit',
      };
    }
    if (result.reason === 'plan_needed') return { ok: false, status: 402, error: CHOOSE_PLAN_MESSAGE, reason: 'plan_needed' };
    if (result.reason === 'team_limit') {
      return { ok: false, status: 429, error: companyTeamLimitMessage(result.period === 'month' ? 'month' : 'window', name), reason: 'company_ai_team_limit' };
    }
    if (result.reason === 'budget_reached') return { ok: false, status: 429, error: COMPANY_BUDGET_MESSAGE, reason: 'company_ai_budget' };
    if (result.reason === 'payg_cap') {
      return { ok: false, status: 402, error: companyPaygCapMessage(result.cap, result.owed), reason: 'company_ai_payg_cap' };
    }
    return { ok: false, status: 403, error: COMPANY_AI_OFF, reason: result.reason || 'company_ai_off' };
  }

  const mainKey = decryptKey(result.deepseek_ciphertext);
  const backupKey = decryptKey(result.backup_ciphertext);
  const deepseek = apiProviderById('deepseek')!;
  const openrouter = apiProviderById('openrouter')!;
  if (deepseek.kind !== 'cloud' || openrouter.kind !== 'cloud') throw new Error('The main and backup providers must be cloud providers.');

  // The backup's model, from OpenRouter's live list
  const backupModel: BackupModel | undefined = backupKey ? pickBackupModel(await openRouterDeepSeekModels()) : undefined;
  const mainSettings: ApiProviderSettings | null = mainKey ? { baseURL: deepseek.baseURL, apiKey: mainKey, label: name } : null;
  const backupSettings: ApiProviderSettings | null = backupKey && backupModel ? { baseURL: openrouter.baseURL, apiKey: backupKey, label: name } : null;
  if (!mainSettings && !backupSettings) {
    console.error(`[company-ai] ${name} has no usable key: check the saved keys and ${ENCRYPTION_ENV}.`);
    return {
      ok: false,
      status: 503,
      error: `${name} can't be used right now. Ask your admin to check it in Admin → AI setup.`,
      reason: 'company_ai_unreadable',
    };
  }

  // Both think at length before they write unless told not to, and that thinking counts as written tokens: it used up
  // the limit of an answer before the code was finished
  const mainModel = mainSettings ? chatClient(deepseek, mainSettings, withBody({ thinking: { type: 'disabled' } })).chat(COMPANY_API_MODEL) : null;
  const backupChat = backupSettings && backupModel ? chatClient(openrouter, backupSettings, withBody({ reasoning: { enabled: false } })).chat(backupModel.id) : null;
  const main = (mainModel || backupChat)!;
  const provider = mainModel ? deepseek : openrouter;
  const settings = (mainSettings || backupSettings)!;
  const apiName = mainModel ? COMPANY_API_MODEL : backupModel!.id;

  const mainModelInfo = deepSeekModel(COMPANY_API_MODEL)!;
  const backupPrice = backupModel ? { input: backupModel.input, output: backupModel.output } : null;
  const total = { requests: 0, cacheHitTokens: 0, cacheMissTokens: 0, outputTokens: 0, weightedTokens: 0 };
  const record = recorder(sb, !!result.payg, !!result.credit, { main: () => pricesAt(mainModelInfo), backup: backupPrice }, total);
  const wrapped = wrapLanguageModel({ model: main, middleware: companyMiddleware(mainModel ? backupChat : null, record, !mainModel) });
  // Every request in the build (the plan, the code, finishing a cut-off file) goes through the same model
  const client = Object.assign(() => wrapped, { chat: () => wrapped, languageModel: () => wrapped }) as unknown as OpenAIProvider;
  return {
    ok: true,
    ref: { id: `api:${provider.id}/${apiName}`, provider, model: apiName },
    label: name,
    client,
    model: wrapped,
    explain: (e) => describeApiError(e, provider, settings),
    spent: () => ({ ...total }),
  };
}

/** The signed-in person's company AI: open to them or not, their limits, what they used and what they owe */
export async function myCompanyAi(request: NextRequest): Promise<CompanyAiStatus> {
  const none: CompanyAiStatus = {
    available: false,
    windowTokens: null,
    windowHours: 5,
    weeklyTokens: null,
    windowEnds: null,
    weekEnds: null,
    planLimits: null,
    monthlyTokens: null,
    monthEnds: null,
    extraTokens: 0,
    usedWindow: 0,
    usedWeek: 0,
    usedMonth: 0,
    paygAllowed: false,
    paygPricePerMillion: 0,
    paygCapUsd: null,
    owed: 0,
    blocked: null,
  };
  const sb = aiAuthForRequest(request);
  if (!sb) return none;
  const { data, error } = await sb.rpc('my_company_ai');
  if (error || !data) return none;
  const d = data as Record<string, unknown>;
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const when = (v: unknown) => (typeof v === 'string' ? v : null);
  return {
    available: d.available === true,
    weeklyTokens: num(d.weekly_tokens),
    usedWeek: Number(d.used_week) || 0,
    windowEnds: when(d.window_ends),
    weekEnds: when(d.week_ends),
    planLimits: Array.isArray(d.plan_limits)
      ? (d.plan_limits as Record<string, unknown>[]).map((p) => ({ id: String(p.id), name: String(p.name), windowTokens: num(p.window_tokens), windowHours: Number(p.window_hours) || 5, weeklyTokens: num(p.weekly_tokens), monthlyTokens: num(p.monthly_tokens) }))
      : null,
    windowTokens: num(d.window_tokens),
    windowHours: Number(d.window_hours) || 24,
    monthEnds: typeof d.month_ends === 'string' ? d.month_ends : null,
    extraTokens: Number(d.extra_tokens) || 0,
    monthlyTokens: num(d.monthly_tokens),
    usedWindow: Number(d.used_window) || 0,
    usedMonth: Number(d.used_month) || 0,
    paygAllowed: d.payg_allowed === true,
    paygPricePerMillion: Number(d.payg_price_per_million) || 0,
    paygCapUsd: num(d.payg_cap_usd),
    owed: Number(d.owed) || 0,
    blocked: d.blocked === 'budget' || d.blocked === 'team_window' || d.blocked === 'team_month' ? d.blocked : null,
  };
}

/** The shape of a DeepSeek key, checked before it is sent anywhere */
export const looksLikeDeepSeekKey = (k: string) => /^sk-[A-Za-z0-9_-]{16,300}$/.test(k) && !/^sk-(ant|or)-/.test(k);

/** Asks the main provider whether the key works by listing its models, which costs nothing */
export async function checkDeepSeekKey(apiKey: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch(DEEPSEEK_MODELS_URL, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15_000), redirect: 'error' });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "The key was refused. Check that you copied all of it, and that it hasn't been deleted." };
    }
    if (!res.ok) return { ok: false, error: `The key could not be checked (error ${res.status}). Try again in a moment.` };
    return { ok: true };
  } catch {
    return { ok: false, error: "Couldn't reach the service to check the key. Try again in a moment." };
  }
}

let backupList: { at: number; models: BackupModel[] } | null = null;

/**
 * OpenRouter's DeepSeek models with their prices now, in dollars per million tokens, from its public model list
 * (no key needed). Kept for 10 minutes. Empty when the list can't be read.
 */
export async function openRouterDeepSeekModels(): Promise<BackupModel[]> {
  if (backupList && Date.now() - backupList.at < 10 * 60_000) return backupList.models;
  try {
    const res = await fetch(OPENROUTER_MODELS_URL, { signal: AbortSignal.timeout(10_000), redirect: 'error' });
    if (!res.ok) return backupList?.models ?? [];
    const json = (await res.json().catch(() => null)) as {
      data?: { id?: unknown; name?: unknown; context_length?: unknown; pricing?: { prompt?: unknown; completion?: unknown } }[];
    } | null;
    const perMillion = (v: unknown) => Math.round(Number(v) * 1_000_000 * 10_000) / 10_000;
    const models = (json?.data || [])
      .filter((m) => typeof m?.id === 'string' && m.id.startsWith('deepseek/') && !m.id.endsWith(':free') && /^[A-Za-z0-9._:/-]{1,120}$/.test(m.id))
      .map((m) => ({
        id: m.id as string,
        name: typeof m.name === 'string' ? m.name : (m.id as string),
        input: perMillion(m.pricing?.prompt),
        output: perMillion(m.pricing?.completion),
        context: Number(m.context_length) || 0,
      }))
      .filter((m) => Number.isFinite(m.input) && Number.isFinite(m.output) && m.input >= 0 && m.output >= 0);
    backupList = { at: Date.now(), models };
    return models;
  } catch {
    return backupList?.models ?? [];
  }
}
