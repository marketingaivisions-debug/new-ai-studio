import { createAnthropic } from '@ai-sdk/anthropic';
import Anthropic from '@anthropic-ai/sdk';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { authForRequest, CLAUDE_CODE_REQUIRED, type AiAccess } from '@/lib/auth/server';
import { isClientRole } from '@/lib/auth/config';
import { getUserAnthropicKey } from './request-keys';

/**
 * The workspace AI key: one Anthropic API key the Owner connects in Admin → Settings. People an
 * admin chooses can build with it, each with an optional monthly build limit (the database counts
 * builds and enforces the limit: use_workspace_ai).
 *
 * The key is encrypted here, on the app server, before it is stored (AES-256-GCM, with a key derived
 * from AI_STUDIO_ENCRYPTION_KEY), so the database only ever holds ciphertext. Nobody can read the key
 * back: not the browser, not other admins. Every server that runs AI Studio against the same database
 * (this computer, Railway) needs the same AI_STUDIO_ENCRYPTION_KEY to use it.
 */
export const ENCRYPTION_ENV = 'AI_STUDIO_ENCRYPTION_KEY';
const MIN_SECRET_LENGTH = 32;

type AnthropicClient = ReturnType<typeof createAnthropic>;

const anthropicBaseURL = () => process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1';

function secret(): string {
  return process.env[ENCRYPTION_ENV]?.trim() || '';
}

function encryptionKey(): Buffer | null {
  const s = secret();
  if (s.length < MIN_SECRET_LENGTH) return null;
  return Buffer.from(hkdfSync('sha256', s, 'ai-studio', 'workspace-ai-key v1', 32));
}

/** 'ready', 'missing', or 'too_short' (set, but under 32 characters, so it isn't used). */
export function encryptionState(): 'ready' | 'missing' | 'too_short' {
  const s = secret();
  return !s ? 'missing' : s.length < MIN_SECRET_LENGTH ? 'too_short' : 'ready';
}

/** Encrypts an API key for storage: "v1:<iv>:<tag>:<data>", base64url parts. */
export function encryptKey(apiKey: string): string {
  const key = encryptionKey();
  if (!key) throw new Error(`${ENCRYPTION_ENV} is not set on this server.`);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join(':');
}

/** The API key, or null when there is none, it was encrypted with another secret, or it was changed. */
export function decryptKey(ciphertext: string | null | undefined): string | null {
  const key = encryptionKey();
  if (!key || !ciphertext) return null;
  const [version, iv, tag, data] = ciphertext.split(':');
  if (version !== 'v1' || !iv || !tag || !data) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** The last 4 characters, shown to admins so they can tell keys apart. */
export const keyHint = (apiKey: string) => apiKey.slice(-4);

/** The shape of an Anthropic API key, checked before it is sent anywhere. */
export const looksLikeApiKey = (k: string) => /^sk-ant-[A-Za-z0-9_-]{20,400}$/.test(k);

/** Asks Anthropic whether the key works by listing models, which costs no tokens. */
export async function checkApiKey(apiKey: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const client = new Anthropic({ apiKey, maxRetries: 0, timeout: 15_000 });
    await client.models.list({ limit: 1 });
    return { ok: true };
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      return { ok: false, error: 'Anthropic rejected this key. Check that you copied all of it, and that it has not been deleted.' };
    }
    if (error instanceof Anthropic.PermissionDeniedError) {
      return { ok: false, error: "This key isn't allowed to use the Anthropic API." };
    }
    if (error instanceof Anthropic.APIError) {
      return { ok: false, error: `Anthropic answered with an error${error.status ? ` (${error.status})` : ''}. Try again in a moment.` };
    }
    return { ok: false, error: "Couldn't reach Anthropic to check the key. Try again in a moment." };
  }
}

export const WORKSPACE_KEY_UNAVAILABLE =
  "Your workspace's AI key can't be used right now. Ask your admin to check it in Admin → Settings.";

export const workspaceLimitMessage = (limit: number | null | undefined) =>
  `You've used all ${limit ?? 'your'} builds your admin gave you with the workspace AI key this month. Ask your admin to raise your limit, or wait until it resets on the 1st.`;

/** A real value, not a placeholder copied from .env.example */
const isSet = (v?: string) => !!v && !v.startsWith('your_') && v !== 'auto_generated_by_vercel_env_pull';

/** The server has its own Anthropic key (ANTHROPIC_API_KEY or the AI Gateway). */
export const serverKeySet = () => isSet(process.env.ANTHROPIC_API_KEY) || isSet(process.env.AI_GATEWAY_API_KEY);

type UseResult = { ok: boolean; reason?: string; ciphertext?: string; used?: number; limit?: number | null };

export type AnthropicChoice =
  | { ok: true; client: AnthropicClient; source: 'own_key' | 'workspace' | 'server' }
  | { ok: false; status: number; error: string; reason: string };

/**
 * The Anthropic client for one AI request with an API-key model (anthropic/...), in this order:
 * 1. the person's own API key from this browser, except for customers who must build with their own
 *    AI plan (the workspace key is the only API key they may use);
 * 2. the workspace AI key, when it's connected and an admin lets them use it. `count`: this request is
 *    a new build (refused once their monthly limit is reached). A step inside a build that was already
 *    counted passes false;
 * 3. the server's own key (ANTHROPIC_API_KEY or the AI Gateway), as before.
 * Call it after checkAiAccess, with the access it returned.
 */
export async function anthropicForBuild(
  request: NextRequest,
  access: AiAccess | null,
  fallback: AnthropicClient,
  { count }: { count: boolean },
): Promise<AnthropicChoice> {
  const workspaceOnly = !!access && isClientRole(access.role) && access.require_claude_code;

  const ownKey = workspaceOnly ? undefined : getUserAnthropicKey(request);
  if (ownKey) return { ok: true, source: 'own_key', client: createAnthropic({ apiKey: ownKey, baseURL: anthropicBaseURL() }) };

  const ws = access?.workspace_ai;
  const sb = ws?.connected && ws.allowed ? authForRequest(request) : null;
  if (sb) {
    const { data, error } = await sb.rpc('use_workspace_ai', { p_count: count });
    const result = (error ? null : data) as UseResult | null;
    if (!result) {
      return { ok: false, status: 503, error: 'Could not check your workspace AI key. Try again in a moment.', reason: 'workspace_unknown' };
    }
    if (result.ok) {
      const apiKey = decryptKey(result.ciphertext);
      if (apiKey) return { ok: true, source: 'workspace', client: createAnthropic({ apiKey, baseURL: anthropicBaseURL() }) };
      console.error(`[workspace-ai] This server can't read the saved workspace AI key: check ${ENCRYPTION_ENV}.`);
      if (workspaceOnly || !serverKeySet()) return { ok: false, status: 503, error: WORKSPACE_KEY_UNAVAILABLE, reason: 'workspace_unreadable' };
    } else if (result.reason === 'limit_reached') {
      return { ok: false, status: 429, error: workspaceLimitMessage(result.limit), reason: 'workspace_limit' };
    }
    // Otherwise an admin turned their access off or removed the key a moment ago: as if they never had it
  }

  if (workspaceOnly) return { ok: false, status: 403, error: CLAUDE_CODE_REQUIRED, reason: 'claude_code_required' };
  return { ok: true, source: 'server', client: fallback };
}
