'use client';

import { useEffect, useId, useState } from 'react';
import { AlertTriangle, ChevronRight, ExternalLink, Globe, Loader2, Pencil, Plus, Rocket, Search } from 'lucide-react';
import { timeAgo } from '@/lib/auth/browser';
import { addressOf, everPublished, hostOf, labelOf, labelProblem, primaryUrl, slugLabel, suffixOfAddress, useCloudStatus, useSandboxSite } from '@/lib/cloud/sites-client';
import { clearPublishError, startPublish, usePublishRun, useShowsPublish, watchPublish } from '@/lib/cloud/publish-run';
import { ADDRESS_CODES, AddressField, CloudUnreachable, HostingSetup, type AddressState } from './Hosting';
import { CopyButton } from './PublishDialog';
import { usePopover } from './usePopover';

export type PublishTab = 'publish' | 'domains' | 'hosting';

/** Problems that are settled on the Hosting tab */
const HOSTING_CODES = new Set(['own_host_missing', 'host_auth', 'host_billing', 'not_configured']);

/**
 * The Publish button with its panel: the app's address (chosen here before the first publish), who can
 * see it, and one click to publish. The site's name, domains, hosting and taking it offline are in the
 * full Publish window; SEO opens its page under More.
 */
export default function PublishPopover({
  sandboxId,
  disabled,
  backendId,
  defaultName,
  onOpenFull,
  onOpenSeo,
}: {
  sandboxId?: string | null;
  disabled?: boolean;
  /** The app's Studio Cloud backend, sent along with each publish */
  backendId?: string | null;
  /** The project's name: a new site is called this, and its address starts from it */
  defaultName: string;
  onOpenFull: (tab: PublishTab) => void;
  onOpenSeo: () => void;
}) {
  const { open, setOpen, ref, triggerRef } = usePopover();
  const cloud = useCloudStatus();
  const { site } = useSandboxSite(sandboxId);
  const run = usePublishRun(sandboxId);
  useShowsPublish(open);
  const [label, setLabel] = useState('');
  const [typed, setTyped] = useState(false);
  const [addr, setAddr] = useState<AddressState>({ ok: true, checking: false });
  const fieldId = useId();

  // A publish that was under way when the page opened is followed to its end
  const siteId = site?.id ?? null;
  const building = site?.status === 'building';
  useEffect(() => {
    if (sandboxId && siteId && building) watchPublish(sandboxId, siteId);
  }, [sandboxId, siteId, building]);

  // Until the first publish the address is still open: it starts as the site's, or one made from the project's name
  const fresh = !site || !everPublished(site);
  const ownAddress = site ? site.address ?? '' : null;
  useEffect(() => setTyped(false), [sandboxId, siteId]);
  useEffect(() => {
    if (typed) return;
    const made = ownAddress === null ? slugLabel(defaultName) : labelOf(ownAddress);
    setLabel(labelProblem(made) ? '' : made);
  }, [typed, ownAddress, defaultName]);

  const liveUrl = site ? primaryUrl(site) : '';
  const publishing = run.busy || building;
  const grey = 'bg-[var(--lm-ink-3)]';
  const state: { dot: string; line: string } = publishing
    ? { dot: 'bg-amber-400 animate-pulse', line: run.busy ? `Publishing… ${run.elapsed}s` : 'Publishing…' }
    : site?.status === 'error'
      ? { dot: 'bg-red-500', line: 'The last publish failed' }
      : !site || fresh
        ? { dot: grey, line: 'Not published yet' }
        : site.status === 'offline'
          ? { dot: grey, line: site.last_error ? 'Offline · the last publish failed' : 'Offline · publish to bring it back' }
          : { dot: 'bg-emerald-500', line: `Live · published ${timeAgo(site.last_deployed_at)}` };

  const ready = !!cloud?.configured;
  const full = (tab: PublishTab) => {
    setOpen(false);
    onOpenFull(tab);
  };

  function publish() {
    if (!sandboxId) return;
    void startPublish({ sandboxId, site, name: site?.name || defaultName, address: fresh && label ? label : undefined, backendId });
  }

  const addressError = run.phase === 'error' && ADDRESS_CODES.has(run.code ?? '') ? run.error ?? '' : '';
  const failed = run.phase === 'error' && !addressError ? run.error : null;
  const suffix = (site && suffixOfAddress(site.address)) || cloud?.suffix || 'vercel.app';
  const chooses = fresh && ready;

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
          // Phones: the button isn't at the edge, so the panel takes the screen's width instead of hanging from it
          className="absolute right-0 top-[calc(100%+10px)] w-[380px] sm-max:fixed sm-max:inset-x-12 sm-max:top-62 sm-max:w-auto sm-max:max-h-[calc(100dvh-74px)] sm-max:overflow-y-auto z-50 lm-card !rounded-20 p-18 shadow-[0_16px_40px_rgba(0,0,0,0.35)] flex flex-col gap-14"
        >
          <div>
            <div className="flex items-center gap-8">
              <span className={`w-8 h-8 rounded-full ${state.dot}`} aria-hidden />
              <h2 className="text-[17px] font-semibold">Publish</h2>
            </div>
            <div className="text-[13px] text-[var(--lm-ink-3)] mt-2">{state.line}</div>
          </div>

          {cloud === null ? (
            <CloudUnreachable />
          ) : cloud && !cloud.configured ? (
            <HostingSetup compact canManage={cloud.canManage} onUseOwn={() => full('hosting')} />
          ) : (
            <div className="rounded-14 bg-[var(--lm-chip)] border border-[var(--lm-line)] p-14">
              <div className="text-[14px] font-semibold">
                {!fresh && site?.status === 'offline' ? 'Your site is offline' : !fresh ? 'Your latest changes go live when you publish' : 'Put your app online'}
              </div>
              <div className="text-[13px] text-[var(--lm-ink-2)] mt-2">
                {!fresh && site?.status === 'offline'
                  ? 'Its address is kept for it. Publish to bring it back with your latest changes.'
                  : !fresh
                    ? 'Edits you make here aren’t visible to visitors until you publish an update.'
                    : 'Choose your address, then publish. You can connect your own domain whenever you like.'}
              </div>
              {fresh && (site ? site.hosting === 'own' : !!cloud?.own) && (
                <div className="text-[12px] text-[var(--lm-ink-3)] mt-6">
                  It goes to your own Vercel account{cloud?.own?.name ? ` (${cloud.own.name})` : ''}.
                </div>
              )}
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-6">
              {chooses ? (
                <label htmlFor={fieldId} className="text-[13px] font-medium">
                  Website URL
                </label>
              ) : (
                <span className="text-[13px] font-medium">Website URL</span>
              )}
              <button className="text-[13px] font-medium text-[var(--lm-brand)] inline-flex items-center gap-4 hover:underline disabled:opacity-50" onClick={() => full('domains')} disabled={!ready}>
                <Plus className="w-13 h-13" /> Add domain
              </button>
            </div>

            {chooses && (
              <div className="mb-6">
                <AddressField
                  id={fieldId}
                  value={label}
                  onChange={(l) => {
                    setLabel(l);
                    setTyped(true);
                    if (sandboxId) clearPublishError(sandboxId);
                  }}
                  suffix={suffix}
                  siteId={site?.id}
                  disabled={publishing}
                  optional
                  autoPick={!typed}
                  error={addressError}
                  onState={setAddr}
                />
              </div>
            )}

            <div className="rounded-14 border border-[var(--lm-line)] divide-y divide-[var(--lm-line)]">
              {!chooses && (
                <div className="flex items-center gap-8 px-12 py-10 min-h-44 sm-max:flex-wrap">
                  <Globe className="w-14 h-14 shrink-0 text-[var(--lm-ink-3)]" />
                  {liveUrl ? (
                    <>
                      <a href={liveUrl} target="_blank" rel="noopener noreferrer" className="flex-1 min-w-0 sm-max:basis-[calc(100%-22px)] break-words text-[13px] font-medium hover:underline">
                        {hostOf(liveUrl)}
                      </a>
                      <CopyButton text={liveUrl} label="Copy link" />
                      <a className="lm-btn lm-btn-ghost !h-28 !px-8" href={liveUrl} target="_blank" rel="noopener noreferrer" title="Open" aria-label="Open your live site">
                        <ExternalLink className="w-14 h-14" />
                      </a>
                      <button className="lm-btn lm-btn-ghost !h-28 !px-8" onClick={() => full('domains')} title="Change address" aria-label="Change address">
                        <Pencil className="w-14 h-14" />
                      </button>
                    </>
                  ) : site && addressOf(site) ? (
                    <>
                      <span className="flex-1 min-w-0 break-words text-[13px] text-[var(--lm-ink-2)]">{addressOf(site)}</span>
                      {site.status === 'offline' && (
                        <span className="inline-flex items-center h-22 px-8 rounded-full text-[11px] font-medium bg-[var(--lm-chip)] text-[var(--lm-ink-2)] shrink-0">Offline</span>
                      )}
                    </>
                  ) : (
                    <span className="flex-1 text-[13px] text-[var(--lm-ink-3)]">You choose your address when you publish</span>
                  )}
                </div>
              )}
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
            {run.note && (
              <p role="status" className="mt-6 text-[12px] leading-[18px] text-[var(--lm-warn-ink)]">
                {run.note}
              </p>
            )}
          </div>

          {failed && (
            <div role="alert" className="rounded-14 border border-[var(--lm-danger-line)] bg-[var(--lm-danger-bg)] p-12 text-[12px] leading-[18px] text-[var(--lm-danger-ink)]">
              <div className="flex gap-6">
                <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
                <span className="min-w-0 line-clamp-3 break-words">{failed}</span>
              </div>
              <button className="mt-4 ml-20 underline underline-offset-2 font-medium" onClick={() => full(HOSTING_CODES.has(run.code ?? '') ? 'hosting' : 'publish')}>
                {HOSTING_CODES.has(run.code ?? '') ? 'Open hosting settings' : 'See what went wrong'}
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-8">
            <button className="text-[13px] text-[var(--lm-ink-3)] hover:text-[var(--lm-ink)] hover:underline" onClick={() => full('publish')}>
              Publish settings
            </button>
            <button
              className="lm-btn lm-btn-accent"
              onClick={publish}
              disabled={publishing || !ready || !sandboxId || (chooses && !addr.ok)}
              title={!sandboxId ? 'Open the app’s preview first' : undefined}
            >
              {publishing ? <Loader2 className="w-14 h-14 animate-spin" /> : <Rocket className="w-14 h-14" />}
              {publishing ? 'Publishing…' : site?.status === 'live' ? 'Publish changes' : 'Publish'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
