'use client';

import InfoTip from '@/components/lovable/guide/InfoTip';
import LearnButton from '@/components/lovable/guide/LearnButton';
import { brand } from '@/config/brand';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, BookOpen, Check, ChevronRight, CloudOff, Eye, Globe, Loader2, MoreVertical, Pencil, Plus, Rocket, Search, Settings2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { timeAgo } from '@/lib/auth/browser';
import { myTimeZone, useOwner, type Analytics } from '@/lib/cloud/more-client';
import type { SiteSeo } from '@/lib/cloud/seo';
import { addressOf, cloudCall, everPublished, hostOf, labelOf, labelProblem, primaryUrl, saveSeo, slugLabel, suffixOfAddress, useCloudStatus, useSandboxSite } from '@/lib/cloud/sites-client';
import { usePublishCheck } from '@/lib/cloud/publish-check';
import { clearPublishError, clearPublishLive, startPublish, usePublishRun, useShowsPublish, watchPublish } from '@/lib/cloud/publish-run';
import { ADDRESS_CODES, AddressField, CloudUnreachable, HostingSetup, useAddressCheck, type AddressState } from './Hosting';
import { AddressForm } from './PublishDialog';
import { presetRange } from './more/ui';
import LiveView from './publish/LiveView';
import { AppIcon, CopyIcon, IconButton, Menu, MenuItem } from './publish/parts';
import SecurityView from './publish/SecurityView';
import VisibilityView from './publish/VisibilityView';
import { usePopover } from './usePopover';

export type PublishTab = 'publish' | 'domains' | 'hosting';
type View = 'main' | 'security' | 'visibility';

/** Problems that are settled on the Hosting tab */
const HOSTING_CODES = new Set(['own_host_missing', 'host_auth', 'host_billing', 'not_configured']);

const ASK_VISITORS =
  'Help more people find my website through search engines. Improve the page title and the meta description in index.html, use clear headings with the words people search for, and add alt text to the images. Keep the design as it is. Then tell me what else I can do to get visitors.';

/** Types the name of an address that isn't online yet. Nothing is saved until the app is published. */
function NameForm({ label, suffix, siteId, onSave, onCancel }: { label: string; suffix: string; siteId?: string; onSave: (label: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(label);
  const [state, setState] = useState<AddressState>({ ok: true, checking: false });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (state.ok && value) onSave(value);
      }}
    >
      <label htmlFor="lm-publish-address" className="sr-only">
        Address
      </label>
      <AddressField id="lm-publish-address" value={value} onChange={setValue} suffix={suffix} siteId={siteId} autoFocus onState={setState} />
      <div className="mt-6 flex gap-8">
        <button type="submit" className="lm-btn lm-btn-dark !h-30" disabled={!state.ok || state.checking || !value}>
          <Check className="w-14 h-14" /> Use this address
        </button>
        <button type="button" className="lm-btn lm-btn-ghost !h-30" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/**
 * The Publish button with its panel. Before the first publish: the app's address, who can see it, what the
 * security check found, and Publish. Right after it: the live address with sharing. From then on: visits,
 * whether there is something new to publish, and unpublishing. Names, domains and hosting are in the full
 * Publish window; search settings open their page under More.
 */
export default function PublishPopover({
  sandboxId,
  previewUrl,
  disabled,
  backendId,
  defaultName,
  onOpenFull,
  onOpenSeo,
  onOpenAnalytics,
  onAsk,
}: {
  sandboxId?: string | null;
  /** Where the app runs while it is built, for its icon */
  previewUrl?: string | null;
  disabled?: boolean;
  /** The app's Studio Cloud backend, sent along with each publish */
  backendId?: string | null;
  /** The project's name: a new site is called this, and its address starts from it */
  defaultName: string;
  onOpenFull: (tab: PublishTab) => void;
  onOpenSeo: () => void;
  onOpenAnalytics: () => void;
  /** Puts a request in the chat box, ready to send */
  onAsk: (text: string) => void;
}) {
  const { open, setOpen, ref, triggerRef } = usePopover();
  const cloud = useCloudStatus();
  const { site, reload } = useSandboxSite(sandboxId);
  const run = usePublishRun(sandboxId);
  useShowsPublish(open);
  const [view, setView] = useState<View>('main');
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState('');
  const [typed, setTyped] = useState(false);
  const [after, setAfter] = useState('');
  const [unpublishing, setUnpublishing] = useState(false);
  /** Unpublish asks first, inside the panel */
  const [confirmOff, setConfirmOff] = useState(false);
  /** Search settings chosen before the app has a site to keep them with */
  const [early, setEarly] = useState<SiteSeo>({});

  // A publish that was under way when the page opened is followed to its end
  const siteId = site?.id ?? null;
  const building = site?.status === 'building';
  const again = !!site && everPublished(site);
  useEffect(() => {
    if (sandboxId && siteId && building) watchPublish(sandboxId, siteId, again);
  }, [sandboxId, siteId, building, again]);

  // Until the first publish the address is still open: it starts as the site's, or one made from the project's name
  const fresh = !site || !everPublished(site);
  const ownAddress = site ? site.address ?? '' : null;
  useEffect(() => {
    setTyped(false);
    setEditing(false);
    setAfter('');
  }, [sandboxId, siteId]);
  useEffect(() => setEarly({}), [sandboxId]);
  useEffect(() => {
    if (typed) return;
    const made = ownAddress === null ? slugLabel(defaultName) : labelOf(ownAddress);
    setLabel(labelProblem(made) ? '' : made);
  }, [typed, ownAddress, defaultName]);

  const publishing = run.busy || building;
  const offline = site?.status === 'offline';
  const online = !fresh && !offline && !!site?.production_url;
  const liveUrl = site ? primaryUrl(site) : '';
  const ready = !!cloud?.configured;
  const name = site?.name || defaultName;
  const suffix = (site && suffixOfAddress(site.address)) || cloud?.suffix || 'vercel.app';

  // The screen for an app that just went online stays until the person leaves it or closes the panel
  const celebrating = run.phase === 'live' && !run.update && online;
  const leaveLive = () => {
    if (sandboxId) clearPublishLive(sandboxId);
  };
  // Tell the chat each time the website goes live, so it can show a Site published card
  const announceLive = useRef(false);
  useEffect(() => {
    if (run.phase === 'live') announceLive.current = true;
  }, [run.phase]);
  useEffect(() => {
    if (run.phase !== 'live') {
      announceLive.current = false;
      return;
    }
    if (announceLive.current && online && liveUrl) {
      announceLive.current = false;
      window.dispatchEvent(new CustomEvent('ai-studio:published', { detail: { url: liveUrl, sandboxId } }));
    }
  }, [run.phase, online, liveUrl, sandboxId]);

  const onClosing = useRef(() => {});
  onClosing.current = () => {
    if (celebrating) leaveLive();
    setView('main');
    setEditing(false);
    setConfirmOff(false);
  };
  useEffect(() => {
    if (!open) return;
    return () => onClosing.current();
  }, [open]);

  const naming = useAddressCheck({
    value: label,
    onChange: setLabel,
    siteId: site?.id,
    disabled: !open || !fresh || !ready || publishing || editing,
    optional: true,
    autoPick: !typed,
  });
  const check = usePublishCheck({ on: open && !publishing, sandboxId, site, name: defaultName, backendId, seo: early });
  const { findings, details } = check;
  const urgent = findings?.some((f) => f.level === 'high');

  const range = presetRange('30d');
  const visits = useOwner<Analytics>('analytics', open && online && backendId ? { appId: backendId, from: range.from, to: range.to, tz: myTimeZone() } : null);

  const seo: SiteSeo = site ? site.seo ?? {} : early;
  const hidden = seo.noindex ?? !!details?.noindex;

  /** Closes the panel and goes on somewhere else */
  const leave = (go: () => void) => {
    setOpen(false);
    go();
  };
  const full = (tab: PublishTab) => leave(() => onOpenFull(tab));
  const ask = (text: string) => leave(() => onAsk(text));

  function publish() {
    if (!sandboxId) return;
    setAfter('');
    void startPublish({ sandboxId, site, name, address: fresh && label ? label : undefined, backendId, seo: early });
  }

  async function changeVisibility(hide: boolean) {
    if (!site) return setEarly((s) => ({ ...s, noindex: hide }));
    try {
      await saveSeo(site.id, { ...(site.seo ?? {}), noindex: hide });
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function unpublish() {
    if (!site) return;
    setConfirmOff(false);
    setUnpublishing(true);
    try {
      await cloudCall('unpublish', { siteId: site.id });
      toast.success('Your website is unpublished', { description: 'Publish again to bring it back.' });
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setUnpublishing(false);
    }
  }

  const addressError = run.phase === 'error' && ADDRESS_CODES.has(run.code ?? '') ? run.error ?? '' : '';
  const failed = run.phase === 'error' && !addressError ? run.error : null;
  const didFail = !!failed || (run.phase === 'idle' && !!site?.last_error && (site.status === 'error' || offline));

  const onlineLine = didFail
    ? 'The last publish failed. Visitors still see the version before it.'
    : check.checking
      ? 'Checking for changes…'
      : check.changed === false
        ? 'Your website is up to date'
        : check.changed
          ? 'You have changes that aren’t published yet'
          : `Last published ${timeAgo(site?.last_deployed_at ?? null)}`;
  const [dot, title, line] = unpublishing
    ? ['bg-amber-400 animate-pulse', 'Unpublishing…', '']
    : publishing
      ? ['bg-amber-400 animate-pulse', 'Publishing…', `This usually takes about a minute.${run.busy ? ` ${run.elapsed}s` : ''}`]
      : online
        ? ['bg-emerald-500', 'Published', onlineLine]
        : ['bg-[var(--lm-ink-3)]', 'Not published', didFail ? 'The last publish failed.' : offline ? 'You unpublished it. Its address is kept for it.' : ''];

  // ---------- the address ----------
  const domains = (site?.site_domains ?? []).filter((d) => d.verified && d.configured);
  const waiting = (site?.site_domains ?? []).length - domains.length;
  const address = fresh ? (label ? `${label}.${naming.checked?.suffix || suffix}` : '') : site ? addressOf(site) : '';
  const addressProblem = !fresh || editing ? '' : addressError || naming.refused || (naming.taken ? `${address} is taken. Choose another name.` : '');
  const nothingNew = online && check.changed === false && !didFail;
  const icon = seo.favicon || details?.favicon;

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
        {publishing && <Loader2 className="w-14 h-14 animate-spin" />} <span>Publish</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Publish"
          // Phones: the button isn't at the edge, so the panel takes the screen's width instead of hanging from it
          className="absolute right-0 top-[calc(100%+10px)] w-[400px] max-h-[calc(100dvh-74px)] overflow-y-auto lm-scroll sm-max:fixed sm-max:inset-x-12 sm-max:top-62 sm-max:w-auto z-50 lm-card !rounded-20 p-18 shadow-[0_16px_40px_rgba(0,0,0,0.35)] flex flex-col gap-14"
        >
          {celebrating ? (
            <LiveView
              url={liveUrl}
              title={seo.title || details?.title || name}
              description={seo.description || details?.description || ''}
              icon={icon}
              iconBase={previewUrl}
              hidden={hidden}
              onBack={leaveLive}
              onClose={() => leave(() => triggerRef.current?.focus())}
              onEdit={() => leave(onOpenSeo)}
              onVisitors={() => ask(ASK_VISITORS)}
              onDomain={() => full('domains')}
            />
          ) : view === 'security' ? (
            <SecurityView check={check} hasPreview={!!sandboxId} onBack={() => setView('main')} onAsk={ask} />
          ) : view === 'visibility' ? (
            <VisibilityView hidden={hidden} online={online} onChange={changeVisibility} onBack={() => setView('main')} />
          ) : (
            <>
              <div>
                <div className="flex items-center gap-8 min-h-28">
                  <span className={`w-8 h-8 rounded-full shrink-0 ${dot}`} aria-hidden />
                  <h2 className="flex-1 min-w-0 text-[17px] font-semibold">{title}</h2>
                  {online && backendId && (
                    <button
                      type="button"
                      className="lm-btn lm-btn-ghost !h-28 !px-8 !text-[13px] tabular-nums"
                      onClick={() => leave(onOpenAnalytics)}
                      title={visits.error ? 'Your visits couldn’t be loaded. Open Analytics.' : 'Visits in the last 30 days. Open Analytics.'}
                      aria-label={visits.data ? `${visits.data.sessions} visits in the last 30 days. Open Analytics` : 'Open Analytics'}
                    >
                      <Eye className="w-14 h-14" /> {visits.data ? visits.data.sessions.toLocaleString('en-US') : visits.error ? '–' : '…'}
                    </button>
                  )}
                  {online && !publishing && !unpublishing && (
                    <button
                      type="button"
                      className={`lm-btn lm-btn-ghost !h-28 !w-28 !px-0 justify-center ${confirmOff ? '!bg-[var(--lm-chip)]' : ''}`}
                      onClick={() => setConfirmOff((c) => !c)}
                      aria-expanded={confirmOff}
                      aria-label="Unpublish"
                      title="Unpublish: take the website offline"
                    >
                      <CloudOff className="w-16 h-16" />
                    </button>
                  )}
                  <Menu label="More options" className="lm-btn lm-btn-ghost !h-28 !w-28 !px-0 justify-center" button={<MoreVertical className="w-16 h-16" />}>
                    {(close) => (
                      <>
                        <MenuItem icon={<Search />} onClick={() => leave(onOpenSeo)}>
                          Social &amp; search appearance
                        </MenuItem>
                        <MenuItem icon={<Settings2 />} onClick={() => full('publish')}>
                          Publish settings
                        </MenuItem>
                        <MenuItem icon={<BookOpen />} href="/help/publishing" onClick={close}>
                          View docs
                        </MenuItem>
                        {online && !publishing && !unpublishing && (
                          <>
                            <div className="lm-menu-sep" />
                            <MenuItem
                              icon={<CloudOff />}
                              danger
                              onClick={() => {
                                close();
                                setConfirmOff(true);
                              }}
                            >
                              Unpublish
                            </MenuItem>
                          </>
                        )}
                      </>
                    )}
                  </Menu>
                </div>
                {line && (
                  <p className="mt-2 text-[13px] leading-[18px] text-[var(--lm-ink-3)]">
                    {line}
                  </p>
                )}
                <LearnButton guide="publish" className="mt-10" />
              </div>

              {confirmOff && online && (
                <div role="alertdialog" aria-label="Unpublish this website?" className="rounded-14 border-1 border-solid border-[var(--lm-danger-line)] bg-[var(--lm-danger-bg)] p-12 lm-pop-in">
                  <p className="text-[13px] leading-[19px] text-[var(--lm-ink)]">
                    This will take your site offline. {hostOf(liveUrl) || 'Its address'}{domains.length ? ' and your custom domain' + (domains.length > 1 ? 's' : '') : ''} will stop working until you publish again.
                  </p>
                  <div className="mt-10 flex justify-end gap-8">
                    <button type="button" autoFocus className="lm-btn lm-btn-outline !h-32 !px-12" onClick={() => setConfirmOff(false)}>
                      Cancel
                    </button>
                    <button type="button" className="lm-btn !h-32 !px-12 !bg-[#b42318] hover:!bg-[#9b1c13] !text-white !border-transparent" onClick={() => void unpublish()}>
                      Unpublish
                    </button>
                  </div>
                </div>
              )}

              {cloud === null ? <CloudUnreachable /> : cloud && !cloud.configured ? <HostingSetup compact canManage={cloud.canManage} onUseOwn={() => full('hosting')} /> : null}

              <div>
                <div className="flex items-center justify-between mb-6">
                  <span className="text-[13px] font-medium">
                    Website URL <InfoTip about="Website URL">The address people type or click to open your app. You can change it any time, or add a domain you own.</InfoTip>
                  </span>
                  <button
                    type="button"
                    className="text-[13px] font-medium text-[var(--lm-brand)] inline-flex items-center gap-4 hover:underline disabled:opacity-50 disabled:no-underline"
                    onClick={() => full('domains')}
                    disabled={!ready}
                  >
                    <Plus className="w-13 h-13" /> Add domain
                  </button>
                </div>

                <div className="rounded-14 border border-[var(--lm-line)] divide-y divide-[var(--lm-line)]">
                  {editing ? (
                    <div className="p-12">
                      {!fresh && site ? (
                        <AddressForm
                          site={site}
                          onCancel={() => setEditing(false)}
                          onSaved={(said) => {
                            setEditing(false);
                            setAfter(said);
                            void reload();
                          }}
                        />
                      ) : (
                        <NameForm
                          label={label}
                          suffix={suffix}
                          siteId={site?.id}
                          onCancel={() => setEditing(false)}
                          onSave={(l) => {
                            setLabel(l);
                            setTyped(true);
                            setEditing(false);
                            if (sandboxId) clearPublishError(sandboxId);
                          }}
                        />
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-8 pl-12 pr-8 py-8 min-h-46">
                      <AppIcon icon={icon} base={previewUrl} name={name} size={24} />
                      <span className="flex-1 min-w-0 break-words text-[13px] leading-[18px]">
                        {address ? (
                          <AddressText address={address} href={online ? `https://${address}` : undefined} />
                        ) : (
                          <span className="text-[var(--lm-ink-3)]">{brand.shortName} picks a name when you publish</span>
                        )}
                      </span>
                      <span className="flex shrink-0">
                        <IconButton label="Change address" onClick={() => setEditing(true)} disabled={!ready || publishing || unpublishing}>
                          <Pencil className="w-14 h-14" />
                        </IconButton>
                        {address && <CopyIcon text={`https://${address}`} label="Copy address" />}
                      </span>
                    </div>
                  )}
                  {domains.map((d) => (
                    <div key={d.id} className="flex items-center gap-8 pl-12 pr-8 py-8">
                      <span className="w-24 flex justify-center shrink-0">
                        <Globe className="w-15 h-15 text-[var(--lm-ink-3)]" aria-hidden />
                      </span>
                      <span className="flex-1 min-w-0 break-words text-[13px]">
                        <AddressText address={d.domain} whole href={online ? `https://${d.domain}` : undefined} />
                      </span>
                      <CopyIcon text={`https://${d.domain}`} label={`Copy ${d.domain}`} />
                    </div>
                  ))}
                  {waiting > 0 && (
                    <Row onClick={() => full('domains')}>{waiting === 1 ? '1 domain isn’t connected yet' : `${waiting} domains aren’t connected yet`}</Row>
                  )}
                  <Row onClick={() => setView('visibility')} last>
                    {hidden ? 'Visible only with the link' : 'Visible to anyone with the link'}
                  </Row>
                </div>

                {addressProblem && (
                  <p role="alert" className="mt-6 text-[12px] leading-[18px] text-[var(--lm-danger-ink)]">
                    {addressProblem}
                  </p>
                )}
                {(run.note || after) && (
                  <p role="status" className="mt-6 text-[12px] leading-[18px] text-[var(--lm-warn-ink)]">
                    {run.note || after}
                  </p>
                )}
              </div>

              {failed && (
                <div role="alert" className="rounded-14 border border-[var(--lm-danger-line)] bg-[var(--lm-danger-bg)] p-12 text-[12px] leading-[18px] text-[var(--lm-danger-ink)]">
                  <div className="flex gap-6">
                    <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
                    <span className="min-w-0 line-clamp-3 break-words">{failed}</span>
                  </div>
                  <button type="button" className="mt-4 ml-20 underline underline-offset-2 font-medium" onClick={() => full(HOSTING_CODES.has(run.code ?? '') ? 'hosting' : 'publish')}>
                    {HOSTING_CODES.has(run.code ?? '') ? 'Open hosting settings' : 'See what went wrong'}
                  </button>
                </div>
              )}

              <button type="button" className="flex items-center gap-8 -mx-8 px-8 py-6 rounded-10 text-[13px] text-left hover:bg-[var(--lm-chip)]" onClick={() => setView('security')}>
                {findings?.length ? (
                  <ShieldAlert className={`w-16 h-16 shrink-0 ${urgent ? 'text-[var(--lm-danger-ink)]' : 'text-[var(--lm-warn)]'}`} aria-hidden />
                ) : (
                  <ShieldCheck className={`w-16 h-16 shrink-0 ${findings ? 'text-[var(--lm-ok)]' : 'text-[var(--lm-ink-3)]'}`} aria-hidden />
                )}
                <span className="flex-1">Security findings</span>
                {findings?.length ? (
                  <span
                    className={`min-w-20 h-20 px-6 rounded-full text-[11px] leading-[20px] font-semibold text-center ${
                      urgent ? 'bg-[var(--lm-danger-bg)] text-[var(--lm-danger-ink)]' : 'bg-[var(--lm-warn-bg)] text-[var(--lm-warn-ink)]'
                    }`}
                  >
                    {findings.length}
                  </span>
                ) : (
                  <span className="text-[12px] text-[var(--lm-ink-3)]">
                    {findings ? 'None' : check.checking ? <Loader2 className="w-13 h-13 animate-spin" aria-label="Checking" /> : check.error ? 'Not checked' : ''}
                  </span>
                )}
                <ChevronRight className="w-14 h-14 text-[var(--lm-ink-3)]" aria-hidden />
              </button>

              <div className="flex">
                <button
                  type="button"
                  className="lm-btn lm-btn-accent w-full justify-center !h-38 !px-16 disabled:!opacity-60"
                  onClick={publish}
                  disabled={publishing || unpublishing || !ready || !sandboxId || editing || nothingNew || (fresh && !naming.ok)}
                  title={!sandboxId ? 'Open the app’s preview first' : nothingNew ? 'There is nothing new to publish' : undefined}
                >
                  {publishing && <Loader2 className="w-14 h-14 animate-spin" />}
                  {nothingNew && !publishing && <Check className="w-15 h-15" />}
                  {publishing ? 'Publishing…' : nothingNew ? 'Up to date' : online ? 'Publish changes' : 'Publish'}
                </button>
              </div>

              {online && (
                <div>
                  <div className="text-[13px] font-medium mb-6">Preview</div>
                  <a
                    href={liveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block rounded-14 border-1 border-solid border-[var(--lm-line)] p-12 hover:bg-[var(--lm-chip)] transition-colors"
                    title="How your website looks in search results and when shared"
                  >
                    <div className="text-[14px] leading-[20px] font-medium text-[#8ab4f8] truncate">{seo.title || details?.title || name}</div>
                    <div className="text-[12px] leading-[18px] text-[#81c995] truncate">{hostOf(liveUrl)}</div>
                    {(seo.description || details?.description) && (
                      <div className="mt-2 text-[12px] leading-[17px] text-[var(--lm-ink-3)] line-clamp-2">{seo.description || details?.description}</div>
                    )}
                  </a>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** "my-app" in bold with ".vercel.app" in grey. A link once the site is online. */
function AddressText({ address, href, whole }: { address: string; href?: string; whole?: boolean }) {
  const at = whole ? address.length : address.indexOf('.');
  const text = (
    <>
      <span className="font-semibold">{address.slice(0, at)}</span>
      <span className="text-[var(--lm-ink-3)]">{address.slice(at)}</span>
    </>
  );
  if (!href) return text;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="hover:underline" title="Open your website">
      {text}
    </a>
  );
}

function Row({ children, onClick, last }: { children: React.ReactNode; onClick: () => void; last?: boolean }) {
  return (
    <button type="button" className={`w-full flex items-center gap-8 pl-12 pr-14 py-11 text-[13px] text-left hover:bg-[var(--lm-chip)] ${last ? 'rounded-b-14' : ''}`} onClick={onClick}>
      <span className="w-24 flex justify-center shrink-0" aria-hidden>
        <Globe className="w-15 h-15 text-[var(--lm-ink-3)]" />
      </span>
      <span className="flex-1 min-w-0">{children}</span>
      <ChevronRight className="w-14 h-14 text-[var(--lm-ink-3)]" aria-hidden />
    </button>
  );
}
