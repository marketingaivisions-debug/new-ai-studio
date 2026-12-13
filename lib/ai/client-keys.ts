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
