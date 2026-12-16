'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import {
  CloudError,
  cloudCall,
  everPublished,
  hostOf,
  labelOf,
  loadSite,
  notifySiteChanged,
  primaryUrl,
  publishSandbox,
  rememberSiteForSandbox,
  saveSeo,
  siteChoices,
  type Site,
} from './sites-client';
import type { SiteSeo } from './seo';

export type PublishPhase = 'idle' | 'packaging' | 'building' | 'live' | 'error';

export interface PublishRun {
  phase: PublishPhase;
  /** What went wrong, in words for the person. A failed build's log can be many lines. */
  error: string | null;
  /** The server's name for the problem, such as address_taken */
  code?: string;
  /** Something to know that isn't an error, such as an address that fell back to a free one */
  note: string | null;
  started: number | null;
  /** The site was online before, so this publish updates it */
  update: boolean;
}

// One publish per app, the same in every view of it (the Publish button's panel and the Publish window),
// so there is one progress, one result and one message however it was started.
const IDLE: PublishRun = { phase: 'idle', error: null, note: null, started: null, update: false };
const runs = new Map<string, PublishRun>();
const listeners = new Set<() => void>();
const watching = new Set<string>();
let shown = 0;

function set(key: string, next: Partial<PublishRun>) {
  runs.set(key, { ...(runs.get(key) ?? IDLE), ...next });
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
/** What this page put online, by site. The host may need a moment until the site itself says so. */
const published = new Map<string, string>();
export const publishedStamp = (siteId?: string | null) => (siteId && published.get(siteId)) || null;

const isBusy = (r?: PublishRun) => r?.phase === 'packaging' || r?.phase === 'building';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function fail(key: string, error: string, code?: string, brief?: string) {
  set(key, { phase: 'error', error, code });
  // A view that is on screen shows the reason itself
  if (!shown) toast.error('Publishing didn’t finish', { description: brief ?? error });
}

/** The publish under way for a sandbox's app. Counts the seconds while it runs. */
export function usePublishRun(sandboxId?: string | null) {
  const run = useSyncExternalStore(
    subscribe,
    () => (sandboxId && runs.get(sandboxId)) || IDLE,
    () => IDLE,
  );
  const busy = isBusy(run);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);
  return { ...run, busy, elapsed: busy && run.started ? Math.round((Date.now() - run.started) / 1000) : 0 };
}

/** A view that shows how a publish ends says so while it is on screen, so no message repeats a failure */
export function useShowsPublish(on: boolean) {
  useEffect(() => {
    if (!on) return;
    shown++;
    return () => {
      shown--;
    };
  }, [on]);
}

/** Forgets a failure, for when the person changes what caused it */
export function clearPublishError(sandboxId: string) {
  if (runs.get(sandboxId)?.phase === 'error') set(sandboxId, { phase: 'idle', error: null, code: undefined });
}

/** The person has seen that their app is live */
export function clearPublishLive(sandboxId: string) {
  if (runs.get(sandboxId)?.phase === 'live') set(sandboxId, { phase: 'idle' });
}

/** Follows a build until the site is live or the build has failed. One follower per app, whoever asks. */
export async function watchPublish(sandboxId: string, siteId: string, update = false) {
  const key = sandboxId;
  if (watching.has(key)) return;
  watching.add(key);
  set(key, isBusy(runs.get(key)) ? { phase: 'building' } : { phase: 'building', error: null, code: undefined, started: Date.now(), update });
  const deadline = Date.now() + 8 * 60_000;
  let missed = 0;
  try {
    while (Date.now() < deadline) {
      await sleep(3000);
      let s: { state: string; url?: string | null; error?: string | null };
      try {
        s = await cloudCall('deployment_status', { siteId });
        missed = 0;
      } catch (e) {
        // One failed check is not a failed publish; many in a row and it can't be followed from here
        console.warn('[publish] status check failed', e);
        if (++missed >= 10) return fail(key, 'Couldn’t check on the publish any more. Look at the Sites page in a few minutes.');
        continue;
      }
      if (s.state === 'live') {
        const again = runs.get(key)?.update;
        const fresh = await loadSite(siteId).catch(() => null);
        set(key, { phase: 'live' });
        notifySiteChanged();
        // A view on screen shows a new site itself
        if (again || !shown) toast.success(again ? 'Your changes are live' : 'Your app is live', { description: hostOf(fresh ? primaryUrl(fresh) : s.url) || undefined });
        return;
      }
      if (s.state === 'error') {
        notifySiteChanged();
        return fail(key, s.error || 'The build failed.', undefined, 'Open Publish to see what went wrong.');
      }
      if (s.state !== 'building') {
        // Taken offline or deleted from somewhere else meanwhile: nothing left to follow
        notifySiteChanged();
        set(key, { phase: 'idle' });
        return;
      }
    }
    fail(key, 'Publishing is taking longer than expected. Check back on the Sites page in a few minutes.');
  } finally {
    watching.delete(key);
  }
}

/**
 * Publishes the app in a sandbox: makes its site when there is none (with the address the person chose),
 * sends the files, and follows the build to its end. Every view of the app shows the same progress.
 */
export async function startPublish(o: {
  sandboxId: string;
  /** The site to update, or null for a new one */
  site: Site | null;
  name: string;
  /** The name in the address, for a new site or one that was never online. Empty lets the server pick. */
  address?: string;
  backendId?: string | null;
  /** Search settings chosen before the site was made */
  seo?: SiteSeo;
}) {
  const key = o.sandboxId;
  if (isBusy(runs.get(key))) return;
  set(key, { phase: 'packaging', error: null, code: undefined, note: null, started: Date.now(), update: !!o.site && everPublished(o.site) && o.site.status !== 'offline' });
  try {
    let site = o.site;
    let note: string | undefined;
    if (!site) {
      const { note: said, ...row } = await cloudCall<Site & { note?: string }>('create_site', { name: o.name, ...(o.address ? { address: o.address } : {}) });
      site = { ...row, site_domains: [], site_connectors: [] };
      note = said;
      if (o.seo && Object.keys(o.seo).length) {
        rememberSiteForSandbox(key, site.id);
        await saveSeo(site.id, o.seo);
        site = { ...site, seo: o.seo };
      }
    } else if (o.address && !everPublished(site) && o.address !== labelOf(site.address)) {
      try {
        const moved = await cloudCall<{ address: string; note?: string }>('set_address', { siteId: site.id, address: o.address });
        site = { ...site, address: moved.address };
        note = moved.note;
      } catch (e) {
        // The host takes no new name while the last build is a failed one: publish under the name the site has
        if (!(e instanceof CloudError) || e.code !== 'publish_failed') throw e;
        note = `This publish keeps the address ${site.address}, because the last one failed. You can change it under Domains once your app is online.`;
      }
    }
    if (note) set(key, { note });
    rememberSiteForSandbox(key, site.id);
    const sent = await publishSandbox({ ...siteChoices(site, o.backendId), sandboxId: o.sandboxId, siteId: site.id, name: o.name.trim() || site.name });
    if (sent.stamp) published.set(site.id, sent.stamp);
    notifySiteChanged();
    await watchPublish(key, site.id);
  } catch (e) {
    fail(key, (e as Error).message, e instanceof CloudError ? e.code : undefined);
  }
}
