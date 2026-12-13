'use client';

import { authClient } from './browser';

/**
 * Calls the lumen-admin Edge Function as the signed-in admin. It does what needs Supabase's admin
 * API (creating accounts, setting a temporary password, confirming an email); the database checks
 * the admin's role for every call and records it in the audit log.
 */
export async function adminCall<T = { ok: boolean }>(action: 'create_user' | 'set_password' | 'confirm_email', payload: Record<string, unknown>): Promise<T> {
  const sb = authClient();
  if (!sb) throw new Error('Sign-in is turned off.');
  const { data, error } = await sb.functions.invoke('lumen-admin', { body: { action, ...payload } });
  if (error) {
    let message = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      const body = await ctx.json().catch(() => null);
      if (body?.error) message = body.error;
    }
    throw new Error(message);
  }
  return data as T;
}

/**
 * A strong temporary password that meets the sign-up rules (upper, lower, number, symbol), without
 * look-alike characters such as O/0 and l/1, so it can be read out or typed from a message.
 */
export function generatePassword(length = 14) {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*?';
  const all = upper + lower + digits + symbols;
  const rand = (n: number) => {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return a[0] % n;
  };
  const pick = (s: string) => s[rand(s.length)];
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < length) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}
