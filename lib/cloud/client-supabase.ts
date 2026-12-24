'use client';

import { useEffect, useState } from 'react';
import { currentVisit } from '@/lib/auth/visit';

// The user's Supabase connection, kept only in this browser (like the Anthropic key).
const OWN_KEY = 'lumen.supabase';
// Inside a customer's account (lib/auth/visit.ts) the admin's own connection must not end up in the customer's app:
// a connection made there is kept apart, for that visit only
const storageKey = () => {
  const visit = currentVisit();
  return visit ? `${OWN_KEY}.visit.${visit.id}` : OWN_KEY;
};
const CHANGE_EVENT = 'lumen:supabase-changed';

export const SUPABASE_HEADERS = {
  url: 'x-supabase-url',
  anonKey: 'x-supabase-anon-key',
  accessToken: 'x-supabase-access-token',
} as const;

export interface SupabaseConnection {
  url: string;
  anonKey: string;
  accessToken?: string;
}

export function getSupabaseConnection(): SupabaseConnection | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(storageKey());
    if (!raw) return null;
    const c = JSON.parse(raw);
    return c?.url && c?.anonKey ? c : null;
  } catch {
    return null;
  }
}

export function setSupabaseConnection(conn: SupabaseConnection | null) {
  if (conn) window.localStorage.setItem(storageKey(), JSON.stringify(conn));
  else window.localStorage.removeItem(storageKey());
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function supabaseHeaders(conn: SupabaseConnection | null): Record<string, string> {
  if (!conn) return {};
  const h: Record<string, string> = { [SUPABASE_HEADERS.url]: conn.url, [SUPABASE_HEADERS.anonKey]: conn.anonKey };
  if (conn.accessToken) h[SUPABASE_HEADERS.accessToken] = conn.accessToken;
  return h;
}

export function useSupabaseConnection() {
  const [conn, setConn] = useState<SupabaseConnection | null>(null);
  useEffect(() => {
    const update = () => setConn(getSupabaseConnection());
    update();
    window.addEventListener(CHANGE_EVENT, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(CHANGE_EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return conn;
}

/** Pulls Claude's <migration name="..."> SQL blocks out of a generated response. */
export function extractMigrations(text: string): { name: string; sql: string }[] {
  const out: { name: string; sql: string }[] = [];
  const re = /<migration(?:\s+name="([^"]*)")?\s*>([\s\S]*?)<\/migration>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const sql = m[2].replace(/^\s*```(?:sql)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
    if (sql) out.push({ name: m[1] || `migration_${out.length + 1}`, sql });
  }
  return out;
}

export function projectRef(url: string) {
  return url.match(/^https:\/\/([a-z0-9]{20})\.supabase\.co/)?.[1] || '';
}
