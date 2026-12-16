'use client';

import { useCallback } from 'react';
import Link from 'next/link';
import { cloudCall, rememberSiteForSandbox, useCloudStatus, useSandboxSite, type Site } from '@/lib/cloud/sites-client';
import { useMore } from './context';

/**
 * The app's site: where it is published, and where the keys of its server functions are kept.
 * It is made the first time something has to be kept with it; publishing stays a separate step.
 */
export function useAppSite() {
  const { sandbox, siteId, finding, projectName } = useMore();
  const cloud = useCloudStatus();
  const { site, loading, reload, setSite } = useSandboxSite(sandbox.id, siteId);

  /** The app's site, made now when there is none yet */
  const ensure = useCallback(async (): Promise<Site> => {
    if (site) return site;
    if (!sandbox.id) throw new Error('Open the app’s preview first, then try again.');
    const created = await cloudCall<Site>('create_site', { name: projectName });
    const full = { ...created, site_domains: [], site_connectors: [] };
    rememberSiteForSandbox(sandbox.id, created.id);
    setSite(full);
    return full;
  }, [site, sandbox.id, projectName, setSite]);

  return { site, loading, reload, ensure, checking: cloud === undefined || finding, ready: !!cloud?.configured };
}

/** Shown where something is kept with the site while hosting isn't set up on this AI Studio */
export function HostingNotice({ what }: { what: string }) {
  const cloud = useCloudStatus();
  return (
    <div className="lm-card p-18">
      <h3 className="text-[14px] font-semibold">Hosting isn’t set up yet</h3>
      <p className="mt-4 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">
        {what}{' '}
        {cloud?.canManage
          ? 'Connect hosting for the workspace in the admin settings. You can also use your own Vercel account: press Publish, then Hosting.'
          : 'It will be available once your administrator has set up hosting, or once you connect your own Vercel account: press Publish, then Hosting.'}
      </p>
      {cloud?.canManage && (
        <Link href="/admin?tab=settings#hosting" className="lm-btn lm-btn-outline !h-32 mt-10 inline-flex">
          Set up hosting
        </Link>
      )}
    </div>
  );
}
