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
  production_url: string | null;
  status: 'new' | 'building' | 'live' | 'error';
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
  if (action !== 'status' && action !== 'deployment_status') notifySiteChanged();
  return data as T;
}

/** Tells every open view of a site to reload it. */
export function notifySiteChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('lumen-site-change'));
}

/** Publishes the app in the current sandbox (files are gathered by this computer's Lumen). */
export async function publishSandbox(opts: { /** The preview the app is in */ sandboxId?: string; siteId?: string; name: string; seo: SiteSeo; siteUrl?: string; gaId?: string; backendId?: string | null }) {
  const res = await fetch('/api/cloud/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new CloudError(data?.error || `Publishing failed (${res.status})`, data?.code, res.status);
  return data as { siteId: string; deploymentId: string; slug: string; fileCount: number };
}

/** The URL people should use: the first working custom domain, else the temporary address. */
export function primaryUrl(site: Pick<Site, 'production_url' | 'site_domains'>) {
  const d = site.site_domains?.find((x) => x.verified && x.configured);
  return d ? `https://${d.domain}` : site.production_url || '';
}

export const hostOf = (url: string | null | undefined) => (url ? url.replace(/^https?:\/\//, '').replace(/\/$/, '') : '');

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

/** Whether the platform owner has set up hosting (asked once per page load). */
let statusPromise: Promise<{ configured: boolean } | null> | null = null;
export function useCloudStatus() {
  const [status, setStatus] = useState<{ configured: boolean } | null | undefined>(undefined);
  useEffect(() => {
    if (!statusPromise) statusPromise = cloudCall<{ configured: boolean }>('status').catch(() => null);
    statusPromise.then(setStatus);
  }, []);
  return status;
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
