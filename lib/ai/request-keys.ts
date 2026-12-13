import { randomBytes, timingSafeEqual } from 'node:crypto';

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
  // Lumen sign-in: pass the person's session along so the internal call is signed in too
  const cookie = request.headers.get('cookie');
  if (cookie) headers.cookie = cookie;
  headers[INTERNAL_CALL_HEADER] = internalCallToken();
  return headers;
}
