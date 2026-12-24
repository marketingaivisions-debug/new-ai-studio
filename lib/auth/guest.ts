'use client';

import { authClient } from './browser';
import type { LumenRole, LumenStatus } from './config';
import type { ProjectSummary, SavedChatMessage } from '@/lib/projects/client';
import type { Trial } from '@/lib/trials';

/**
 * Guest visits: a Super Admin looks at a customer's account, to check a problem
 * (supabase/migrations/20261224100000_guest_visits.sql). The admin stays signed in as themselves; these calls
 * only read. The database checks every one of them and writes the start, each opened project and the end to the
 * audit log.
 */

export interface GuestVisit {
  id: string;
  customer_id: string;
  email: string;
  full_name: string | null;
  reason: string;
  started_at: string;
  expires_at: string;
  /** The database's clock when this was read */
  server_now: string;
}

export interface GuestSite {
  id: string;
  name: string;
  status: 'new' | 'building' | 'live' | 'error' | 'offline';
  address: string | null;
  hosting: 'workspace' | 'own';
  production_url: string | null;
  last_deployed_at: string | null;
  last_error: string | null;
  created_at: string;
  site_domains: { domain: string; verified: boolean; configured: boolean }[];
  /** Which services are connected. Never their keys. */
  connectors: string[];
}

export interface GuestAccount {
  profile: {
    id: string;
    email: string;
    full_name: string | null;
    role: LumenRole;
    status: LumenStatus;
    status_reason: string | null;
    email_verified: boolean;
    must_change_password: boolean;
    created_at: string;
    last_login_at: string | null;
    ai_paused: boolean;
    ai_paused_reason: string | null;
    ai: { state: string; plan: string | null; checked_at: string; last_build_at: string | null } | null;
  };
  trial: Trial | null;
  projects: ProjectSummary[];
  sites: GuestSite[];
  logins: { event: string; user_agent: string | null; created_at: string }[];
}

export interface GuestProject {
  id: string;
  name: string;
  prompt: string | null;
  files: Record<string, string>;
  chat: SavedChatMessage[];
  updated_at: string;
}

/** Sent when a visit starts or ends, so every open guest bar looks again */
export const GUEST_EVENT = 'ai-studio-guest-change';
const changed = () => window.dispatchEvent(new Event(GUEST_EVENT));

async function call<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const sb = authClient();
  if (!sb) throw new Error('Sign-in is off, so there are no accounts to open.');
  const { data, error } = await sb.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export async function startGuestVisit(userId: string, reason: string): Promise<{ error: string | null }> {
  try {
    await call('guest_start', { p_user: userId, p_reason: reason });
    changed();
    return { error: null };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** The visit this sign-in has open, or null */
export const currentGuestVisit = () => call<GuestVisit | null>('guest_current');

export const loadGuestProject = (visit: string, project: string) => call<GuestProject>('guest_project', { p_visit: visit, p_project: project });

/** The visited account, with links to its project pictures */
export async function loadGuestAccount(visit: string): Promise<GuestAccount> {
  const account = await call<GuestAccount>('guest_account', { p_visit: visit });
  const paths = account.projects.map((p) => p.thumbnail_path).filter(Boolean) as string[];
  if (paths.length) {
    // The links last as long as a visit can, not longer
    const { data } = await authClient()!.storage.from('project-thumbs').createSignedUrls(paths, 3600);
    const byPath = new Map((data ?? []).map((s) => [s.path, s.signedUrl]));
    for (const p of account.projects) p.thumbnailUrl = p.thumbnail_path ? byPath.get(p.thumbnail_path) ?? null : null;
  }
  return account;
}

/** Ends the visit and removes the previews made in it */
export async function endGuestVisit(visit: string) {
  const res = await fetch('/api/guest/end', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ visit }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'The visit could not be ended. Try again.');
  changed();
}

/** Prepares a preview of one of the customer's projects, apart from the admin's own work */
export async function guestPreview(visit: string, projectId: string): Promise<string> {
  const res = await fetch('/api/guest/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visit, projectId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'The preview could not be prepared. Try again.');
  return data.url as string;
}
