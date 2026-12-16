'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { authClient } from '@/lib/auth/browser';
import type { SiteSeo } from './seo';

export interface DnsRecord {
  type: string;
  name: string;
  value: string;
  purpose: string;
}

export interface SiteDomain {
  id: string;
  site_id: string;
  domain: string;
  verified: boolean;
  configured: boolean;
  records: DnsRecord[];
  checked_at: string | null;
  created_at: string;
}

export interface SiteConnector {
  id: string;
  site_id: string;
  connector: string;
  public_values: Record<string, string>;
  secret_hints: Record<string, string>;
  updated_at: string;
}

export interface Site {
  id: string;
  owner_id: string;
  name: string;
  slug: string;
  /** The site's own host name (my-app.vercel.app, or a name on the workspace's domain), chosen by its owner */
  address?: string | null;
  /** Whose hosting account the site is in: the workspace's, or its owner's own Vercel account */
  hosting?: 'workspace' | 'own';
  /** Where the site is live now. Empty before the first publish and while it is offline. */
  production_url: string | null;
  status: 'new' | 'building' | 'live' | 'error' | 'offline';
  last_deployment_id: string | null;
  last_deployed_at: string | null;
  last_error: string | null;
  seo: SiteSeo;
  created_at: string;
  updated_at: string;
  site_domains?: SiteDomain[];
  site_connectors?: SiteConnector[];
}

export class CloudError extends Error {
  constructor(message: string, public code?: string, public status?: number) {
    super(message);
  }
}

/** Calls the lumen-cloud function as the signed-in person. */
export async function cloudCall<T = any>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const sb = authClient();
  if (!sb) throw new CloudError('Sign-in is off, so Studio Cloud is unavailable.');
  const { data, error } = await sb.functions.invoke('lumen-cloud', { body: { action, ...payload } });
  if (error) {
    let message = error.message;
    let code: string | undefined;
    let status: number | undefined;
    const ctx = (error as any).context;
    if (ctx && typeof ctx.json === 'function') {
      status = ctx.status;
      const body = await ctx.json().catch(() => null);
      if (body?.error) message = body.error;
      code = body?.code;
    }
    throw new CloudError(message, code, status);
  }
  if (!QUIET.has(action)) notifySiteChanged();
  return data as T;
}

/** Calls that change no site, so nothing has to reload after them */
const QUIET = new Set(['status', 'deployment_status', 'check_address', 'host_connect', 'host_disconnect', 'host_admin_status', 'host_set_base', 'host_check_base']);

/** Tells every open view of a site to reload it. */
export function notifySiteChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('lumen-site-change'));
}

/** What the person chose for a site, as publishing and the check for changes both need it */
export function siteChoices(site: Pick<Site, 'seo' | 'address' | 'production_url' | 'site_domains' | 'site_connectors' | 'slug'>, backendId?: string | null) {
  return {
    seo: site.seo || {},
    siteUrl: publishUrl(site),
    gaId: site.site_connectors?.find((c) => c.connector === 'google_analytics')?.public_values?.VITE_GA_MEASUREMENT_ID,
    backendId,
    connectors: (site.site_connectors ?? []).map((c) => `${c.connector}:${Date.parse(c.updated_at) || 0}`),
  };
}

/** Publishes the app in the current sandbox (files are gathered by this computer's Lumen). */
export async function publishSandbox(opts: { /** The preview the app is in */ sandboxId?: string; siteId?: string; name: string; address?: string } & Partial<ReturnType<typeof siteChoices>>) {
  const res = await fetch('/api/cloud/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new CloudError(data?.error || `Publishing failed (${res.status})`, data?.code, res.status);
  return data as { siteId: string; deploymentId: string; slug: string; address?: string | null; fileCount: number; /** Names what went online, see publish-files.ts */ stamp?: string };
}

/** The URL people should use: the first working custom domain, else the site's own address. Empty while it isn't live. */
export function primaryUrl(site: Pick<Site, 'production_url' | 'site_domains'> & { status?: Site['status'] }) {
  if (site.status === 'offline') return '';
  const d = site.site_domains?.find((x) => x.verified && x.configured);
  return d ? `https://${d.domain}` : site.production_url || '';
}

export const hostOf = (url: string | null | undefined) => (url ? url.replace(/^https?:\/\//, '').replace(/\/$/, '') : '');

/** The site's own address (a host name), known from the moment the site is made */
export const addressOf = (site: Pick<Site, 'address' | 'production_url'>) => site.address || hostOf(site.production_url);

/** The URL a site's pages name as their own when it is published now */
export function publishUrl(site: Pick<Site, 'address' | 'production_url' | 'site_domains' | 'slug'>) {
  const d = site.site_domains?.find((x) => x.verified && x.configured);
  if (d) return `https://${d.domain}`;
  return site.address ? `https://${site.address}` : site.production_url || `https://${site.slug}.vercel.app`;
}

/** The name part of an address: "my-app" of my-app.vercel.app */
export const labelOf = (address: string | null | undefined) => (address ? address.split('.')[0] : '');

/** What follows the name: "vercel.app" of my-app.vercel.app */
export const suffixOfAddress = (address: string | null | undefined) => (address ? address.split('.').slice(1).join('.') : '');

/** A site that has been online at some time. Until then its address can still be chosen freely. */
export const everPublished = (site: Pick<Site, 'status' | 'production_url' | 'last_deployed_at'>) =>
  !!site.production_url || !!site.last_deployed_at || site.status === 'live' || site.status === 'offline';

/** Names the server keeps back: the same list as in the lumen-cloud function, which has the last word */
const KEPT_NAMES = new Set(
  'www api app apps admin mail email smtp imap pop ftp ns ns1 ns2 mx cdn static assets files img images media status support help docs blog shop store dashboard studio login auth account accounts billing pay dev test staging preview demo vercel localhost'.split(' '),
);

/** A name for an address made from any text, the way the server makes one from a site's name */
export function slugLabel(text: string) {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

/** Why a typed name can't be an address, or '' when it can. The server checks again, and whether it is free. */
export function labelProblem(label: string) {
  if (!/^[a-z0-9-]*$/.test(label)) return 'Use small letters, numbers and hyphens only.';
  if (label.length < 3) return 'Use at least 3 characters.';
  if (label.length > 48) return 'Use 48 characters at most.';
  if (/^-|-$/.test(label)) return 'Start and end with a letter or number.';
  if (label.includes('--')) return 'Use one hyphen at a time.';
  if (KEPT_NAMES.has(label)) return 'That name is kept back. Try another one.';
  return '';
}

// Which published site belongs to which sandbox (projects are tied to a sandbox in the builder)
const KEY = 'lumen.siteForSandbox';
export function siteIdForSandbox(sandboxId?: string | null): string | null {
  if (!sandboxId || typeof window === 'undefined') return null;
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}')[sandboxId] ?? null;
  } catch {
    return null;
  }
}
export function rememberSiteForSandbox(sandboxId: string | null | undefined, siteId: string | null) {
  if (!sandboxId || typeof window === 'undefined') return;
  try {
    const map = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (siteId) map[sandboxId] = siteId;
    else delete map[sandboxId];
    localStorage.setItem(KEY, JSON.stringify(map));
    notifySiteChanged();
  } catch {}
}

const SITE_COLUMNS = '*, site_domains(*), site_connectors(*)';

export async function loadMySites(): Promise<Site[]> {
  const sb = authClient();
  if (!sb) return [];
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return [];
  const { data, error } = await sb.from('sites').select(SITE_COLUMNS).eq('owner_id', u.user.id).order('updated_at', { ascending: false });
  if (error) throw new CloudError(error.message);
  return (data as Site[]) ?? [];
}

export async function loadSite(id: string): Promise<Site | null> {
  const sb = authClient();
  if (!sb) return null;
  const { data } = await sb.from('sites').select(SITE_COLUMNS).eq('id', id).maybeSingle();
  return (data as Site) ?? null;
}

export async function saveSeo(siteId: string, seo: SiteSeo) {
  const sb = authClient();
  if (!sb) return;
  const { error } = await sb.rpc('update_site_seo', { p_site: siteId, p_seo: seo });
  if (error) throw new CloudError(error.message);
  notifySiteChanged();
}

/** The site linked to a sandbox, kept fresh. `known` is the saved project's own site, for while its sandbox is not there yet. */
export function useSandboxSite(sandboxId?: string | null, known?: string | null) {
  // Kept with the preview it was found for: after the preview changes, the old project's site must never
  // pass for the new project's, or publishing would replace the wrong website
  const [found, setFound] = useState<{ sandboxId?: string | null; siteId: string | null }>({ siteId: null });
  const siteId = found.sandboxId === sandboxId ? found.siteId : null;
  const [loaded, setSite] = useState<Site | null>(null);
  const site = loaded && loaded.id === siteId ? loaded : null;
  const latest = useRef(0);
  const [loading, setLoading] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const read = () => {
      const id = siteIdForSandbox(sandboxId) ?? known ?? null;
      setFound((f) => (f.sandboxId === sandboxId && f.siteId === id ? f : { sandboxId, siteId: id }));
    };
    const changed = () => {
      read();
      setVersion((v) => v + 1);
    };
    read();
    window.addEventListener('lumen-site-change', changed);
    return () => window.removeEventListener('lumen-site-change', changed);
  }, [sandboxId, known]);

  const reload = useCallback(async () => {
    const run = ++latest.current;
    if (!siteId) {
      setLoading(false);
      setSite(null);
      return null;
    }
    setLoading(true);
    try {
      const s = await loadSite(siteId);
      if (run !== latest.current) return s; // a newer question is out; its answer counts
      if (!s && siteIdForSandbox(sandboxId)) rememberSiteForSandbox(sandboxId, null); // deleted elsewhere
      setSite(s);
      return s;
    } finally {
      if (run === latest.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteId, sandboxId, version]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { siteId, site, loading, reload, setSite };
}

export interface CloudStatus {
  /** This person can publish: the workspace has hosting, or they connected their own Vercel account */
  configured: boolean;
  /** The workspace has a hosting account connected */
  workspace?: boolean;
  /** This person's own Vercel account, when they connected one. Their new sites go there. */
  own?: { name: string; hint: string } | null;
  /** What follows the name in a new site's address */
  suffix?: string;
  /** May set up the workspace's hosting (the Owner) */
  canManage?: boolean;
  /** False when the Owner turned publishing, or custom domains, off for this person */
  canPublish?: boolean;
  canDomains?: boolean;
}

/**
 * Whether this person can publish, and where their sites would go. Asked once per page load, and again
 * after a hosting account is connected or disconnected. Undefined while loading, null when it couldn't be asked.
 */
let statusPromise: Promise<CloudStatus | null> | null = null;
export function useCloudStatus() {
  const [status, setStatus] = useState<CloudStatus | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    const read = () => {
      if (!statusPromise) {
        // A failed question isn't remembered: the next view asks again
        statusPromise = cloudCall<CloudStatus>('status').catch(() => {
          statusPromise = null;
          return null;
        });
      }
      statusPromise.then((s) => alive && setStatus(s));
    };
    read();
    window.addEventListener('lumen-cloud-status', read);
    return () => {
      alive = false;
      window.removeEventListener('lumen-cloud-status', read);
    };
  }, []);
  return status;
}

/** Asks again whether hosting is set up, in every open view */
export function refreshCloudStatus() {
  statusPromise = null;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('lumen-cloud-status'));
}

/** Writes connector values that are safe in the browser into the sandbox's .env, for the live preview. */
export async function syncPreviewEnv(values: Record<string, string>, remove: string[] = []) {
  await fetch('/api/cloud/preview-env', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ values, remove }),
  }).catch(() => {});
}

/** Puts the values an app's pages may read (VITE_…) into a fresh preview: they are kept with its site, not in its files. */
export async function bringPublicValues(siteId: string) {
  const site = await loadSite(siteId).catch(() => null);
  const open = Object.fromEntries((site?.site_connectors ?? []).flatMap((c) => Object.entries(c.public_values ?? {})).filter(([k]) => k.startsWith('VITE_')));
  if (Object.keys(open).length) await syncPreviewEnv(open);
}
