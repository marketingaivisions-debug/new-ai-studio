/**
 * Free AI on the server: builds with OpenRouter's free models (ids ending in ":free") on the company
 * OpenRouter key a Super Admin saved in Admin -> Settings. The database counts each person's builds per day
 * and refuses once their daily limit is reached (use_free_ai).
 *
 * Rotation: each build starts at the next free model in the list and names two more as fallbacks, using
 * OpenRouter's own fallback routing ("models"): if one is busy or down, OpenRouter moves to the next. One key
 * only; nothing here spreads requests over several accounts to get past OpenRouter's limits.
 */
import { brand } from '@/config/brand';
import type { NextRequest } from 'next/server';
import { aiAuthForRequest, type AiAccess } from '@/lib/auth/server';
import { openRouterFallbackModel, type ApiChatModel } from './api-provider-server';
import { FREE_AI_OFF, FREE_MODEL_NAME, freeLimitMessage, type FreeAiStatus } from './free-ai';
import { decryptKey, ENCRYPTION_ENV } from './workspace-key';

const MODELS_URL = 'https://openrouter.ai/api/v1/models';
const KEY_URL = 'https://openrouter.ai/api/v1/key';
const LIST_FRESH_MS = 60 * 60_000;
const POOL = 6;
const PER_REQUEST = 3;

/** Used when OpenRouter's list can't be read; OpenRouter skips any that no longer exist */
const FALLBACK_MODELS = [
  'qwen/qwen3-coder:free',
  'deepseek/deepseek-chat-v3.1:free',
  'openai/gpt-oss-120b:free',
  'meta-llama/llama-3.3-70b-instruct:free',
];

/** Better at writing code first */
const PREFERRED = ['qwen3-coder', 'deepseek', 'gpt-oss', 'glm', 'kimi', 'qwen3', 'llama-3.3-70b', 'mistral', 'gemma'];

let cache: { at: number; models: string[] } | null = null;
let turn = 0;

const score = (id: string) => {
  const i = PREFERRED.findIndex((p) => id.toLowerCase().includes(p));
  return i === -1 ? PREFERRED.length : i;
};

/** OpenRouter's free text models, best for code first (public list, no key needed). Cached for an hour. */
export async function freeModels(): Promise<string[]> {
  if (cache && Date.now() - cache.at < LIST_FRESH_MS) return cache.models;
  try {
    const res = await fetch(MODELS_URL, { signal: AbortSignal.timeout(8_000), redirect: 'error' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { data?: any[] };
    const models = (json.data || [])
      .filter((m) => {
        const id = typeof m?.id === 'string' ? m.id : '';
        if (!/^[a-z0-9._-]+\/[A-Za-z0-9._:-]+:free$/.test(id)) return false;
        const out = m?.architecture?.output_modalities;
        if (Array.isArray(out) && !out.includes('text')) return false;
        const priced = Number(m?.pricing?.prompt || 0) > 0 || Number(m?.pricing?.completion || 0) > 0;
        return !priced && (Number(m?.context_length) || 0) >= 32_000;
      })
      .sort((a, b) => score(a.id) - score(b.id) || (Number(b.context_length) || 0) - (Number(a.context_length) || 0))
      .map((m) => m.id as string)
      .slice(0, POOL);
    cache = { at: Date.now(), models: models.length ? models : FALLBACK_MODELS };
  } catch (error) {
    console.warn('[free-ai] Could not read OpenRouter\'s model list; using the built-in list.', error instanceof Error ? error.message : '');
    cache = { at: Date.now() - LIST_FRESH_MS + 5 * 60_000, models: FALLBACK_MODELS };
  }
  return cache.models;
}

/** The models for one build: the next one in turn first, then two fallbacks */
async function nextModels(): Promise<string[]> {
  const list = await freeModels();
  const start = turn++ % list.length;
  return Array.from({ length: Math.min(PER_REQUEST, list.length) }, (_, i) => list[(start + i) % list.length]);
}

type UseResult = { ok: boolean; reason?: string; ciphertext?: string; used?: number; limit?: number | null };

/**
 * The AI model for one request with Free AI, or why it can't be used. `count`: this request is a new build
 * (counts toward today's limit). Call it after checkAiAccess.
 */
export async function freeChatModel(request: NextRequest, access: AiAccess | null, { count }: { count: boolean }): Promise<ApiChatModel> {
  const sb = access ? aiAuthForRequest(request) : null;
  if (!sb) return { ok: false, status: 401, error: `Sign in to ${brand.shortName} to use Free AI.`, reason: 'signed_out' };
  const { data, error } = await sb.rpc('use_free_ai', { p_count: count });
  const result = (error ? null : data) as UseResult | null;
  if (!result) return { ok: false, status: 503, error: 'Could not check your free builds. Try again in a moment.', reason: 'free_ai_unknown' };
  if (!result.ok) {
    if (result.reason === 'limit_reached') return { ok: false, status: 429, error: freeLimitMessage(result.limit), reason: 'free_ai_limit' };
    return { ok: false, status: 403, error: FREE_AI_OFF, reason: result.reason || 'free_ai_off' };
  }
  const apiKey = decryptKey(result.ciphertext);
  if (!apiKey) {
    console.error(`[free-ai] This server can't read the saved OpenRouter key: check ${ENCRYPTION_ENV}.`);
    return { ok: false, status: 503, error: "Free AI can't be used right now. Ask your admin to check it in Admin → AI setup.", reason: 'free_ai_unreadable' };
  }
  return openRouterFallbackModel(apiKey, await nextModels(), FREE_MODEL_NAME);
}

/** The signed-in person's Free AI: open to them or not, and today's count */
export async function myFreeAi(request: NextRequest): Promise<FreeAiStatus> {
  const sb = aiAuthForRequest(request);
  if (!sb) return { available: false, limit: null, used: 0 };
  const { data, error } = await sb.rpc('my_free_ai');
  if (error || !data) return { available: false, limit: null, used: 0 };
  const d = data as Partial<FreeAiStatus>;
  return { available: d.available === true, limit: typeof d.limit === 'number' ? d.limit : null, used: Number(d.used) || 0 };
}

/** The shape of an OpenRouter key, checked before it is sent anywhere */
export const looksLikeOpenRouterKey = (k: string) => /^sk-or-[A-Za-z0-9_-]{20,400}$/.test(k);

/**
 * Asks OpenRouter whether the key works (its key-info page, which costs nothing). `freeTier`: no credits
 * bought yet, so free models are limited to 50 requests a day for the whole key, not 1,000.
 */
export async function checkOpenRouterKey(apiKey: string): Promise<{ ok: true; freeTier: boolean | null } | { ok: false; error: string }> {
  try {
    const res = await fetch(KEY_URL, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15_000), redirect: 'error' });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: 'OpenRouter rejected this key. Check that you copied all of it, and that it has not been deleted.' };
    }
    if (!res.ok) return { ok: false, error: `OpenRouter answered with an error (${res.status}). Try again in a moment.` };
    const json = (await res.json().catch(() => null)) as { data?: { is_free_tier?: unknown } } | null;
    const free = json?.data?.is_free_tier;
    return { ok: true, freeTier: typeof free === 'boolean' ? free : null };
  } catch {
    return { ok: false, error: "Couldn't reach OpenRouter to check the key. Try again in a moment." };
  }
}
