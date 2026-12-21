/**
 * Company AI on the server: builds on the company's DeepSeek key, and on the company's OpenRouter key when DeepSeek
 * can't answer (refused key, no balance left, busy, down). A Super Admin saves both keys in Admin -> Settings,
 * encrypted by this server (lib/ai/workspace-key.ts): the database only ever holds ciphertext.
 *
 * Tokens: every request with company AI adds the tokens the AI read and wrote to the person's count for the day
 * (record_company_ai_tokens), from the provider's own usage report, or estimated from the text (4 characters a
 * token) when there is none. A build is refused once the person's daily or monthly tokens are used up
 * (use_company_ai). A build that starts under the limit finishes, so the last one can go a little over.
 */
import type { NextRequest } from 'next/server';
import type { OpenAIProvider } from '@ai-sdk/openai';
import type { LanguageModelV2, LanguageModelV2Middleware, LanguageModelV2Usage } from '@ai-sdk/provider';
import { wrapLanguageModel } from 'ai';
import { authForRequest, type AiAccess } from '@/lib/auth/server';
import { apiProviderById, type ApiProviderSettings } from './api-providers';
import { chatClient, describeApiError, type ApiChatModel } from './api-provider-server';
import { COMPANY_AI_OFF, COMPANY_MODEL_NAME, companyLimitMessage, type CompanyAiStatus } from './company-ai';
import { decryptKey, ENCRYPTION_ENV } from './workspace-key';
import { DEFAULT_DEEPSEEK_MODEL, type BackupModel } from './deepseek-models';

const DEEPSEEK_MODELS_URL = 'https://api.deepseek.com/models';
const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';

type UseResult = {
  ok: boolean;
  reason?: string;
  period?: 'day' | 'month';
  limit?: number | null;
  deepseek_ciphertext?: string | null;
  deepseek_model?: string;
  backup_ciphertext?: string | null;
  backup_model?: string;
};

type Supabase = NonNullable<ReturnType<typeof authForRequest>>;

type Tokens = { input: number; output: number };

/** Tokens read and written: the provider's report, or about 4 characters a token when it sent none */
function counted(usage: LanguageModelV2Usage | undefined, prompt: unknown, outChars: number): Tokens {
  const input = usage?.inputTokens ?? 0;
  const output = usage?.outputTokens ?? 0;
  if (input + output > 0) return { input, output };
  if ((usage?.totalTokens ?? 0) > 0) return { input: usage!.totalTokens!, output: 0 };
  return { input: Math.ceil(JSON.stringify(prompt ?? '').length / 4), output: Math.ceil(outChars / 4) };
}

const textChars = (content: ReadonlyArray<{ type: string; text?: string }> | undefined) =>
  (content || []).reduce((n, p) => n + (p.type === 'text' || p.type === 'reasoning' ? (p.text?.length ?? 0) : 0), 0);

function recorder(sb: Supabase) {
  return ({ input, output }: Tokens, backup: boolean) => {
    if (!(input + output > 0)) return;
    void Promise.resolve(
      sb.rpc('record_company_ai_tokens', { p_input: Math.ceil(input), p_output: Math.ceil(output), p_backup: backup }),
    ).then(
      ({ error }) => error && console.error('[company-ai] Could not count tokens:', error.message),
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
    console.warn('[company-ai] DeepSeek did not answer; using the backup OpenRouter key.', describe(error));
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

/**
 * The AI model for one request with company AI, or why it can't be used. `count`: this request is a new build.
 * Call it after checkAiAccess.
 */
export async function companyChatModel(request: NextRequest, access: AiAccess | null, { count }: { count: boolean }): Promise<ApiChatModel> {
  const sb = access ? authForRequest(request) : null;
  if (!sb) return { ok: false, status: 401, error: `Sign in to AI Studio to use ${COMPANY_MODEL_NAME}.`, reason: 'signed_out' };
  const { data, error } = await sb.rpc('use_company_ai', { p_count: count });
  const result = (error ? null : data) as UseResult | null;
  if (!result) return { ok: false, status: 503, error: `Could not check your ${COMPANY_MODEL_NAME} tokens. Try again in a moment.`, reason: 'company_ai_unknown' };
  if (!result.ok) {
    if (result.reason === 'limit_reached') {
      return { ok: false, status: 429, error: companyLimitMessage(result.period === 'month' ? 'month' : 'day', result.limit), reason: 'company_ai_limit' };
    }
    return { ok: false, status: 403, error: COMPANY_AI_OFF, reason: result.reason || 'company_ai_off' };
  }

  const deepseekKey = decryptKey(result.deepseek_ciphertext);
  const backupKey = decryptKey(result.backup_ciphertext);
  if (!deepseekKey && !backupKey) {
    console.error(`[company-ai] This server can't read the saved company keys: check ${ENCRYPTION_ENV}.`);
    return {
      ok: false,
      status: 503,
      error: `${COMPANY_MODEL_NAME} can't be used right now. Ask your admin to check it in Admin → Settings.`,
      reason: 'company_ai_unreadable',
    };
  }

  const deepseek = apiProviderById('deepseek')!;
  const openrouter = apiProviderById('openrouter')!;
  if (deepseek.kind !== 'cloud' || openrouter.kind !== 'cloud') throw new Error('DeepSeek and OpenRouter must be cloud providers.');
  const dsSettings: ApiProviderSettings | null = deepseekKey ? { baseURL: deepseek.baseURL, apiKey: deepseekKey, label: COMPANY_MODEL_NAME } : null;
  const orSettings: ApiProviderSettings | null = backupKey ? { baseURL: openrouter.baseURL, apiKey: backupKey, label: COMPANY_MODEL_NAME } : null;

  const dsModel = dsSettings ? chatClient(deepseek, dsSettings).chat(result.deepseek_model || DEFAULT_DEEPSEEK_MODEL) : null;
  const orModel = orSettings ? chatClient(openrouter, orSettings).chat(result.backup_model || 'deepseek/deepseek-chat') : null;
  const main = (dsModel || orModel)!;
  const provider = dsModel ? deepseek : openrouter;
  const settings = (dsSettings || orSettings)!;
  const modelName = dsModel ? result.deepseek_model || DEFAULT_DEEPSEEK_MODEL : result.backup_model || 'deepseek/deepseek-chat';

  const model = wrapLanguageModel({ model: main, middleware: companyMiddleware(dsModel ? orModel : null, recorder(sb), !dsModel) });
  // Every request in the build (the plan, the code, finishing a cut-off file) goes through the same model
  const client = Object.assign(() => model, chatClient(provider, settings), { chat: () => model, languageModel: () => model }) as unknown as OpenAIProvider;
  return {
    ok: true,
    ref: { id: `api:${provider.id}/${modelName}`, provider, model: modelName },
    label: COMPANY_MODEL_NAME,
    client,
    model,
    explain: (e) => describeApiError(e, provider, settings),
  };
}

/** The signed-in person's company AI: open to them or not, their limits and what they used */
export async function myCompanyAi(request: NextRequest): Promise<CompanyAiStatus> {
  const none: CompanyAiStatus = { available: false, dailyTokens: null, monthlyTokens: null, usedToday: 0, usedMonth: 0 };
  const sb = authForRequest(request);
  if (!sb) return none;
  const { data, error } = await sb.rpc('my_company_ai');
  if (error || !data) return none;
  const d = data as Record<string, unknown>;
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    available: d.available === true,
    dailyTokens: num(d.daily_tokens),
    monthlyTokens: num(d.monthly_tokens),
    usedToday: Number(d.used_today) || 0,
    usedMonth: Number(d.used_month) || 0,
  };
}

/** The shape of a DeepSeek key, checked before it is sent anywhere */
export const looksLikeDeepSeekKey = (k: string) => /^sk-[A-Za-z0-9_-]{16,300}$/.test(k) && !/^sk-(ant|or)-/.test(k);

/** Asks DeepSeek whether the key works by listing its models, which costs nothing. Returns the model names. */
export async function checkDeepSeekKey(apiKey: string): Promise<{ ok: true; models: string[] } | { ok: false; error: string }> {
  try {
    const res = await fetch(DEEPSEEK_MODELS_URL, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15_000), redirect: 'error' });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: 'DeepSeek rejected this key. Check that you copied all of it, and that it has not been deleted.' };
    }
    if (!res.ok) return { ok: false, error: `DeepSeek answered with an error (${res.status}). Try again in a moment.` };
    const json = (await res.json().catch(() => null)) as { data?: { id?: unknown }[] } | null;
    const models = (json?.data || []).map((m) => (typeof m?.id === 'string' ? m.id : '')).filter((id) => /^[A-Za-z0-9._:/-]{1,120}$/.test(id));
    return { ok: true, models };
  } catch {
    return { ok: false, error: "Couldn't reach DeepSeek to check the key. Try again in a moment." };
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

/** Whether OpenRouter has this model (its public list), or null when the list can't be read */
export async function openRouterHasModel(id: string): Promise<boolean | null> {
  try {
    const res = await fetch(OPENROUTER_MODELS_URL, { signal: AbortSignal.timeout(10_000), redirect: 'error' });
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as { data?: { id?: unknown }[] } | null;
    if (!Array.isArray(json?.data)) return null;
    return json.data.some((m) => m?.id === id);
  } catch {
    return null;
  }
}
