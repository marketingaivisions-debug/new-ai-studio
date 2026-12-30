'use client';

import LearnButton from '@/components/lovable/guide/LearnButton';
import { brand } from '@/config/brand';
import { useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { AlertTriangle, Check, CheckCircle2, Copy, ExternalLink, Globe, Loader2, Pencil, PowerOff, RefreshCw, Rocket, Search, Server, Trash2, X } from 'lucide-react';
import { timeAgo } from '@/lib/auth/browser';
import { useDialogFocus } from '@/lib/a11y/useDialogFocus';
import { confirmDialog } from '@/lib/ui/confirm';
import {
  CloudError,
  addressOf,
  cloudCall,
  everPublished,
  hostOf,
  labelOf,
  labelProblem,
  loadMySites,
  primaryUrl,
  slugLabel,
  suffixOfAddress,
  useCloudStatus,
  useSandboxSite,
  type Site,
  type SiteDomain,
} from '@/lib/cloud/sites-client';
import { clearPublishError, startPublish, usePublishRun, useShowsPublish, watchPublish } from '@/lib/cloud/publish-run';
import { ADDRESS_CODES, AddressField, CloudUnreachable, HostingSettings, HostingSetup, type AddressState } from './Hosting';

type Tab = 'publish' | 'domains' | 'hosting';

/** Problems that are settled on the Hosting tab */
const HOSTING_CODES = new Set(['own_host_missing', 'host_auth', 'host_billing', 'not_configured']);

interface Props {
  open: boolean;
  onClose: () => void;
  sandboxId?: string | null;
  defaultName: string;
  /** The app's backend, whose visits and chat the published site gets */
  backendId?: string | null;
  /** Opens the SEO settings, which are in the More area */
  onOpenSeo: () => void;
  initialTab?: Tab;
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="lm-btn lm-btn-ghost !h-28 !px-8 shrink-0"
      title={label || 'Copy'}
      onClick={() => {
        navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        });
      }}
    >
      {done ? <Check className="w-14 h-14 text-[var(--lm-ok)]" /> : <Copy className="w-14 h-14" />}
    </button>
  );
}

export function SiteStatus({ site }: { site: Pick<Site, 'status'> }) {
  const map = {
    live: ['bg-[var(--lm-ok-bg)] text-[var(--lm-ok)]', 'Live'],
    building: ['bg-[var(--lm-warn-bg)] text-[var(--lm-warn)]', 'Publishing…'],
    error: ['bg-[var(--lm-danger-bg)] text-[var(--lm-danger-ink)]', 'Last publish failed'],
    new: ['bg-[var(--lm-chip)] text-[var(--lm-ink-3)]', 'Not published'],
    offline: ['bg-[var(--lm-chip)] text-[var(--lm-ink-2)]', 'Offline'],
  } as const;
  const [cls, label] = map[site.status] ?? map.new;
  return <span className={`inline-flex items-center gap-6 h-24 px-10 rounded-full text-[12px] font-medium shrink-0 ${cls}`}>{label}</span>;
}

export default function PublishDialog({ open, onClose, sandboxId, defaultName, backendId, onOpenSeo, initialTab = 'publish' }: Props) {
  const cloud = useCloudStatus();
  const { site, reload } = useSandboxSite(sandboxId);
  const run = usePublishRun(sandboxId);
  useShowsPublish(open);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [mySites, setMySites] = useState<Site[]>([]);
  const [target, setTarget] = useState<string>('new');
  const [name, setName] = useState(defaultName);
  const [label, setLabel] = useState('');
  const [typed, setTyped] = useState(false);
  const [addr, setAddr] = useState<AddressState>({ ok: true, checking: false });
  const [goingOffline, setGoingOffline] = useState(false);
  const fieldId = useId();

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  const siteId = site?.id ?? null;
  useEffect(() => {
    if (!open) return;
    loadMySites().then(setMySites).catch(() => {});
  }, [open, siteId]);

  const siteName = site?.name ?? null;
  useEffect(() => {
    setName(siteName ?? defaultName);
    setTarget(siteId ?? 'new');
  }, [siteId, siteName, defaultName]);

  // A publish that was under way when the page opened is followed to its end
  const building = site?.status === 'building';
  const again = !!site && everPublished(site);
  useEffect(() => {
    if (sandboxId && siteId && building) watchPublish(sandboxId, siteId, again);
  }, [sandboxId, siteId, building, again]);

  const busy = run.busy;
  const chosen = site ?? mySites.find((s) => s.id === target) ?? null;
  // Until the first publish the address is still open: it starts as the site's, or follows the site's name
  const fresh = !chosen || !everPublished(chosen);
  const chosenId = chosen?.id ?? null;
  const ownAddress = chosen ? chosen.address ?? '' : null;
  useEffect(() => setTyped(false), [sandboxId, chosenId]);
  useEffect(() => {
    if (typed) return;
    const made = ownAddress === null ? slugLabel(name) : labelOf(ownAddress);
    setLabel(labelProblem(made) ? '' : made);
  }, [typed, ownAddress, name]);

  function publish() {
    if (!sandboxId) return;
    void startPublish({ sandboxId, site: chosen, name: name.trim() || chosen?.name || defaultName, address: fresh && label ? label : undefined, backendId });
  }

  async function takeOffline() {
    if (!site) return;
    const ok = await confirmDialog({
      title: 'Unpublish this website?',
      message: `Visitors to ${hostOf(primaryUrl(site)) || 'the site'} will see that it is paused. Its address, domains and settings are kept, and publishing again brings it back.`,
      confirmLabel: 'Unpublish',
      danger: true,
    });
    if (!ok) return;
    setGoingOffline(true);
    try {
      await cloudCall('unpublish', { siteId: site.id });
      toast.success('Your website is unpublished', { description: 'Publish again to bring it back.' });
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setGoingOffline(false);
    }
  }

  const dialogRef = useDialogFocus(open, onClose);
  if (!open) return null;
  const liveUrl = site ? primaryUrl(site) : '';
  const addressError = run.phase === 'error' && ADDRESS_CODES.has(run.code ?? '') ? run.error ?? '' : '';
  // What went wrong now, or, after coming back later, what went wrong the last time
  const before = site?.status === 'error' ? site.last_error || 'The build failed.' : site?.status === 'offline' ? site.last_error : null;
  const failure = run.phase === 'error' && !addressError ? run.error : run.phase === 'idle' ? before : null;
  const suffix = (chosen && suffixOfAddress(chosen.address)) || cloud?.suffix || 'vercel.app';

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-16">
      <div className="absolute inset-0 bg-[var(--lm-scrim)] backdrop-blur-[2px]" onClick={onClose} aria-hidden />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lm-publish-title"
        className="relative w-full max-w-[620px] max-h-[calc(100vh-32px)] overflow-y-auto lm-scroll lm-card !rounded-20 p-24 lm-pop-in"
      >
        <div className="flex items-start justify-between gap-12">
          <div className="min-w-0">
            <div className="flex items-center gap-8">
              <h2 id="lm-publish-title" className="text-[20px] font-semibold tracking-tight">Publish</h2>
              {site && <SiteStatus site={busy ? { status: 'building' } : site} />}
            </div>
            <p className="text-[13px] leading-[19px] text-[var(--lm-ink-2)] mt-2">
              {tab === 'domains'
                ? 'Use an address you own, such as yourbusiness.com. It looks professional and is easier to remember than the free one.'
                : tab === 'hosting'
                  ? 'Hosting keeps your website online. Your team’s hosting is used unless you connect your own Vercel account, so most people can leave this as it is.'
                  : 'Put your app online at an address of its own, so anyone with the link can open it. It takes about a minute, and you can publish again after every change.'}
            </p>
            <LearnButton guide={tab === 'domains' ? 'domains' : tab === 'hosting' ? 'hosting' : 'publish'} className="mt-10" />
          </div>
          <button className="lm-btn lm-btn-ghost lm-icon-btn" onClick={onClose} aria-label="Close publish dialog">
            <X className="w-16 h-16" />
          </button>
        </div>

        {/* Phones: words only, in equal parts, so that all four fit */}
        <div className="lm-seg mt-16 sm-max:!flex sm-max:[&>button]:flex-1 sm-max:[&>button]:!px-4 sm-max:[&>button]:justify-center sm-max:[&_svg]:hidden">
          <button data-active={tab === 'publish'} onClick={() => setTab('publish')}>
            <Rocket className="w-14 h-14" /> Publish
          </button>
          <button data-active={tab === 'domains'} onClick={() => setTab('domains')}>
            <Globe className="w-14 h-14" /> Domains
          </button>
          <button data-active={tab === 'hosting'} onClick={() => setTab('hosting')}>
            <Server className="w-14 h-14" /> Hosting
          </button>
          <button onClick={onOpenSeo}>
            <Search className="w-14 h-14" /> SEO
          </button>
        </div>

        <div className="mt-16">
          {cloud === undefined ? (
            <div className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)] py-24 justify-center">
              <Loader2 className="w-14 h-14 animate-spin" /> Checking Studio Cloud…
            </div>
          ) : cloud === null ? (
            <CloudUnreachable />
          ) : tab === 'hosting' ? (
            <HostingSettings site={site} />
          ) : !cloud.configured ? (
            <HostingSetup canManage={cloud.canManage} onUseOwn={() => setTab('hosting')} />
          ) : tab === 'publish' ? (
            <div className="flex flex-col gap-14">
              {liveUrl && (
                <div className="rounded-14 border border-[var(--lm-line)] p-14">
                  <div className="text-[12px] text-[var(--lm-ink-3)] font-medium">Your app is at</div>
                  <div className="flex items-center gap-6 mt-4 sm-max:flex-wrap">
                    <a href={liveUrl} target="_blank" rel="noopener noreferrer" className="min-w-0 break-words text-[15px] font-semibold hover:underline">
                      {hostOf(liveUrl)}
                    </a>
                    <span className="flex items-center gap-6 shrink-0">
                      <CopyButton text={liveUrl} label="Copy link" />
                      <a className="lm-btn lm-btn-ghost !h-28 !px-8" href={liveUrl} target="_blank" rel="noopener noreferrer" title="Open">
                        <ExternalLink className="w-14 h-14" />
                      </a>
                    </span>
                  </div>
                  {site?.production_url && liveUrl !== site.production_url && (
                    <div className="text-[12px] text-[var(--lm-ink-3)] mt-4">Also at {hostOf(site.production_url)}</div>
                  )}
                  <div className="flex items-center justify-between gap-8 mt-2">
                    <span className="text-[12px] text-[var(--lm-ink-3)]">{site?.last_deployed_at ? `Last published ${timeAgo(site.last_deployed_at)}` : ''}</span>
                    <button className="lm-btn lm-btn-ghost !h-28 !px-8 !text-[12px] shrink-0" onClick={takeOffline} disabled={busy || goingOffline}>
                      {goingOffline ? <Loader2 className="w-14 h-14 animate-spin" /> : <PowerOff className="w-14 h-14" />} Unpublish
                    </button>
                  </div>
                </div>
              )}

              {site?.status === 'offline' && (
                <div className="rounded-14 border border-[var(--lm-line)] bg-[var(--lm-bg)] p-14 text-[13px] text-[var(--lm-ink-2)]">
                  <div className="flex items-center gap-8 text-[14px] font-semibold text-[var(--lm-ink)]">
                    <PowerOff className="w-16 h-16 shrink-0" aria-hidden /> This site is offline
                  </div>
                  <p className="mt-4">
                    {addressOf(site) ? <span className="font-medium">{addressOf(site)}</span> : 'Its address'} is kept for it. Publish to bring it back with your latest changes.
                  </p>
                </div>
              )}

              {!site && mySites.length > 0 && (
                <label className="block">
                  <span className="text-[13px] font-medium">Publish as</span>
                  <select className="lm-input mt-6" value={target} onChange={(e) => setTarget(e.target.value)} disabled={busy}>
                    <option value="new">A new site</option>
                    {mySites.map((s) => (
                      <option key={s.id} value={s.id}>
                        Update {s.name} ({hostOf(primaryUrl(s)) || addressOf(s) || 'not published'})
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="block">
                <span className="text-[13px] font-medium">Site name</span>
                <input className="lm-input mt-6" value={name} maxLength={80} placeholder="Green Leaf Yoga" onChange={(e) => setName(e.target.value)} disabled={busy} />
                <span className="block mt-4 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">Used in your list of sites, and as the page title when your app has none.</span>
              </label>

              {fresh ? (
                <div>
                  <label htmlFor={fieldId} className="text-[13px] font-medium">
                    Website URL
                  </label>
                  <div className="mt-6">
                    <AddressField
                      id={fieldId}
                      value={label}
                      onChange={(l) => {
                        setLabel(l);
                        setTyped(true);
                        if (sandboxId) clearPublishError(sandboxId);
                      }}
                      suffix={suffix}
                      siteId={chosen?.id}
                      disabled={busy}
                      optional
                      autoPick={!typed}
                      error={addressError}
                      onState={setAddr}
                    />
                  </div>
                  <p className="text-[12px] leading-[18px] text-[var(--lm-ink-3)]">This is where people open your app. You can change it later, and connect a domain you own any time.</p>
                </div>
              ) : (
                chosen && (
                  <div className="flex items-center justify-between gap-8 text-[13px]">
                    <span className="min-w-0 break-words">
                      <span className="font-medium">Website URL</span> <span className="text-[var(--lm-ink-2)]">{addressOf(chosen)}</span>
                    </span>
                    {site && (
                      <button className="shrink-0 font-medium text-[var(--lm-brand)] hover:underline" onClick={() => setTab('domains')}>
                        Change
                      </button>
                    )}
                  </div>
                )
              )}

              {(cloud.own || chosen?.hosting === 'own') && (
                <p className="text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
                  {chosen
                    ? chosen.hosting === 'own'
                      ? 'This site is in your own Vercel account.'
                      : 'This site is in the workspace’s hosting.'
                    : `New sites go to your own Vercel account${cloud.own?.name ? ` (${cloud.own.name})` : ''}.`}{' '}
                  <button className="underline underline-offset-2" onClick={() => setTab('hosting')}>
                    See hosting
                  </button>
                </p>
              )}

              {run.note && (
                <p role="status" className="flex gap-6 text-[12px] leading-[18px] text-[var(--lm-warn-ink)]">
                  <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden /> {run.note}
                </p>
              )}

              {busy && (
                <div className="rounded-14 bg-[var(--lm-bg)] border border-[var(--lm-line)] p-14 flex flex-col gap-8">
                  {[
                    ['packaging', 'Packaging your app and SEO'],
                    ['building', 'Building and going live'],
                  ].map(([key, text], i) => {
                    const done = run.phase === 'building' && i === 0;
                    const active = run.phase === key;
                    return (
                      <div key={key} className="flex items-center gap-8 text-[13px]">
                        {done ? (
                          <CheckCircle2 className="w-16 h-16 text-[var(--lm-ok)]" />
                        ) : active ? (
                          <Loader2 className="w-16 h-16 animate-spin text-[var(--lm-ink)]" />
                        ) : (
                          <span className="w-16 h-16 rounded-full border border-[var(--lm-line-2)]" />
                        )}
                        <span className={active ? 'font-medium' : 'text-[var(--lm-ink-2)]'}>{text}</span>
                      </div>
                    );
                  })}
                  <div className="text-[12px] text-[var(--lm-ink-3)]">{run.elapsed}s · usually under a minute. You can close this window; publishing continues.</div>
                </div>
              )}

              {failure && !busy && (
                <div role="alert" className="rounded-14 border border-[var(--lm-danger-line)] bg-[var(--lm-danger-bg)] p-14">
                  <div className="flex items-center gap-8 text-[13px] font-semibold text-[var(--lm-danger-ink)]">
                    <AlertTriangle className="w-16 h-16" /> {run.phase === 'error' ? 'Publishing didn’t finish' : 'The last publish didn’t finish'}
                  </div>
                  <pre className="mt-8 text-[12px] whitespace-pre-wrap break-words font-mono text-[var(--lm-ink-2)] max-h-[180px] overflow-y-auto lm-scroll">{failure}</pre>
                  {HOSTING_CODES.has(run.code ?? '') ? (
                    <button className="lm-btn lm-btn-outline !h-32 mt-8" onClick={() => setTab('hosting')}>
                      <Server className="w-14 h-14" /> Open hosting settings
                    </button>
                  ) : (
                    !run.code && <div className="text-[12px] text-[var(--lm-ink-3)] mt-6">Tip: if this is an error in your app, ask {brand.shortName} in the chat to fix it, then publish again.</div>
                  )}
                </div>
              )}

              {run.phase === 'live' && liveUrl && (
                <div className="flex items-center gap-8 text-[13px] text-[var(--lm-ok)] font-medium">
                  <CheckCircle2 className="w-16 h-16" /> Published. Share the link above.
                </div>
              )}

              <div className="flex items-center justify-between gap-8 pt-4">
                <Link href="/sites" className="text-[13px] text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)]">
                  All my sites →
                </Link>
                <button className="lm-btn lm-btn-accent !h-36 !px-16" onClick={publish} disabled={busy || building || !sandboxId || (fresh && !addr.ok)}>
                  {busy ? <Loader2 className="w-14 h-14 animate-spin" /> : <Rocket className="w-14 h-14" />}
                  {busy ? 'Publishing…' : chosen?.status === 'live' ? 'Publish update' : 'Publish'}
                </button>
              </div>
              {!sandboxId && <div className="text-[12px] text-[var(--lm-ink-3)] text-right -mt-8">Open the app’s preview first.</div>}
            </div>
          ) : (
            <DomainsSection site={site} onChange={reload} />
          )}
        </div>
      </div>
    </div>
  );
}

// ---------- Domains ----------

/** The site's own address, and a way to give it another name */
/** Changes the address of a site. `onSaved` gets what there is to know afterwards, or ''. */
export function AddressForm({ site, onSaved, onCancel }: { site: Site; onSaved: (after: string) => void; onCancel: () => void }) {
  const address = addressOf(site);
  const [label, setLabel] = useState(() => labelOf(address));
  const [state, setState] = useState<AddressState>({ ok: true, checking: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fieldId = useId();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await cloudCall<{ address: string; unchanged?: boolean; needsRepublish?: boolean; note?: string }>('set_address', { siteId: site.id, address: label });
      if (!r.unchanged) toast.success('Address changed', { description: r.address });
      onSaved([r.note, r.needsRepublish ? 'Publish again so search engines and link previews use the new address.' : ''].filter(Boolean).join(' '));
    } catch (err) {
      const code = (err instanceof CloudError && err.code) || '';
      if (ADDRESS_CODES.has(code) || code === 'publish_failed') setError((err as Error).message);
      else toast.error((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save}>
      <label htmlFor={fieldId} className="sr-only">
        New address
      </label>
      <AddressField
        id={fieldId}
        value={label}
        onChange={(l) => {
          setLabel(l);
          setError('');
        }}
        suffix={suffixOfAddress(address) || 'vercel.app'}
        siteId={site.id}
        disabled={busy}
        current={labelOf(address)}
        autoFocus
        error={error}
        onState={setState}
      />
      {site.production_url && address && label !== labelOf(address) && (
        <p className="text-[12px] leading-[18px] text-[var(--lm-warn-ink)]">{address} stops working as soon as you save. Links you shared with it will no longer open.</p>
      )}
      <div className="mt-8 flex gap-8">
        <button type="submit" className="lm-btn lm-btn-dark !h-32" disabled={busy || !state.ok || !label || label === labelOf(address)}>
          {busy ? <Loader2 className="w-14 h-14 animate-spin" /> : <Check className="w-14 h-14" />} Save address
        </button>
        <button type="button" className="lm-btn lm-btn-ghost !h-32" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function AddressCard({ site, onChange }: { site: Site; onChange: () => void }) {
  const address = addressOf(site);
  const live = !!site.production_url;
  const [editing, setEditing] = useState(false);
  const [after, setAfter] = useState('');

  return (
    <div className="rounded-14 border border-[var(--lm-line)] p-14">
      <div className="text-[12px] text-[var(--lm-ink-3)] font-medium">Your address</div>
      {!editing ? (
        <div className="flex items-center gap-6 mt-2 sm-max:flex-wrap">
          <span className={`min-w-0 break-words text-[14px] font-medium ${address ? '' : 'text-[var(--lm-ink-3)]'}`}>{address || 'No address yet'}</span>
          <span className="flex flex-1 items-center gap-6 shrink-0">
            {address && <CopyButton text={`https://${address}`} label="Copy address" />}
            <button
              className="lm-btn lm-btn-ghost !h-28 !px-8 ml-auto shrink-0"
              disabled={site.status === 'building'}
              onClick={() => setEditing(true)}
            >
              <Pencil className="w-14 h-14" /> {address ? 'Change' : 'Choose'}
            </button>
          </span>
        </div>
      ) : (
        <div className="mt-6">
          <AddressForm
            site={site}
            onCancel={() => setEditing(false)}
            onSaved={(said) => {
              setEditing(false);
              setAfter(said);
              onChange();
            }}
          />
        </div>
      )}
      {!editing && !live && (
        <p className="mt-2 text-[12px] text-[var(--lm-ink-3)]">{site.status === 'offline' ? 'The site is offline. Its address is kept for it.' : 'Your app opens here once you publish.'}</p>
      )}
      {after && !editing && (
        <p role="status" className="mt-8 flex gap-6 text-[12px] leading-[18px] text-[var(--lm-warn-ink)]">
          <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden /> {after}
        </p>
      )}
    </div>
  );
}

export function DomainsSection({ site, onChange }: { site: Site | null; onChange: () => void }) {
  const [domain, setDomain] = useState('');
  const [adding, setAdding] = useState(false);
  const cloud = useCloudStatus();
  if (!site) {
    return (
      <div className="rounded-14 border border-[var(--lm-line)] bg-[var(--lm-bg)] p-16 text-[13px] text-[var(--lm-ink-2)]">
        Publish your app first. It gets an address of its own, and then you can connect a domain you own, such as <span className="font-medium">yourbusiness.com</span>.
      </div>
    );
  }
  const live = !!site.production_url;
  const domains = [...(site.site_domains ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at));

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!domain.trim()) return;
    setAdding(true);
    try {
      await cloudCall('add_domain', { siteId: site!.id, domain: domain.trim() });
      setDomain('');
      toast.success('Domain added', { description: 'Add the DNS records below at your domain provider.' });
      onChange();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="flex flex-col gap-14">
      <AddressCard site={site} onChange={onChange} />

      {live ? (
        <div>
          <div className="text-[13px] font-medium">Your own domain</div>
          <form onSubmit={add} className="flex gap-8 mt-6">
            <input
              className="lm-input"
              placeholder="yourdomain.com or app.yourdomain.com"
              aria-label="Domain to connect"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              disabled={adding}
              autoComplete="off"
              spellCheck={false}
            />
            <button className="lm-btn lm-btn-dark !h-38 shrink-0" disabled={adding || !domain.trim()}>
              {adding ? <Loader2 className="w-14 h-14 animate-spin" /> : <Globe className="w-14 h-14" />} Connect
            </button>
          </form>
        </div>
      ) : (
        <p className="text-[13px] text-[var(--lm-ink-2)]">
          {site.status === 'offline' ? 'Publish the site again to connect another domain.' : 'Publish your app first. Then you can connect a domain you own, such as yourbusiness.com.'}
        </p>
      )}

      {domains.length === 0
        ? live && <p className="text-[13px] text-[var(--lm-ink-3)]">No domain connected yet. Type one you own above and press Connect. If you don’t own one, you can buy it from any domain company first.</p>
        : domains.map((d) => <DomainCard key={d.id} site={site} d={d} onChange={onChange} />)}
    </div>
  );
}

function DomainCard({ site, d, onChange }: { site: Site; d: SiteDomain; onChange: () => void }) {
  const [busy, setBusy] = useState<'check' | 'remove' | null>(null);
  const active = d.verified && d.configured;

  async function check() {
    setBusy('check');
    try {
      const r = await cloudCall<{ verified: boolean; configured: boolean }>('check_domain', { siteId: site.id, domain: d.domain });
      if (r.verified && r.configured) toast.success(`${d.domain} is connected`);
      else toast.message('Not connected yet', { description: 'DNS changes can take from a few minutes up to 48 hours.' });
      onChange();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!(await confirmDialog({ title: `Disconnect ${d.domain}?`, message: 'Visitors to that address will no longer see your app.', confirmLabel: 'Disconnect', danger: true }))) return;
    setBusy('remove');
    try {
      await cloudCall('remove_domain', { siteId: site.id, domain: d.domain });
      toast.success(`${d.domain} disconnected`);
      onChange();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="rounded-14 border border-[var(--lm-line)] p-14">
      <div className="flex items-center justify-between gap-8">
        <div className="min-w-0 flex items-center gap-8">
          <a href={`https://${d.domain}`} target="_blank" rel="noopener noreferrer" className="min-w-0 break-words text-[14px] font-semibold hover:underline">
            {d.domain}
          </a>
          <span
            className={`inline-flex items-center h-22 px-8 rounded-full text-[11px] font-medium shrink-0 ${
              active ? 'bg-[var(--lm-ok-bg)] text-[var(--lm-ok)]' : 'bg-[var(--lm-warn-bg)] text-[var(--lm-warn)]'
            }`}
          >
            {active ? 'Active' : !d.verified ? 'Waiting for verification' : 'Waiting for DNS'}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button className="lm-btn lm-btn-ghost !h-28 !px-8" onClick={check} disabled={!!busy} title="Check again">
            {busy === 'check' ? <Loader2 className="w-14 h-14 animate-spin" /> : <RefreshCw className="w-14 h-14" />}
          </button>
          <button className="lm-btn lm-btn-ghost !h-28 !px-8" onClick={remove} disabled={!!busy} title="Disconnect">
            {busy === 'remove' ? <Loader2 className="w-14 h-14 animate-spin" /> : <Trash2 className="w-14 h-14" />}
          </button>
        </div>
      </div>
      {!active && d.records?.length > 0 && (
        <>
          <p className="text-[12px] text-[var(--lm-ink-2)] mt-8">Add these records in your domain provider&apos;s DNS settings, then press check:</p>
          <div className="mt-8 overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="text-left text-[var(--lm-ink-3)]">
                  <th className="font-medium py-4 pr-8">Type</th>
                  <th className="font-medium py-4 pr-8">Name</th>
                  <th className="font-medium py-4 pr-8">Value</th>
                </tr>
              </thead>
              <tbody>
                {d.records.map((r, i) => (
                  <tr key={i} className="border-t border-[var(--lm-line)] align-top">
                    <td className="py-6 pr-8 font-mono">{r.type}</td>
                    <td className="py-6 pr-8 font-mono">{r.name}</td>
                    <td className="py-6 pr-8">
                      <div className="flex items-center gap-2">
                        <span className="font-mono break-all">{r.value}</span>
                        <CopyButton text={r.value} />
                      </div>
                      <div className="text-[11px] text-[var(--lm-ink-3)]">{r.purpose}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {d.checked_at && <div className="text-[11px] text-[var(--lm-ink-3)] mt-6">Checked {timeAgo(d.checked_at)} · HTTPS is set up automatically once DNS works</div>}
    </div>
  );
}
