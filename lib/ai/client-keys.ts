'use client';

// Browser-side storage for the user's own Anthropic API key (bring your own key).
// Stored only in this browser's localStorage; sent to this app's own /api routes.
const STORAGE_KEY = 'lumen.anthropicApiKey';
export const USER_ANTHROPIC_KEY_HEADER = 'x-user-anthropic-key';
const CHANGE_EVENT = 'lumen:api-key-changed';

export function getStoredAnthropicKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredAnthropicKey(key: string) {
  const trimmed = key.trim();
  if (trimmed) window.localStorage.setItem(STORAGE_KEY, trimmed);
  else window.localStorage.removeItem(STORAGE_KEY);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function onAnthropicKeyChange(cb: () => void) {
  window.addEventListener(CHANGE_EVENT, cb);
  window.addEventListener('storage', cb);
  return () => {
    window.removeEventListener(CHANGE_EVENT, cb);
    window.removeEventListener('storage', cb);
  };
}

export function maskKey(key: string) {
  if (key.length <= 12) return '••••••••';
  return `${key.slice(0, 10)}…${key.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// The person's own keys for the other AI providers (lib/ai/api-providers.ts), by provider id.
// Like the Anthropic key: kept only in this browser, sent only to this app's own /api routes, and used
// only for this person's own builds. With one saved, that provider's models are theirs to use even when
// the server offers Claude only.
// ---------------------------------------------------------------------------

const PROVIDER_STORAGE_KEY = 'lumen.providerApiKeys';
export const USER_PROVIDER_KEYS_HEADER = 'x-user-provider-keys';
/** One key: printable characters, no spaces, at most 400 long (the same limit the server applies) */
export const PROVIDER_KEY_SHAPE = /^[\x21-\x7e]{8,400}$/;

export function getStoredProviderKeys(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(PROVIDER_STORAGE_KEY) || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const keys: Record<string, string> = {};
    for (const [id, key] of Object.entries(parsed)) {
      if (/^[a-z0-9-]{1,40}$/.test(id) && typeof key === 'string' && PROVIDER_KEY_SHAPE.test(key)) keys[id] = key;
    }
    return keys;
  } catch {
    return {};
  }
}

/** Saves (or, with an empty key, removes) this person's key for one provider */
export function setStoredProviderKey(providerId: string, key: string) {
  const keys = getStoredProviderKeys();
  const trimmed = key.trim();
  if (trimmed) keys[providerId] = trimmed;
  else delete keys[providerId];
  try {
    if (Object.keys(keys).length) window.localStorage.setItem(PROVIDER_STORAGE_KEY, JSON.stringify(keys));
    else window.localStorage.removeItem(PROVIDER_STORAGE_KEY);
  } catch {
    /* storage full or blocked: nothing saved */
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** The header value for this browser's provider keys, or '' when there are none */
export function providerKeysHeader(): string {
  const keys = getStoredProviderKeys();
  return Object.keys(keys).length ? JSON.stringify(keys) : '';
}
