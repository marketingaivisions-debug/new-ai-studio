'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ChevronRight, ExternalLink, Globe, Loader2, Plus, Rocket, Search } from 'lucide-react';
import { timeAgo } from '@/lib/auth/browser';
import { cloudCall, hostOf, notifySiteChanged, primaryUrl, publishSandbox, useCloudStatus, useSandboxSite } from '@/lib/cloud/sites-client';
import { CopyButton } from './PublishDialog';
import { usePopover } from './usePopover';

type FullTab = 'publish' | 'domains';

/**
 * The Publish button with its panel: where the app is live, who can see it, and one click to publish
 * the latest version. The first publish (choosing a name) and domains open the full Publish dialog; SEO
 * opens its page under More.
 */
export default function PublishPopover({
  sandboxId,
  disabled,
  backendId,
  onOpenFull,
  onOpenSeo,
}: {
  sandboxId?: string | null;
  disabled?: boolean;
  /** The app's Studio Cloud backend, sent along with each publish */
  backendId?: string | null;
  onOpenFull: (tab: FullTab) => void;
  onOpenSeo: () => void;
}) {
  const { open, setOpen, ref, triggerRef } = usePopover();
  const cloud = useCloudStatus();
  const { site, reload } = useSandboxSite(sandboxId);
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const stopped = useRef(false);

  useEffect(() => {
    stopped.current = false;
    return () => {
      stopped.current = true;
    };
  }, []);

  useEffect(() => {
    if (!busy) return;
    const start = Date.now();
    const t = setInterval(() => setElapsed(Math.round((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(t);
  }, [busy]);

  const liveUrl = site ? primaryUrl(site) : '';
  const publishing = busy || site?.status === 'building';
  const state: { dot: string; line: string } = publishing
    ? { dot: 'bg-amber-400 animate-pulse', line: busy ? `Publishing… ${elapsed}s` : 'Publishing…' }
    : !site || site.status === 'new'
      ? { dot: 'bg-[var(--lm-ink-3)]', line: 'Not published yet' }
      : site.status === 'error'
        ? { dot: 'bg-red-500', line: 'The last publish failed' }
        : { dot: 'bg-emerald-500', line: `Live · published ${timeAgo(site.last_deployed_at)}` };

  /** One click: send the latest version to the site this project already has */
  async function publishChanges() {
    if (!site || !sandboxId) return;
    setBusy(true);
    try {
      const ga = site.site_connectors?.find((c) => c.connector === 'google_analytics')?.public_values?.VITE_GA_MEASUREMENT_ID;
      await publishSandbox({ sandboxId, siteId: site.id, name: site.name, seo: site.seo || {}, siteUrl: primaryUrl(site) || `https://${site.slug}.vercel.app`, gaId: ga, backendId });
      const deadline = Date.now() + 8 * 60_000;
      while (!stopped.current && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 3000));
        const s = await cloudCall<{ state: string; url?: string; error?: string }>('deployment_status', { siteId: site.id }).catch(() => null);
        if (s?.state === 'live') {
          const fresh = await reload();
          notifySiteChanged();
          toast.success('Your changes are live', { description: hostOf(fresh ? primaryUrl(fresh) : s.url) });
          return;
        }
        if (s?.state === 'error') {
          await reload();
          toast.error('Publishing didn’t finish', { description: s.error || 'Open Publish settings to see what went wrong.' });
          return;
        }
      }
      if (!stopped.current) toast.message('Still publishing', { description: 'It’s taking longer than usual. Check back in a few minutes.' });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const full = (tab: FullTab) => {
    setOpen(false);
    onOpenFull(tab);
  };

  const notReady = cloud !== undefined && !cloud?.configured;

  return (
    <div className="relative" ref={ref}>
      <button
        ref={triggerRef}
        className="lm-btn lm-btn-accent"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Publish your app"
        aria-label="Publish"
      >
        {publishing ? <Loader2 className="w-14 h-14 animate-spin" /> : <Rocket className="w-14 h-14" />} <span className="hidden lg:inline">Publish</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Publish"
          className="absolute right-0 top-[calc(100%+10px)] z-50 w-[380px] max-w-[calc(100vw-24px)] lm-card !rounded-20 p-18 shadow-[0_16px_40px_rgba(0,0,0,0.35)] flex flex-col gap-14"
        >
          <div>
            <div className="flex items-center gap-8">
              <span className={`w-8 h-8 rounded-full ${state.dot}`} aria-hidden />
              <h2 className="text-[17px] font-semibold">Publish</h2>
            </div>
            <div className="text-[13px] text-[var(--lm-ink-3)] mt-2">{state.line}</div>
          </div>

          {notReady ? (
            <div className="rounded-14 bg-[var(--lm-chip)] border border-[var(--lm-line)] p-14 text-[13px] text-[var(--lm-ink-2)]">
              <div className="font-semibold text-[var(--lm-ink)]">Hosting isn&apos;t set up yet</div>
              Publishing turns on once your administrator connects hosting. Your app keeps working in the preview.
            </div>
          ) : (
            <div className="rounded-14 bg-[var(--lm-chip)] border border-[var(--lm-line)] p-14">
              <div className="text-[14px] font-semibold">{site && site.status !== 'new' ? 'Your latest changes go live when you publish' : 'Put your app online'}</div>
              <div className="text-[13px] text-[var(--lm-ink-2)] mt-2">
                {site && site.status !== 'new'
                  ? 'Edits you make here aren’t visible to visitors until you publish an update.'
                  : 'Get a link anyone can open, then add your own domain whenever you like.'}
              </div>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-6">
              <span className="text-[13px] font-medium">Website URL</span>
              <button className="text-[13px] font-medium text-[var(--lm-brand)] inline-flex items-center gap-4 hover:underline disabled:opacity-50" onClick={() => full('domains')} disabled={notReady}>
                <Plus className="w-13 h-13" /> Add domain
              </button>
            </div>
            <div className="rounded-14 border border-[var(--lm-line)] divide-y divide-[var(--lm-line)]">
              <div className="flex items-center gap-8 px-12 py-10 min-h-44">
                <Globe className="w-14 h-14 shrink-0 text-[var(--lm-ink-3)]" />
                {liveUrl ? (
                  <>
                    <a href={liveUrl} target="_blank" rel="noopener noreferrer" className="flex-1 min-w-0 truncate text-[13px] font-medium hover:underline">
                      {hostOf(liveUrl)}
                    </a>
                    <CopyButton text={liveUrl} label="Copy link" />
                    <a className="lm-btn lm-btn-ghost !h-28 !px-8" href={liveUrl} target="_blank" rel="noopener noreferrer" title="Open" aria-label="Open your live site">
                      <ExternalLink className="w-14 h-14" />
                    </a>
                  </>
                ) : (
                  <span className="flex-1 text-[13px] text-[var(--lm-ink-3)]">You get a free address when you publish</span>
                )}
              </div>
              <div className="flex items-center gap-8 px-12 py-10 text-[13px] text-[var(--lm-ink-2)]">
                <Globe className="w-14 h-14 shrink-0 text-[var(--lm-ink-3)]" /> Visible to anyone with the link
              </div>
              <button
                className="w-full flex items-center gap-8 px-12 py-10 text-[13px] text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)] rounded-b-14 disabled:opacity-50"
                onClick={() => {
                  setOpen(false);
                  onOpenSeo();
                }}
              >
                <Search className="w-14 h-14 shrink-0 text-[var(--lm-ink-3)]" />
                <span className="flex-1 text-left">Search and sharing preview</span>
                <ChevronRight className="w-14 h-14 text-[var(--lm-ink-3)]" />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-8">
            <button className="text-[13px] text-[var(--lm-ink-3)] hover:text-[var(--lm-ink)] hover:underline" onClick={() => full('publish')}>
              Publish settings
            </button>
            {site && site.status !== 'new' ? (
              <button className="lm-btn lm-btn-accent" onClick={publishChanges} disabled={publishing || notReady || !sandboxId}>
                {publishing ? <Loader2 className="w-14 h-14 animate-spin" /> : <Rocket className="w-14 h-14" />}
                {publishing ? 'Publishing…' : 'Publish changes'}
              </button>
            ) : (
              <button className="lm-btn lm-btn-accent" onClick={() => full('publish')} disabled={notReady || !sandboxId}>
                <Rocket className="w-14 h-14" /> Publish
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
