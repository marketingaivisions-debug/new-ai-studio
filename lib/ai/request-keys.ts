import { randomBytes, timingSafeEqual } from 'node:crypto';
import { API_PROVIDERS, isHiddenProvider } from './api-providers';

/**
 * Bring-your-own-key support.
 *
 * The browser stores a user's own Anthropic API key (Settings → AI) and sends it
 * on every /api/* call in this header. When present, Claude requests are billed
 * to that key instead of the server's ANTHROPIC_API_KEY. The key is never logged
 * or persisted on the server. Which key a request uses: lib/ai/workspace-key.ts.
 */
export const USER_ANTHROPIC_KEY_HEADER = 'x-user-anthropic-key';

export function getUserAnthropicKey(request: Request): string | undefined {
  const raw = request.headers.get(USER_ANTHROPIC_KEY_HEADER)?.trim();
  if (!raw || raw.length > 400 || /\s/.test(raw)) return undefined;
  return raw;
}

/**
 * The person's own keys for the other AI providers (lib/ai/api-providers.ts), sent by their browser as a JSON
 * object of provider id to key. Only hosted providers count (a person can't point the server at an address),
 * and only keys of a sane shape. Never logged or kept on the server.
 */
export const USER_PROVIDER_KEYS_HEADER = 'x-user-provider-keys';
const PROVIDER_KEY_SHAPE = /^[\x21-\x7e]{8,400}$/;
const OWN_KEY_PROVIDERS = new Set(API_PROVIDERS.filter((p) => p.kind === 'cloud' && !isHiddenProvider(p)).map((p) => p.id));

export function getUserProviderKeys(request: Request): Record<string, string> {
  const raw = request.headers.get(USER_PROVIDER_KEYS_HEADER);
  if (!raw || raw.length > 16_000) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const keys: Record<string, string> = {};
  for (const [id, key] of Object.entries(parsed as Record<string, unknown>)) {
    if (OWN_KEY_PROVIDERS.has(id) && typeof key === 'string' && PROVIDER_KEY_SHAPE.test(key)) keys[id] = key;
  }
  return keys;
}

/**
 * Marks a call one API route makes to another while handling the same build (the edit plan inside a
 * build), so that step isn't counted as a second build with the workspace AI key. The value is random
 * for each server process and only ever sent by this server to itself, so a browser can't present it.
 */
const INTERNAL_CALL_HEADER = 'x-ai-studio-internal';

function internalCallToken(): string {
  // Shared by every route bundle in this process
  const g = globalThis as typeof globalThis & { __aiStudioInternalCall?: string };
  if (!g.__aiStudioInternalCall) g.__aiStudioInternalCall = randomBytes(32).toString('hex');
  return g.__aiStudioInternalCall;
}

/** True when this request came from this server, as part of a request it was already handling. */
export function isInternalCall(request: Request): boolean {
  const sent = request.headers.get(INTERNAL_CALL_HEADER);
  if (!sent) return false;
  const a = Buffer.from(sent);
  const b = Buffer.from(internalCallToken());
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Headers to forward when one API route calls another on the user's behalf. */
export function forwardUserKeyHeaders(request: Request): Record<string, string> {
  const headers: Record<string, string> = {};
  const userKey = getUserAnthropicKey(request);
  if (userKey) headers[USER_ANTHROPIC_KEY_HEADER] = userKey;
  const providerKeys = getUserProviderKeys(request);
  if (Object.keys(providerKeys).length) headers[USER_PROVIDER_KEYS_HEADER] = JSON.stringify(providerKeys);
  // Lumen sign-in: pass the person's session along so the internal call is signed in too
  const cookie = request.headers.get('cookie');
  if (cookie) headers.cookie = cookie;
  headers[INTERNAL_CALL_HEADER] = internalCallToken();
  return headers;
}
