'use client';

import { useEffect } from 'react';
import { getStoredAnthropicKey, providerKeysHeader, USER_ANTHROPIC_KEY_HEADER, USER_PROVIDER_KEYS_HEADER } from '@/lib/ai/client-keys';
import { getSupabaseConnection, supabaseHeaders } from '@/lib/cloud/client-supabase';

/**
 * Attaches the user's own credentials (Anthropic key, other providers' keys, Supabase connection) to every
 * request this app makes to its own /api/* routes. Requests to any other origin are
 * untouched, so these only ever go to this app's server.
 */
export default function ApiKeyBridge() {
  useEffect(() => {
    const w = window as typeof window & { __lumenFetchPatched?: boolean };
    if (w.__lumenFetchPatched) return;
    w.__lumenFetchPatched = true;

    const originalFetch = window.fetch.bind(window);

    // Only these routes use the Supabase connection; nothing else receives it.
    const SUPABASE_ROUTES = ['/api/cloud/', '/api/generate-ai-code-stream'];

    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const key = getStoredAnthropicKey();
      const providerKeys = providerKeysHeader();
      const conn = getSupabaseConnection();
      if (!key && !providerKeys && !conn) return originalFetch(input, init);

      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      let url: URL;
      try {
        url = new URL(rawUrl, window.location.origin);
      } catch {
        return originalFetch(input, init);
      }
      if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) {
        return originalFetch(input, init);
      }

      const extra: Record<string, string> = {};
      if (key) extra[USER_ANTHROPIC_KEY_HEADER] = key;
      if (providerKeys) extra[USER_PROVIDER_KEYS_HEADER] = providerKeys;
      if (conn && SUPABASE_ROUTES.some((p) => url.pathname.startsWith(p))) Object.assign(extra, supabaseHeaders(conn));

      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      for (const [name, value] of Object.entries(extra)) {
        if (!headers.has(name)) headers.set(name, value);
      }
      return originalFetch(input, { ...init, headers });
    };
  }, []);

  return null;
}
