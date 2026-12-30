/**
 * Server side of the OpenAI-compatible providers in lib/ai/api-providers.ts: their AI SDK clients, their model
 * lists, and their errors in plain words. Server only: it reads keys from the server's variables.
 *
 * - Every client uses the AI SDK's Chat Completions model (never the Responses API), with the provider's own
 *   fixed address and key. The AI Gateway (AI_GATEWAY_API_KEY) never applies to these providers.
 * - A request never follows a redirect, so a key only ever goes to its provider's own address.
 * - When a provider refuses the output-token limit (400 naming max_tokens or max_completion_tokens), that
 *   request is sent once more without a limit. When the account can pay for a shorter answer only (402), it is
 *   sent once more with that length.
 * - Keys are never returned, logged or put in an error message.
 */
import { brand } from '@/config/brand';
import { createHash } from 'node:crypto';
import { createOpenAI, type OpenAIProvider } from '@ai-sdk/openai';
import { APICallError, generateText, RetryError } from 'ai';
import type { LanguageModelV2 } from '@ai-sdk/provider';
import {
  API_PROVIDERS,
  apiProviderById,
  isHiddenProvider,
  apiProviderSettings,
  chatModelsFromList,
  parseApiModelId,
  type ApiModelOption,
  type ApiModelRef,
  type ApiProvider,
  type ApiProviderSettings,
  type ServerEnv,
} from './api-providers';
import { startingModels } from './connect-keys';
import { getUserProviderKeys } from './request-keys';
import type { MeteredTokens } from './token-meter';

/** A Chat Completions model, or one wrapped around it (company AI's backup: lib/ai/company-ai-server.ts) */
type ChatModel = LanguageModelV2;

/** The providers the app owner set up on this server, with how to reach each */
/**
 * The provider settings for one request: the server's variables, with the person's own key (when they saved one
 * in their browser) in place of the server's for that provider. `own` lists the providers they have their own
 * key for. Their keys go only into this object, never into process.env, so nothing else can read them.
 */
export function apiEnvForRequest(request: Request): { env: ServerEnv; own: ReadonlySet<string> } {
  const keys = getUserProviderKeys(request);
  const env: ServerEnv = { ...process.env };
  for (const provider of API_PROVIDERS) {
    if (provider.kind === 'cloud' && keys[provider.id]) env[provider.keyEnv] = keys[provider.id];
  }
  return { env, own: new Set(Object.keys(keys)) };
}

export function configuredApiProviders(env: ServerEnv = process.env): { provider: ApiProvider; settings: ApiProviderSettings }[] {
  return API_PROVIDERS.flatMap((provider) => {
    const settings = apiProviderSettings(provider, env);
    return settings ? [{ provider, settings }] : [];
  });
}

/** Whether each provider is set up: true or false only, never a key or an address (for /api/ai-config) */
export function apiProvidersStatus(env: ServerEnv = process.env): Record<string, boolean> {
  return Object.fromEntries(API_PROVIDERS.filter((p) => !isHiddenProvider(p)).map((p) => [p.id, apiProviderSettings(p, env) !== null]));
}

// ---------------------------------------------------------------------------
// Errors in plain words
// ---------------------------------------------------------------------------

/** Hides keys and anything shaped like one (also partly masked ones, as "sk-abc***xyz") */
export function redactSecrets(text: string, secret?: string): string {
  let out = text;
  if (secret) out = out.split(secret).join('[hidden]');
  return out
    .replace(/\bbearer\s+\S+/gi, 'Bearer [hidden]')
    .replace(/\b(?:sk|pk|rk|gsk|xai|key|tok|token|api[-_]?key)[-_][A-Za-z0-9*._~+/=-]{4,}/gi, '[hidden]')
    .replace(/[A-Za-z0-9_-]{32,}/g, '[hidden]');
}

function isTimeout(error: unknown, depth = 0): boolean {
  if (!(error instanceof Error) || depth > 3) return false;
  return error.name === 'TimeoutError' || error.name === 'AbortError' || isTimeout(error.cause, depth + 1);
}

/** The provider's own words, without keys, kept short */
function providerDetail(error: unknown, secret?: string): string {
  // A failure in the middle of an answer arrives as a plain { message, code }
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : typeof (error as { message?: unknown } | null)?.message === 'string' ? (error as { message: string }).message : '';
  const text = redactSecrets(raw, secret).replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');
  return text.length > 160 ? `${text.slice(0, 157)}...` : text;
}

/** What to do about a person's own key that was refused */
const ownKeyHelp = (p: ApiProvider) =>
  p.id === 'gemini' ? 'A new key can take a minute to start working: wait a minute and try again, or copy the key again.' : 'Check it and try again.';

const keyRefused = (p: ApiProvider, label: string, own = false) =>
  p.kind === 'local'
    ? `${label} refused the request.`
    : own
      ? `${label} didn't accept your API key. ${ownKeyHelp(p)}`
      : `${label} didn't accept the server's API key (${p.keyEnv}).`;

/** What went wrong, told apart by what the person can do about it */
export type ApiFailure = 'key' | 'credit' | 'size' | 'limit' | 'model' | 'down' | 'other';

const NAMES_KEY = /\b(?:api|auth)[ _-]?key\b/i;
const NO_CREDIT = /insufficient[ _](?:quota|balance|credits?|funds)|(?:more|enough|out of|no|add) credits?\b|credit balance|exceeded your current quota|payment required/i;
const TOO_BIG = /request (?:is )?too large|context[ _](?:length|window)|maximum context|prompt is too long|reduce the length/i;

function failureOf(p: ApiProvider, status: number | undefined, text: string): ApiFailure {
  // Google and xAI say a key is wrong with error 400, not 401 ("Please pass a valid API key", "Incorrect API key provided")
  if (status === 401 || ((status === 400 || status === 403) && NAMES_KEY.test(text) && (p.id === 'gemini' || /incorrect|invalid|not valid|expired|wrong/i.test(text)))) return 'key';
  // Google's free plan has limits, not credit
  if (status === 402 || (p.id !== 'gemini' && NO_CREDIT.test(text))) return 'credit';
  if (status === 413 || TOO_BIG.test(text)) return 'size';
  if (status === 429) return 'limit';
  if (status === 403 || status === 404) return 'model';
  if (status !== undefined && status >= 500) return 'down';
  return 'other';
}

/** The provider's status and words, from a refused request or from a failure in the middle of an answer */
function readFailure(error: unknown): { status?: number; text: string } {
  if (APICallError.isInstance(error)) return { status: error.statusCode, text: `${error.message} ${error.responseBody ?? ''}` };
  const e = error as { code?: unknown; message?: unknown } | null;
  const code = Number(e?.code);
  return { status: code >= 400 && code < 600 ? code : undefined, text: typeof e?.message === 'string' ? e.message : '' };
}

const unreachable = (p: ApiProvider, label: string) =>
  p.kind === 'cloud' ? `Couldn't reach ${label}. Try again in a moment.` : `Couldn't reach ${label}. Check that it's running and that ${p.urlEnv} is right.`;

/** A provider's error as a short message people can act on. Never contains the key. `own`: the key is the person's own. */
export function describeApiError(error: unknown, provider: ApiProvider, settings: ApiProviderSettings, own = false): string {
  // The AI SDK tries busy (429), failing (5xx) and unreachable providers again, then reports the last error
  if (RetryError.isInstance(error) && error.lastError !== undefined) error = error.lastError;
  const label = settings.label;
  if (isTimeout(error)) return `${label} took too long to answer. Try again in a moment.`;
  const { status, text } = readFailure(error);
  const kind = failureOf(provider, status, text);
  if (kind === 'key') return keyRefused(provider, label, own);
  if (kind === 'credit') {
    return own
      ? `Your ${label} account doesn't have enough credit for this. Add credit there, or choose a cheaper${provider.id === 'openrouter' ? ' model or one with "free" in its name' : ' model'}.`
      : `The server's ${label} account doesn't have enough credit for this.`;
  }
  if (kind === 'size') {
    return provider.id === 'groq'
      ? "This is too big for your Groq plan: the free plan takes only small requests. Try a smaller change, upgrade your Groq plan, or choose another AI."
      : `This is too big for the model you chose at ${label}. Choose a larger model, or ask for a smaller change.`;
  }
  // OpenRouter offers most free models only to accounts that allow it
  if (status === 404 && provider.id === 'openrouter' && /data policy|privacy/i.test(text)) {
    return 'OpenRouter keeps this model from you because of your privacy settings there. Open Privacy in your OpenRouter settings and allow it, or choose another model.';
  }
  if (status === 403) {
    const why = providerDetail(error, settings.apiKey);
    return `${label} doesn't let ${own ? 'your' : "the server's"} account use this model${why ? `: ${why}` : ''}. Choose another model.`;
  }
  if (own && status === 429) {
    return provider.id === 'gemini'
      ? "Your Google key has reached its limit, or Google's free plan doesn't include this model. Choose Gemini Helium in the model menu, wait for the limit to reset, or turn on billing in Google AI Studio."
      : `${label} is busy, or your account there has reached its limit. Try again later.`;
  }
  if (status === 404) return `${label} couldn't find this model. Choose another model.`;
  if (status === 429) return `${label} is busy, or the server's account has reached its limit. Try again later.`;
  if (status !== undefined && status >= 500) return `${label} had a problem on its side (error ${status}). Try again in a moment.`;
  if (status === undefined && APICallError.isInstance(error)) return unreachable(provider, label);
  const detail = providerDetail(error, settings.apiKey);
  return `${label} couldn't run this request${detail ? `: ${detail}` : status ? ` (error ${status})` : ''}.`;
}

// ---------------------------------------------------------------------------
// Chat clients
// ---------------------------------------------------------------------------

// Google calls it max_output_tokens or maxOutputTokens
const OUTPUT_LIMIT = /max_?(?:completion_?|output_?)?tokens/i;

/** The same request without an output-token limit, or null when it had none */
function withoutOutputLimit(body: string): string | null {
  try {
    const json = JSON.parse(body);
    if (!json || typeof json !== 'object' || (json.max_tokens == null && json.max_completion_tokens == null)) return null;
    delete json.max_tokens;
    delete json.max_completion_tokens;
    return JSON.stringify(json);
  } catch {
    return null;
  }
}

/** The shortest answer worth asking for: less than this would stop in the middle of the first file */
export const MIN_AFFORDABLE_TOKENS = 4_000;

/** The same request with the answer length the account can pay for ("can only afford 5892"), or null when that is too short */
function withAffordableLimit(body: string, said: string): string | null {
  const afford = Math.floor(Number(said.match(/can only afford (\d+)/i)?.[1] ?? 0) * 0.95);
  if (afford < MIN_AFFORDABLE_TOKENS) return null;
  try {
    const json = JSON.parse(body);
    const key = json?.max_completion_tokens != null ? 'max_completion_tokens' : 'max_tokens';
    return json?.[key] > afford ? JSON.stringify({ ...json, [key]: afford }) : null;
  } catch {
    return null;
  }
}

/**
 * The AI SDK sends OpenAI's "developer" role for model ids that start with "o"; other providers expect "system".
 * OpenAI's newer models take only max_completion_tokens, which the AI SDK uses for the ids it knows.
 */
function forProvider(provider: ApiProvider, body: string): string {
  if (provider.id === 'openai') return body.replace(/"max_tokens":(\d+)/, '"max_completion_tokens":$1');
  if (!body.includes('"developer"')) return body;
  try {
    const json = JSON.parse(body);
    if (!Array.isArray(json?.messages)) return body;
    for (const m of json.messages) if (m && m.role === 'developer') m.role = 'system';
    return JSON.stringify(json);
  } catch {
    return body;
  }
}

/**
 * A provider's refusal in the form the AI SDK reads, { error: { message } }, with the reason in the server's log.
 * Google sends it inside a list, [{ error }], and others as { error: "text" }, { message } or { detail }, which the
 * AI SDK can't read: people then saw only "error 400".
 */
function readableRefusal(provider: ApiProvider, settings: ApiProviderSettings, res: Response, text: string): Response {
  let body = text;
  try {
    const json = JSON.parse(text);
    const first = Array.isArray(json) ? json[0] : json;
    const words = [first?.error?.message, first?.error, first?.message, first?.detail].find((w) => typeof w === 'string' && w);
    if (words) {
      // OpenRouter and Cline pass on another provider's refusal: its own words are in metadata.raw
      const raw = first.error?.metadata?.raw;
      const message = typeof raw === 'string' && /^provider returned error/i.test(words) ? `${words}: ${raw.slice(0, 600)}` : words;
      body = JSON.stringify({ error: { ...(typeof first.error === 'object' ? first.error : {}), message } });
      const status = first.error?.status;
      console.warn(`[ai-providers] ${provider.id} answered ${res.status}${typeof status === 'string' ? ` ${status}` : ''}: ${redactSecrets(message, settings.apiKey).replace(/\s+/g, ' ').slice(0, 400)}`);
    }
  } catch {}
  const headers = new Headers(res.headers);
  // The text is already unpacked, and may be shorter now
  headers.delete('content-encoding');
  headers.delete('content-length');
  return new Response(body, { status: res.status, statusText: res.statusText, headers });
}

/**
 * fetch for one provider's requests: never follows a redirect, sends no Authorization header when the provider
 * has no key, and when the provider refuses the output-token limit, sends that request once more without one.
 */
function providerFetch(provider: ApiProvider, settings: ApiProviderSettings): typeof fetch {
  const send = (input: RequestInfo | URL, init: RequestInit | undefined, body: BodyInit | null | undefined) => {
    const headers = new Headers(init?.headers);
    if (!settings.apiKey) headers.delete('authorization');
    return fetch(input, { ...init, headers, body, redirect: 'error' });
  };
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof init?.body !== 'string') return send(input, init, init?.body);
    const body = forProvider(provider, init.body);
    const res = await send(input, init, body);
    if (res.ok) return res;
    const text = await res.text();
    const again =
      res.status === 402
        ? withAffordableLimit(body, text)
        : (res.status === 400 || res.status === 422) && OUTPUT_LIMIT.test(text)
          ? withoutOutputLimit(body)
          : null;
    if (!again) return readableRefusal(provider, settings, res, text);
    console.warn(`[ai-providers] ${provider.id} refused the output-token limit; sending the request once more ${res.status === 402 ? 'with what the account can pay for' : 'without one'}`);
    const second = await send(input, init, again);
    return second.ok ? second : readableRefusal(provider, settings, second, await second.text());
  }) as typeof fetch;
}

/** A provider's client. Calling it, or languageModel(), makes a Chat Completions model, never a Responses API one. */
export function chatClient(provider: ApiProvider, settings: ApiProviderSettings, rewrite?: (body: string) => string): OpenAIProvider {
  const base = providerFetch(provider, settings);
  const openai = createOpenAI({
    name: provider.id,
    baseURL: settings.baseURL,
    // Always a string: left out, the AI SDK would use OPENAI_API_KEY instead. A provider with no key gets no
    // Authorization header at all (providerFetch removes it).
    apiKey: settings.apiKey ?? 'none',
    fetch: rewrite
      ? (((input: RequestInfo | URL, init?: RequestInit) =>
          base(input, typeof init?.body === 'string' ? { ...init, body: rewrite(init.body) } : init)) as typeof fetch)
      : base,
  });
  const chat = (modelId: string) => openai.chat(modelId);
  return Object.assign(chat, openai, { languageModel: chat });
}

export type ApiChatModel =
  | {
      ok: true;
      ref: ApiModelRef;
      /** The provider's name people see */
      label: string;
      /** Chat Completions client for this provider */
      client: OpenAIProvider;
      /** The model to pass to streamText, generateText or generateObject */
      model: ChatModel;
      /** An error from this provider in plain words, without the key */
      explain: (error: unknown) => string;
      /** What this request has used so far, on the company's tokens (lib/ai/company-ai-server.ts) */
      spent?: () => MeteredTokens & { requests: number };
    }
  | { ok: false; status: number; reason: string; error: string };

export type ApiChatModelReady = Extract<ApiChatModel, { ok: true }>;

/**
 * The AI SDK model for an "api:<provider>/<model>" id, or why it can't be used: the id isn't valid, or the app
 * owner hasn't set that provider up. Call it after checkAiAccess, before anything is sent. `own` lists the providers
 * the person has their own key for (apiEnvForRequest), so errors speak of their key.
 */
export function apiChatModel(id: string, env: ServerEnv = process.env, own?: ReadonlySet<string>): ApiChatModel {
  const ref = parseApiModelId(id, env);
  if (!ref) {
    const known = parseApiModelId(id);
    return known
      ? {
          ok: false,
          status: 400,
          reason: 'provider_not_set_up',
          error: `${known.provider.label} isn't set up on this server. Choose another model from the model menu.`,
        }
      : { ok: false, status: 400, reason: 'unknown_model', error: `${brand.shortName} can't use this model. Choose one from the model menu, then try again.` };
  }
  const { settings, ...plainRef } = ref;
  const client = chatClient(ref.provider, settings);
  return {
    ok: true,
    ref: plainRef,
    label: settings.label,
    client,
    model: client.chat(ref.model),
    explain: (error) => describeApiError(error, ref.provider, settings, own?.has(ref.provider.id)),
  };
}

/**
 * OpenRouter with a list of models it tries in order (its own fallback routing: "models"), whatever model a
 * request names. Used by Free AI (lib/ai/free-ai-server.ts): if one free model is busy or down, OpenRouter
 * moves to the next one.
 */
export function openRouterFallbackModel(apiKey: string, models: string[], label: string): ApiChatModelReady {
  const provider = apiProviderById('openrouter')!;
  if (provider.kind !== 'cloud' || !models.length) throw new Error('OpenRouter fallback needs at least one model.');
  const settings: ApiProviderSettings = { baseURL: provider.baseURL, apiKey, label };
  const rewrite = (body: string) => {
    try {
      const json = JSON.parse(body);
      if (!json || typeof json !== 'object' || !Array.isArray(json.messages)) return body;
      json.model = models[0];
      if (models.length > 1) json.models = models;
      return JSON.stringify(json);
    } catch {
      return body;
    }
  };
  const client = chatClient(provider, settings, rewrite);
  return {
    ok: true,
    ref: { id: `api:openrouter/${models[0]}`, provider, model: models[0] },
    label,
    client,
    model: client.chat(models[0]),
    explain: (error) => describeApiError(error, provider, settings),
  };
}

// ---------------------------------------------------------------------------
// Model lists
// ---------------------------------------------------------------------------

const LIST_TIMEOUT_MS = 8_000;
const LIST_FRESH_MS = 10 * 60_000;
/** A list that failed is asked for again sooner */
const FAILED_LIST_FRESH_MS = 10_000;
const MAX_LIST_CHARS = 8 * 1024 * 1024;

export interface ProviderModelList {
  models: ApiModelOption[];
  /** Why the list couldn't be loaded, in plain words */
  error?: string;
}

/** OpenRouter shows its model list to anyone, so the list says nothing about the key: its key page does */
async function openRouterRefusesKey(settings: ApiProviderSettings): Promise<boolean> {
  try {
    const res = await fetch(`${settings.baseURL}/key`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${settings.apiKey}` },
      redirect: 'error',
      signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
    });
    await res.body?.cancel().catch(() => {});
    return res.status === 401 || res.status === 403;
  } catch {
    return false;
  }
}

async function fetchModelList(provider: ApiProvider, settings: ApiProviderSettings, own: boolean): Promise<ProviderModelList> {
  const label = settings.label;
  const unreadable = { models: [], error: `${label} sent a model list ${brand.shortName} can't read.` };
  const keyRefusal = provider.id === 'openrouter' && settings.apiKey ? openRouterRefusesKey(settings) : Promise.resolve(false);
  let res: Response;
  try {
    res = await fetch(`${settings.baseURL}/models`, {
      headers: { Accept: 'application/json', ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {}) },
      redirect: 'error',
      signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
    });
  } catch (error) {
    const slow = isTimeout(error);
    console.warn(`[ai-providers] ${provider.id}: model list ${slow ? 'timed out' : 'unreachable'}`);
    return { models: [], error: slow ? `${label} took too long to answer.` : unreachable(provider, label) };
  }
  if (!res.ok) {
    console.warn(`[ai-providers] ${provider.id}: model list answered ${res.status}`);
    const said = (await res.text().catch(() => '')).slice(0, 4000);
    const refused = res.status === 403 || failureOf(provider, res.status, said) === 'key';
    return { models: [], error: refused ? keyRefused(provider, label, own) : `${label} answered with an error (${res.status}).` };
  }
  if (await keyRefusal) {
    await res.body?.cancel().catch(() => {});
    return { models: [], error: keyRefused(provider, label, own) };
  }
  let payload: unknown;
  try {
    const text = await res.text();
    if (text.length > MAX_LIST_CHARS) return unreadable;
    payload = JSON.parse(text);
  } catch (error) {
    return isTimeout(error) ? { models: [], error: `${label} took too long to answer.` } : unreadable;
  }
  const models = chatModelsFromList(provider, payload);
  return models ? { models } : unreadable;
}

const lists = new Map<string, { at: number; failed: boolean; list: Promise<ProviderModelList> }>();

/**
 * A provider's chat models (GET {base}/models with the server's key), kept in this server's memory for about
 * 10 minutes per provider. Requests that arrive while one is on its way share it. `own`: the key is the person's own.
 */
export function providerModels(provider: ApiProvider, settings: ApiProviderSettings, own = false): Promise<ProviderModelList> {
  // Per key as well: one person's key may see other models than another's, or be refused
  const key = `${provider.id} ${settings.baseURL} ${settings.apiKey ? createHash('sha256').update(settings.apiKey).digest('hex').slice(0, 16) : '-'}`;
  if (lists.size > 500) {
    for (const [k, v] of lists) if (Date.now() - v.at >= LIST_FRESH_MS) lists.delete(k);
  }
  const hit = lists.get(key);
  if (hit && Date.now() - hit.at < (hit.failed ? FAILED_LIST_FRESH_MS : LIST_FRESH_MS)) return hit.list;
  const entry = {
    at: Date.now(),
    failed: false,
    list: fetchModelList(provider, settings, own).catch((): ProviderModelList => ({ models: [], error: `${settings.label} sent a model list ${brand.shortName} can't read.` })),
  };
  void entry.list.then((result) => {
    entry.failed = !!result.error;
  });
  lists.set(key, entry);
  return entry.list;
}

// ---------------------------------------------------------------------------
// Trying a person's key before it is saved
// ---------------------------------------------------------------------------

const TRY_TIMEOUT_MS = 20_000;
const TRY_ALL_MS = 50_000;

/**
 * Whether a key really writes: a few words from the models people would start with, best first, until one answers.
 * A model list says little (some providers show it to anyone, and an account without credit sees it too).
 * Gives the model to start with, or why the key can't be used, in plain words.
 */
export async function tryProviderKey(provider: ApiProvider, settings: ApiProviderSettings): Promise<{ model: string } | { error: string }> {
  const list = await providerModels(provider, settings, true);
  if (list.error) return { error: list.error };
  const { best, free } = startingModels(list.models);
  if (!best.length && !free.length) return { error: `${settings.label} shows no models ${brand.shortName} can build with for this key.` };
  const client = chatClient(provider, settings);
  const until = Date.now() + TRY_ALL_MS;
  let queue = [...best, ...free];
  let slow: string | null = null;
  let problem: { kind: ApiFailure; error: string } | null = null;
  while (queue.length && Date.now() < until) {
    const id = queue.shift()!;
    const model = parseApiModelId(id)?.model;
    if (!model) continue;
    try {
      await generateText({
        model: client.chat(model),
        prompt: 'Reply with the word OK and nothing else.',
        // The shortest answer a build needs, so an account that can't pay for one is found out now. Only what is written is billed
        maxOutputTokens: MIN_AFFORDABLE_TOKENS,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(Math.min(TRY_TIMEOUT_MS, Math.max(1_000, until - Date.now()))),
      });
      return { model: id };
    } catch (error) {
      const { status, text } = readFailure(error);
      const kind: ApiFailure = isTimeout(error) || (status === undefined && APICallError.isInstance(error)) ? 'down' : failureOf(provider, status, text);
      if (kind === 'key') return { error: describeApiError(error, provider, settings, true) };
      if (kind === 'down') slow ??= id;
      // Without credit only the free models can answer
      if (kind === 'credit') queue = queue.filter((q) => free.includes(q));
      if (!problem || (kind === 'credit' && problem.kind !== 'credit')) problem = { kind, error: describeApiError(error, provider, settings, true) };
    }
  }
  // Slow or down for a moment says nothing about the key, which the provider's list accepted
  if (slow && problem?.kind === 'down') return { model: slow };
  return { error: problem?.error ?? `${settings.label} took too long to answer. Try again in a moment.` };
}
