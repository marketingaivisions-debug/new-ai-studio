'use client';

import { useEffect, useState } from 'react';
import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import {
  ALIVE_COOKIE,
  LUMEN_AUTH_KEY,
  LUMEN_AUTH_URL,
  OWN_APP_PERMISSIONS,
  REMEMBER_COOKIE,
  authEnabled,
  type LumenRole,
  type LumenStatus,
} from './config';
import { suggestEmailFix } from './emailTypos';

let client: SupabaseClient | null = null;

/** The browser's Supabase Auth client for Lumen's own accounts (null when sign-in is off). */
export function authClient(): SupabaseClient | null {
  if (!authEnabled) return null;
  if (!client) client = createBrowserClient(LUMEN_AUTH_URL, LUMEN_AUTH_KEY);
  return client;
}

export interface LumenProfile {
  id: string;
  email: string;
  full_name: string | null;
  role: LumenRole;
  status: LumenStatus;
  created_at: string;
  last_login_at: string | null;
}

/** The signed-in Lumen user, kept up to date. `undefined` while loading. */
export function useLumenUser() {
  const [user, setUser] = useState<User | null | undefined>(authEnabled ? undefined : null);
  useEffect(() => {
    const sb = authClient();
    if (!sb) return;
    sb.auth.getUser().then(({ data }) => setUser(data.user ?? null));
    const { data: sub } = sb.auth.onAuthStateChange((_event, session) => setUser(session?.user ?? null));
    return () => sub.subscription.unsubscribe();
  }, []);
  return user;
}

/** The signed-in person's Lumen profile (role, status, name). */
export function useLumenProfile() {
  const user = useLumenUser();
  const [profile, setProfile] = useState<LumenProfile | null | undefined>(undefined);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (user === undefined) return;
    if (!user) {
      setProfile(null);
      return;
    }
    let cancelled = false;
    authClient()!
      .from('profiles')
      .select('id, email, full_name, role, status, created_at, last_login_at')
      .eq('id', user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setProfile((data as LumenProfile) ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [user, version]);
  return { user, profile, reload: () => setVersion((v) => v + 1) };
}

let permissionsRequest: { user: string; answer: Promise<string[] | null> } | null = null;

/**
 * What the signed-in person may do: their role's permissions, with the Owner's changes for them. Undefined
 * while loading, null when it couldn't be asked. Only for what to show: the database and the server check
 * every action themselves.
 */
export function useMyPermissions() {
  const user = useLumenUser();
  const [list, setList] = useState<string[] | null | undefined>(undefined);
  const id = user?.id;
  useEffect(() => {
    if (user === undefined) return;
    if (!id) {
      setList(null);
      return;
    }
    if (permissionsRequest?.user !== id) {
      const answer = Promise.resolve(authClient()!.rpc('my_permissions')).then(
        ({ data, error }) => (error || !Array.isArray(data) ? null : (data as string[])),
        () => null,
      );
      const mine = { user: id, answer };
      permissionsRequest = mine;
      // A failed question isn't remembered: the next view asks again
      answer.then((a) => a === null && permissionsRequest === mine && (permissionsRequest = null));
    }
    let alive = true;
    permissionsRequest.answer.then((a) => alive && setList(a));
    return () => {
      alive = false;
    };
  }, [user, id]);
  return list;
}

/** Whether any part of the admin panel is open to someone with these permissions. */
export const opensAdmin = (permissions: string[] | null | undefined) => !!permissions?.some((p) => !OWN_APP_PERMISSIONS.includes(p));

export type ClaimResult =
  | { status: 'ok'; role: LumenRole; must_change_password?: boolean }
  | { status: 'pending' | 'rejected' | 'suspended'; reason?: string | null }
  | { status: 'conflict'; device: string | null; ip: string | null; signed_in_at: string; last_active: string }
  | { status: 'signed_out' | 'missing' };

/** Right after signing in: checks approval and the one-device rule. `force` signs the other device out. */
export async function claimSession(force = false): Promise<ClaimResult> {
  const sb = authClient();
  if (!sb) return { status: 'signed_out' };
  const { data, error } = await sb.rpc('claim_session', { p_force: force });
  if (error) throw new Error(error.message);
  return data as ClaimResult;
}

export function setRememberMe(remember: boolean) {
  const year = 60 * 60 * 24 * 400;
  document.cookie = `${REMEMBER_COOKIE}=${remember ? '1' : '0'}; path=/; max-age=${year}; samesite=lax`;
  document.cookie = `${ALIVE_COOKIE}=1; path=/; samesite=lax`; // no max-age: gone when the browser closes
}

/** Signs out of this device (and records it). `everywhere` also ends every other session of the account. */
export async function signOut(opts: { everywhere?: boolean; redirect?: string | false } = {}) {
  const sb = authClient();
  if (!sb) return;
  try {
    await sb.rpc('end_session');
  } catch {}
  await sb.auth.signOut({ scope: opts.everywhere ? 'global' : 'local' }).catch(() => {});
  if (opts.redirect !== false) window.location.href = opts.redirect || '/login?reason=signed_out';
}

/** "Chrome on Windows" from a browser's user-agent text. */
export function describeDevice(ua: string | null | undefined) {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Electron\//.test(ua)
          ? 'Desktop app'
          : /Chrome\//.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : 'Browser';
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'Mac'
            : /Linux/.test(ua)
              ? 'Linux'
              : '';
  return os ? `${browser} on ${os}` : browser;
}

export function timeAgo(iso: string | null | undefined) {
  if (!iso) return '—';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString();
}

/** Whether Google sign-in is switched on in the Supabase project. */
export function useGoogleEnabled() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (!authEnabled) return;
    fetch(`${LUMEN_AUTH_URL}/auth/v1/settings`, { headers: { apikey: LUMEN_AUTH_KEY } })
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => setEnabled(!!s?.external?.google))
      .catch(() => {});
  }, []);
  return enabled;
}

/**
 * "Did you mean name@gmail.com?" for the address in an email box (see ./emailTypos).
 * Waits until the person pauses typing, so it doesn't flash while "gmail.co" is on its way to "gmail.com".
 */
export function useEmailSuggestion(email: string) {
  const [settled, setSettled] = useState(email);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(email), 600);
    return () => window.clearTimeout(timer);
  }, [email]);
  return settled === email ? suggestEmailFix(email) : null;
}

export function friendlyAuthError(message: string) {
  const m = message.toLowerCase();
  // The same answer whether the address or the password is the wrong one, so it must point at both
  if (m.includes('invalid login credentials')) return 'Wrong email or password. Check the email address for typing mistakes too.';
  if (m.includes('email not confirmed')) return 'Verify your email first: open the link we sent you.';
  if (m.includes('already registered') || m.includes('already been registered')) return 'There is already an account with this email. Sign in instead.';
  // Email delivery problems (Supabase's own test mail server only reaches the project's team, a few emails an hour)
  if (m.includes('email rate limit')) return 'Too many emails were sent in the last hour. Try again later.';
  if (m.includes('not authorized') && m.includes('email')) return "We can't send email to this address yet. Contact the administrator.";
  if (m.includes('error sending')) return "We couldn't send the email. Try again in a few minutes, or contact the administrator.";
  if (m.includes('rate limit') || m.includes('too many') || m.includes('security purposes')) return 'Too many attempts. Wait a minute and try again.';
  if (m.includes('password should') || m.includes('weak password')) return 'Choose a stronger password.';
  if (m.includes('same password') || m.includes('different from the old')) return 'Choose a password different from your current one.';
  if (m.includes('failed to fetch') || m.includes('network')) return "Can't reach the sign-in service. Check your internet connection.";
  return message;
}

export const PASSWORD_RULES: { label: string; test: (p: string) => boolean }[] = [
  { label: 'At least 8 characters', test: (p) => p.length >= 8 },
  { label: 'An uppercase letter', test: (p) => /[A-Z]/.test(p) },
  { label: 'A lowercase letter', test: (p) => /[a-z]/.test(p) },
  { label: 'A number', test: (p) => /\d/.test(p) },
  { label: 'A symbol (like ! @ # ?)', test: (p) => /[^A-Za-z0-9]/.test(p) },
];
export const passwordIsStrong = (p: string) => PASSWORD_RULES.every((r) => r.test(p));
