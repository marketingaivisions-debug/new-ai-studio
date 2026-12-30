/**
 * AI providers that speak the OpenAI-compatible Chat Completions API (POST {base}/chat/completions,
 * GET {base}/models, "Authorization: Bearer <key>"). The app owner turns each one on with a server variable.
 *
 * Their models have ids like "api:<provider>/<the provider's own model id>", for example
 * "api:openrouter/anthropic/claude-sonnet-4.5" or "api:groq/openai/gpt-oss-120b". Everything after the
 * first "/" is the provider's own id and may itself contain "/". parseApiModelId is the one place that reads
 * these ids; check isApiModelId before any other kind of model id, so an "api:" id never takes the
 * Anthropic, workspace-key or AI plan paths.
 *
 * Safe in the browser: this file holds no secrets, only the names of the server variables. The cloud
 * addresses are fixed here. Only the local and custom servers take their address from a server variable,
 * and nothing in a request can choose an address. Keys and those addresses are read on the server only
 * (apiProviderSettings with process.env, in lib/ai/api-provider-server.ts).
 */

interface ProviderBase {
  /** Used in model ids: "api:<id>/..." */
  id: string;
  /** What people see */
  label: string;
}

/** A hosted provider: a fixed address, turned on by its API key */
export interface CloudApiProvider extends ProviderBase {
  kind: 'cloud';
  baseURL: string;
  keyEnv: string;
}

/** A program on a computer the app owner runs, with no key: turned on by setting its address */
export interface LocalApiProvider extends ProviderBase {
  kind: 'local';
  urlEnv: string;
  /** The program's usual address, shown as a suggestion */
  defaultURL: string;
}

/** The app owner's own OpenAI-compatible server: its address, an optional key, and the name people see */
export interface CustomApiProvider extends ProviderBase {
  kind: 'custom';
  urlEnv: string;
  keyEnv: string;
  nameEnv: string;
}

export type ApiProvider = CloudApiProvider | LocalApiProvider | CustomApiProvider;

const cloud = (id: string, label: string, baseURL: string, keyEnv: string): CloudApiProvider => ({ kind: 'cloud', id, label, baseURL, keyEnv });

export const API_PROVIDERS: readonly ApiProvider[] = Object.freeze([
  cloud('openrouter', 'OpenRouter', 'https://openrouter.ai/api/v1', 'OPENROUTER_API_KEY'),
  // Google's own OpenAI-compatible address; free keys at Google AI Studio
  cloud('gemini', 'Google AI Studio (Gemini)', 'https://generativelanguage.googleapis.com/v1beta/openai', 'GEMINI_API_KEY'),
  cloud('fireworks', 'Fireworks AI', 'https://api.fireworks.ai/inference/v1', 'FIREWORKS_API_KEY'),
  cloud('deepseek', 'DeepSeek', 'https://api.deepseek.com', 'DEEPSEEK_API_KEY'),
  cloud('cline', 'Cline', 'https://api.cline.bot/api/v1', 'CLINE_API_KEY'),
  cloud('groq', 'Groq', 'https://api.groq.com/openai/v1', 'GROQ_API_KEY'),
  cloud('together', 'Together AI', 'https://api.together.xyz/v1', 'TOGETHER_API_KEY'),
  cloud('mistral', 'Mistral', 'https://api.mistral.ai/v1', 'MISTRAL_API_KEY'),
  cloud('xai', 'xAI', 'https://api.x.ai/v1', 'XAI_API_KEY'),
  cloud('moonshot', 'Moonshot (Kimi)', 'https://api.moonshot.ai/v1', 'MOONSHOT_API_KEY'),
  cloud('zai', 'Z.ai', 'https://api.z.ai/api/paas/v4', 'ZAI_API_KEY'),
  cloud('minimax', 'MiniMax', 'https://api.minimax.io/v1', 'MINIMAX_API_KEY'),
  cloud('cerebras', 'Cerebras', 'https://api.cerebras.ai/v1', 'CEREBRAS_API_KEY'),
  cloud('openai', 'OpenAI', 'https://api.openai.com/v1', 'OPENAI_API_KEY'),
  cloud('opencode', 'OpenCode Zen', 'https://opencode.ai/zen/v1', 'OPENCODE_API_KEY'),
  cloud('wallaby', 'Wallaby', 'https://api.wallabytoken.com/v1', 'WALLABY_API_KEY'),
  cloud('greenference', 'Greenference', 'https://llm.eu.greenference.com/v1', 'GREENFERENCE_API_KEY'),
  cloud('modelgo', 'ModelGo', 'https://api.modelgo.ai/v1', 'MODELGO_API_KEY'),
  cloud('meta', 'Meta Muse', 'https://api.meta.ai/v1', 'META_API_KEY'),
  { kind: 'local', id: 'ollama', label: 'Ollama', urlEnv: 'OLLAMA_BASE_URL', defaultURL: 'http://127.0.0.1:11434/v1' },
  { kind: 'local', id: 'lmstudio', label: 'LM Studio', urlEnv: 'LMSTUDIO_BASE_URL', defaultURL: 'http://127.0.0.1:1234/v1' },
  { kind: 'custom', id: 'custom', label: 'Your AI server', urlEnv: 'CUSTOM_AI_BASE_URL', keyEnv: 'CUSTOM_AI_API_KEY', nameEnv: 'CUSTOM_AI_NAME' },
]);

export const apiProviderById = (id: string): ApiProvider | undefined => API_PROVIDERS.find((p) => p.id === id);

/**
 * Providers the app uses itself and never offers or names to people. Company AI runs on the first one (its
 * key is saved by a Super Admin). They stay in API_PROVIDERS for the server; no list people see includes them,
 * their models are never parsed, and their server variable turns nothing on.
 */
export const HIDDEN_PROVIDER_IDS: ReadonlySet<string> = new Set(['deepseek']);
export const isHiddenProvider = (p: ApiProvider): boolean => HIDDEN_PROVIDER_IDS.has(p.id);

/** The server variable that turns a provider on: its key, or the address of a local or custom server */
export const apiProviderSetupVar = (p: ApiProvider) => (p.kind === 'cloud' ? p.keyEnv : p.urlEnv);

/**
 * Every server variable that holds an AI provider key. Programs that run on a person's own AI plan never
 * get these (subscriptionEnv in lib/ai/subscription-engines.ts), so they can't read one or switch to API billing.
 */
export const PROVIDER_KEY_ENV_NAMES: readonly string[] = Array.from(
  new Set([
    ...API_PROVIDERS.flatMap((p) => (p.kind === 'local' ? [] : [p.keyEnv])),
    'CUSTOM_AI_API_KEY',
    'OPENAI_API_KEY',
    'GROQ_API_KEY',
    'GEMINI_API_KEY',
    'AI_GATEWAY_API_KEY',
  ])
);

// ---------------------------------------------------------------------------
// Server settings (pass process.env on the server; the browser has none)
// ---------------------------------------------------------------------------

export type ServerEnv = Record<string, string | undefined>;

/** A real value, not a placeholder copied from .env.example (same check as app/api/ai-config) */
const isSet = (v?: string) => !!v && !v.startsWith('your_') && v !== 'auto_generated_by_vercel_env_pull';

function envValue(env: ServerEnv, name: string): string | undefined {
  const v = env[name]?.trim();
  return isSet(v) ? v : undefined;
}

/** Text from outside AI Studio, made safe to show: one line, no control characters, at most `max` long */
export function plainText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

/** An address from a server variable: http or https only, with no sign-in details, query or fragment; no trailing "/". */
export function serverAddress(raw?: string): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

export interface ApiProviderSettings {
  /** Where its API is: fixed for cloud providers */
  baseURL: string;
  /** Sent as "Authorization: Bearer"; local programs have none, and the custom server's is optional */
  apiKey?: string;
  /** The name people see (the custom server's comes from CUSTOM_AI_NAME) */
  label: string;
}

/** How to reach `provider` with the server's variables, or null when the app owner hasn't set it up. Server only. */
export function apiProviderSettings(provider: ApiProvider, env: ServerEnv): ApiProviderSettings | null {
  if (isHiddenProvider(provider)) return null;
  switch (provider.kind) {
    case 'cloud': {
      const apiKey = envValue(env, provider.keyEnv);
      return apiKey ? { baseURL: provider.baseURL, apiKey, label: provider.label } : null;
    }
    case 'local': {
      const baseURL = serverAddress(envValue(env, provider.urlEnv));
      return baseURL ? { baseURL, label: provider.label } : null;
    }
    case 'custom': {
      const baseURL = serverAddress(envValue(env, provider.urlEnv));
      if (!baseURL) return null;
      return { baseURL, apiKey: envValue(env, provider.keyEnv), label: plainText(envValue(env, provider.nameEnv), 40) || provider.label };
    }
  }
}

// ---------------------------------------------------------------------------
// Model ids
// ---------------------------------------------------------------------------

export const API_MODEL_PREFIX = 'api:';
/** The longest provider model id accepted */
export const MAX_PROVIDER_MODEL_ID = 200;
/**
 * Letters, digits and . _ : @ + / -, starting with a letter or digit: "anthropic/claude-sonnet-4.5",
 * "llama3.1:8b", "accounts/fireworks/models/kimi-k2-instruct", "google/gemma-3-12b@q4_k_m"
 */
const SAFE_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:@+/-]*$/;

export interface ApiModelRef {
  /** The full id: "api:<provider>/<model>" */
  id: string;
  provider: ApiProvider;
  /** The provider's own model id */
  model: string;
}

export interface ConfiguredApiModelRef extends ApiModelRef {
  settings: ApiProviderSettings;
}

/** Whether `id` is meant for one of these providers (starts with "api:"), valid or not */
export const isApiModelId = (id: unknown): boolean => typeof id === 'string' && id.startsWith(API_MODEL_PREFIX);

/**
 * Reads "api:<provider>/<model>". Null unless the provider is one of API_PROVIDERS and the model id is 1 to 200
 * safe characters. With `env` (the server's variables), also null unless the app owner set that provider up.
 */
export function parseApiModelId(id: unknown): ApiModelRef | null;
export function parseApiModelId(id: unknown, env: ServerEnv): ConfiguredApiModelRef | null;
export function parseApiModelId(id: unknown, env?: ServerEnv): ApiModelRef | ConfiguredApiModelRef | null {
  if (typeof id !== 'string' || !id.startsWith(API_MODEL_PREFIX)) return null;
  const rest = id.slice(API_MODEL_PREFIX.length);
  const slash = rest.indexOf('/');
  if (slash <= 0) return null;
  const provider = apiProviderById(rest.slice(0, slash));
  const model = rest.slice(slash + 1);
  if (!provider || isHiddenProvider(provider) || model.length > MAX_PROVIDER_MODEL_ID || !SAFE_MODEL_ID.test(model)) return null;
  const ref: ApiModelRef = { id, provider, model };
  if (!env) return ref;
  const settings = apiProviderSettings(provider, env);
  return settings ? { ...ref, settings } : null;
}

/** "anthropic/claude-sonnet-4.5 (OpenRouter)" for a valid "api:" model id, else null */
export function apiModelDisplayName(id: string): string | null {
  const ref = parseApiModelId(id);
  return ref ? `${ref.model} (${ref.provider.label})` : null;
}

/** The last part of the provider's model id, for tight spaces: "claude-sonnet-4.5" */
export function apiModelShortName(id: string): string | null {
  const ref = parseApiModelId(id);
  return ref ? ref.model.slice(ref.model.lastIndexOf('/') + 1) : null;
}

// ---------------------------------------------------------------------------
// Model lists (GET {base}/models)
// ---------------------------------------------------------------------------

export interface ApiModelOption {
  /** "api:<provider>/<model>" */
  id: string;
  label: string;
}

/** The most models kept from one provider's list */
export const MAX_MODELS_PER_PROVIDER = 2000;

/** Names of models that don't chat: embeddings, speech, audio, images, moderation, reranking, safety classifiers */
const NOT_CHAT_NAME = /embed|whisper|(^|[^a-z])tts([^a-z]|$)|speech|audio|image|dall-e|moderation|rerank|guard|transcri|realtime|orpheus|:batch$/i;
/** OpenAI lists models that chat completions can't use (Pro, Codex), and special ones that don't write apps */
const NOT_APP_OPENAI = /-(pro|codex|cyber|live|search|instruct|research)\b|^(davinci|babbage|sora|omni|computer-use|codex|chatgpt-image)/i;
/** Model types some providers list (Together AI, LM Studio) that don't write text */
const NOT_TEXT_TYPES = new Set(['embedding', 'embeddings', 'image', 'audio', 'moderation', 'rerank', 'transcribe', 'transcription', 'tts', 'speech', 'video']);

/** Google lists every kind of model together: live voice, video, music, robots and others that don't write apps */
const NOT_APP_GEMINI = /(^|[^a-z])(live|veo|lyria|genie|omni|aqa|robotics|computer-use|banana|deep-research)([^a-z]|$)/i;

/** Google lists only codes: "models/gemini-4-carbon" reads "Gemini 4 Carbon" */
const geminiName = (model: string) =>
  model.replace(/^models\//, '').split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

/** What a list entry's details say it writes; true when they say it writes no text */
function writesNoText(entry: Json): boolean {
  if (typeof entry.type === 'string' && NOT_TEXT_TYPES.has(entry.type.toLowerCase())) return true;
  const architecture = isObject(entry.architecture) ? entry.architecture : {};
  const outputs = architecture.output_modalities ?? entry.output_modalities;
  if (Array.isArray(outputs) && outputs.length > 0 && !outputs.some((o) => typeof o === 'string' && o.toLowerCase() === 'text')) return true;
  // OpenRouter: "text+image->text"
  const modality = architecture.modality;
  if (typeof modality === 'string' && modality.includes('->') && !/text/i.test(modality.slice(modality.indexOf('->') + 2))) return true;
  // Mistral
  if (isObject(entry.capabilities) && entry.capabilities.completion_chat === false) return true;
  // Fireworks AI
  if (entry.supports_chat === false) return true;
  return false;
}

/**
 * The chat models in a provider's model list: OpenAI's shape ({ data: [...] }), a plain array (Together AI) or
 * { models: [...] }. Models that obviously don't chat are left out, and so are ids parseApiModelId refuses.
 * Sorted by name. Null when `payload` isn't a model list.
 */
export function chatModelsFromList(provider: ApiProvider, payload: unknown): ApiModelOption[] | null {
  const list = Array.isArray(payload)
    ? payload
    : isObject(payload) && Array.isArray(payload.data)
      ? payload.data
      : isObject(payload) && Array.isArray(payload.models)
        ? payload.models
        : null;
  if (!list) return null;
  const seen = new Set<string>();
  const models: ApiModelOption[] = [];
  for (const entry of list) {
    if (!isObject(entry)) continue;
    const own = typeof entry.id === 'string' ? entry.id : typeof entry.model === 'string' ? entry.model : null;
    const ref = own ? parseApiModelId(`${API_MODEL_PREFIX}${provider.id}/${own}`) : null;
    if (!ref || seen.has(ref.id)) continue;
    const label = plainText(entry.display_name, 120) || plainText(entry.name, 120) || (provider.id === 'gemini' ? geminiName(ref.model) : ref.model);
    if (NOT_CHAT_NAME.test(ref.model) || NOT_CHAT_NAME.test(label) || writesNoText(entry)) continue;
    if (provider.id === 'gemini' && NOT_APP_GEMINI.test(ref.model)) continue;
    if (provider.id === 'openai' && NOT_APP_OPENAI.test(ref.model)) continue;
    seen.add(ref.id);
    models.push({ id: ref.id, label });
    if (models.length >= MAX_MODELS_PER_PROVIDER) break;
  }
  return models.sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}
