'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
  Rocket,
  Search,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import { timeAgo, useLumenProfile } from '@/lib/auth/browser';
import { useDialogFocus } from '@/lib/a11y/useDialogFocus';
import type { SiteSeo } from '@/lib/cloud/seo';
import { confirmDialog } from '@/lib/ui/confirm';
import {
  cloudCall,
  hostOf,
  loadMySites,
  notifySiteChanged,
  primaryUrl,
  publishSandbox,
  rememberSiteForSandbox,
  saveSeo,
  useCloudStatus,
  useSandboxSite,
  type Site,
  type SiteDomain,
} from '@/lib/cloud/sites-client';

type Tab = 'publish' | 'domains' | 'seo';
type Phase = 'idle' | 'packaging' | 'building' | 'live' | 'error';

interface Props {
  open: boolean;
  onClose: () => void;
  sandboxId?: string | null;
  defaultName: string;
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
  } as const;
  const [cls, label] = map[site.status] ?? map.new;
  return <span className={`inline-flex items-center gap-6 h-24 px-10 rounded-full text-[12px] font-medium shrink-0 ${cls}`}>{label}</span>;
}

function NotConfigured() {
  const { profile } = useLumenProfile();
  const staff = profile && profile.role !== 'customer';
  return (
    <div className="rounded-14 border border-[var(--lm-line)] bg-[var(--lm-bg)] p-16 text-[13px] text-[var(--lm-ink-2)]">
      <div className="flex items-center gap-8 text-[14px] font-semibold text-[var(--lm-ink)]">
        <Settings2 className="w-16 h-16" /> Studio Cloud isn&apos;t set up yet
      </div>
      {staff ? (
        <ol className="mt-8 list-decimal pl-18 space-y-4">
          <li>In your hosting account (Vercel, Pro plan), create an access token for the team that will own customer sites.</li>
          <li>
            In Supabase, open the Lumen project, then Edge Functions → Secrets, and add <code className="font-mono">VERCEL_TOKEN</code> and{' '}
            <code className="font-mono">VERCEL_TEAM_ID</code>.
          </li>
          <li>Come back here and publish. Nothing needs to be restarted.</li>
        </ol>
      ) : (
        <p className="mt-6">Publishing will be available once your administrator finishes setting up hosting. Your app keeps working in the preview meanwhile.</p>
      )}
    </div>
  );
}

export default function PublishDialog({ open, onClose, sandboxId, defaultName, initialTab = 'publish' }: Props) {
  const cloud = useCloudStatus();
  const { site, reload, setSite } = useSandboxSite(sandboxId);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [mySites, setMySites] = useState<Site[]>([]);
  const [target, setTarget] = useState<string>('new');
  const [name, setName] = useState(defaultName);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState<number | null>(null);
  const [, tick] = useState(0);
  const cancelled = useRef(false);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    loadMySites().then(setMySites).catch(() => {});
  }, [open, site?.id]);

  useEffect(() => {
    if (site) {
      setName(site.name);
      setTarget(site.id);
      if (phase === 'idle' && site.status === 'building') {
        setPhase('building');
        poll(site.id);
      }
    } else {
      setName(defaultName);
      setTarget('new');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site?.id, defaultName]);

  useEffect(() => {
    if (phase !== 'packaging' && phase !== 'building') return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [phase]);

  useEffect(() => {
    cancelled.current = false;
    return () => {
      cancelled.current = true;
    };
  }, []);

  const busy = phase === 'packaging' || phase === 'building';
  const chosen = site ?? mySites.find((s) => s.id === target) ?? null;

  async function poll(siteId: string) {
    const deadline = Date.now() + 8 * 60_000;
    while (!cancelled.current && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 3000));
      try {
        const s = await cloudCall<{ state: string; url?: string; error?: string }>('deployment_status', { siteId });
        if (s.state === 'live') {
          setPhase('live');
          const fresh = await reload();
          notifySiteChanged();
          toast.success('Your app is live', { description: hostOf(fresh ? primaryUrl(fresh) : s.url) });
          return;
        }
        if (s.state === 'error') {
          setPhase('error');
          setError(s.error || 'The build failed.');
          await reload();
          return;
        }
      } catch (e) {
        /* keep trying: a single failed check is not a failed publish */
        console.warn('[publish] status check failed', e);
      }
    }
    if (!cancelled.current) {
      setPhase('error');
      setError('Publishing is taking longer than expected. Check back on the Sites page in a few minutes.');
    }
  }

  async function publish() {
    if (!sandboxId) return;
    setError(null);
    setPhase('packaging');
    setStarted(Date.now());
    try {
      let current: Site | null = chosen;
      if (!current) {
        const created = await cloudCall<Site>('create_site', { name: name.trim() || defaultName });
        current = { ...created, site_domains: [], site_connectors: [] };
      }
      rememberSiteForSandbox(sandboxId, current.id);
      setSite(current);
      const ga = current.site_connectors?.find((c) => c.connector === 'google_analytics')?.public_values?.VITE_GA_MEASUREMENT_ID;
      const siteUrl = primaryUrl(current) || `https://${current.slug}.vercel.app`;
      await publishSandbox({ siteId: current.id, name: name.trim() || current.name, seo: current.seo || {}, siteUrl, gaId: ga });
      setPhase('building');
      await poll(current.id);
    } catch (e) {
      setPhase('error');
      setError((e as Error).message);
    }
  }

  const dialogRef = useDialogFocus(open, busy ? undefined : onClose);
  if (!open) return null;
  const liveUrl = site ? primaryUrl(site) : '';
  const elapsed = started ? Math.round((Date.now() - started) / 1000) : 0;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-16">
      <div className="absolute inset-0 bg-[var(--lm-scrim)] backdrop-blur-[2px]" onClick={busy ? undefined : onClose} aria-hidden />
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
              {site && <SiteStatus site={phase === 'building' || phase === 'packaging' ? { status: 'building' } : site} />}
            </div>
            <p className="text-[13px] text-[var(--lm-ink-2)] mt-2">Put your app online with a link you can share, then add your own domain.</p>
          </div>
          <button className="lm-btn lm-btn-ghost lm-icon-btn" onClick={onClose} aria-label="Close publish dialog">
            <X className="w-16 h-16" />
          </button>
        </div>

        <div className="lm-seg mt-16">
          <button data-active={tab === 'publish'} onClick={() => setTab('publish')}>
            <Rocket className="w-14 h-14" /> Publish
          </button>
          <button data-active={tab === 'domains'} onClick={() => setTab('domains')}>
            <Globe className="w-14 h-14" /> Domains
          </button>
          <button data-active={tab === 'seo'} onClick={() => setTab('seo')}>
            <Search className="w-14 h-14" /> SEO
          </button>
        </div>

        <div className="mt-16">
          {cloud === undefined ? (
            <div className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)] py-24 justify-center">
              <Loader2 className="w-14 h-14 animate-spin" /> Checking Studio Cloud…
            </div>
          ) : !cloud?.configured ? (
            <NotConfigured />
          ) : tab === 'publish' ? (
            <div className="flex flex-col gap-14">
              {liveUrl && (
                <div className="rounded-14 border border-[var(--lm-line)] p-14">
                  <div className="text-[12px] text-[var(--lm-ink-3)] font-medium">Your app is at</div>
                  <div className="flex items-center gap-6 mt-4">
                    <a href={liveUrl} target="_blank" rel="noopener noreferrer" className="text-[15px] font-semibold truncate hover:underline">
                      {hostOf(liveUrl)}
                    </a>
                    <CopyButton text={liveUrl} label="Copy link" />
                    <a className="lm-btn lm-btn-ghost !h-28 !px-8" href={liveUrl} target="_blank" rel="noopener noreferrer" title="Open">
                      <ExternalLink className="w-14 h-14" />
                    </a>
                  </div>
                  {site?.production_url && liveUrl !== site.production_url && (
                    <div className="text-[12px] text-[var(--lm-ink-3)] mt-4">Also at {hostOf(site.production_url)}</div>
                  )}
                  {site?.last_deployed_at && <div className="text-[12px] text-[var(--lm-ink-3)] mt-2">Last published {timeAgo(site.last_deployed_at)}</div>}
                </div>
              )}

              {!site && mySites.length > 0 && (
                <label className="block">
                  <span className="text-[13px] font-medium">Publish as</span>
                  <select className="lm-input mt-6" value={target} onChange={(e) => setTarget(e.target.value)} disabled={busy}>
                    <option value="new">A new site</option>
                    {mySites.map((s) => (
                      <option key={s.id} value={s.id}>
                        Update {s.name} ({hostOf(primaryUrl(s)) || 'not published'})
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="block">
                <span className="text-[13px] font-medium">Site name</span>
                <input className="lm-input mt-6" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} disabled={busy} />
                {!chosen && <span className="text-[12px] text-[var(--lm-ink-3)] mt-4 block">You get a free temporary address based on this name. Add your own domain any time.</span>}
              </label>

              {busy && (
                <div className="rounded-14 bg-[var(--lm-bg)] border border-[var(--lm-line)] p-14 flex flex-col gap-8">
                  {[
                    ['packaging', 'Packaging your app and SEO'],
                    ['building', 'Building and going live'],
                  ].map(([key, label], i) => {
                    const done = phase === 'building' && i === 0;
                    const active = phase === key;
                    return (
                      <div key={key} className="flex items-center gap-8 text-[13px]">
                        {done ? (
                          <CheckCircle2 className="w-16 h-16 text-[var(--lm-ok)]" />
                        ) : active ? (
                          <Loader2 className="w-16 h-16 animate-spin text-[var(--lm-ink)]" />
                        ) : (
                          <span className="w-16 h-16 rounded-full border border-[var(--lm-line-2)]" />
                        )}
                        <span className={active ? 'font-medium' : 'text-[var(--lm-ink-2)]'}>{label}</span>
                      </div>
                    );
                  })}
                  <div className="text-[12px] text-[var(--lm-ink-3)]">{elapsed}s · usually under a minute. You can close this window; publishing continues.</div>
                </div>
              )}

              {phase === 'error' && error && (
                <div className="rounded-14 border border-[var(--lm-danger-line)] bg-[var(--lm-danger-bg)] p-14">
                  <div className="flex items-center gap-8 text-[13px] font-semibold text-[var(--lm-danger-ink)]">
                    <AlertTriangle className="w-16 h-16" /> Publishing didn&apos;t finish
                  </div>
                  <pre className="mt-8 text-[12px] whitespace-pre-wrap break-words font-mono text-[var(--lm-ink-2)] max-h-[180px] overflow-y-auto lm-scroll">{error}</pre>
                  <div className="text-[12px] text-[var(--lm-ink-3)] mt-6">Tip: ask AI Studio in the chat to fix the build error above, then publish again.</div>
                </div>
              )}

              {phase === 'live' && (
                <div className="flex items-center gap-8 text-[13px] text-[var(--lm-ok)] font-medium">
                  <CheckCircle2 className="w-16 h-16" /> Published. Share the link above.
                </div>
              )}

              <div className="flex items-center justify-between gap-8 pt-4">
                <Link href="/sites" className="text-[13px] text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)]">
                  All my sites →
                </Link>
                <button className="lm-btn lm-btn-accent !h-36 !px-16" onClick={publish} disabled={busy || !sandboxId}>
                  {busy ? <Loader2 className="w-14 h-14 animate-spin" /> : <Rocket className="w-14 h-14" />}
                  {busy ? 'Publishing…' : chosen?.status === 'live' || chosen?.production_url ? 'Publish update' : 'Publish'}
                </button>
              </div>
              {!sandboxId && <div className="text-[12px] text-[var(--lm-ink-3)] text-right -mt-8">Build something first.</div>}
            </div>
          ) : tab === 'domains' ? (
            <DomainsSection site={site} onChange={reload} />
          ) : (
            <SeoSection site={site} onSaved={reload} />
          )}
        </div>
      </div>
    </div>
  );
}

// ---------- Domains ----------

export function DomainsSection({ site, onChange }: { site: Site | null; onChange: () => void }) {
  const [domain, setDomain] = useState('');
  const [adding, setAdding] = useState(false);
  if (!site?.production_url) {
    return (
      <div className="rounded-14 border border-[var(--lm-line)] bg-[var(--lm-bg)] p-16 text-[13px] text-[var(--lm-ink-2)]">
        Publish your app first. Then you can connect a domain you own, such as <span className="font-medium">yourbusiness.com</span>.
      </div>
    );
  }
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
      <div className="rounded-14 border border-[var(--lm-line)] p-14">
        <div className="text-[12px] text-[var(--lm-ink-3)] font-medium">Free address</div>
        <div className="flex items-center gap-6 mt-2">
          <span className="text-[14px] font-medium truncate">{hostOf(site.production_url)}</span>
          <CopyButton text={site.production_url} />
        </div>
      </div>

      <form onSubmit={add} className="flex gap-8">
        <input
          className="lm-input"
          placeholder="yourdomain.com or app.yourdomain.com"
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

      {domains.length === 0 ? (
        <p className="text-[13px] text-[var(--lm-ink-3)]">No custom domains yet. You need to own the domain; buy one from any domain provider.</p>
      ) : (
        domains.map((d) => <DomainCard key={d.id} site={site} d={d} onChange={onChange} />)
      )}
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
          <a href={`https://${d.domain}`} target="_blank" rel="noopener noreferrer" className="text-[14px] font-semibold truncate hover:underline">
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

// ---------- SEO ----------

export function SeoSection({ site, onSaved }: { site: Site | null; onSaved: () => void }) {
  const [seo, setSeo] = useState<SiteSeo>(site?.seo ?? {});
  const [saving, setSaving] = useState(false);
  useEffect(() => setSeo(site?.seo ?? {}), [site?.id, site?.seo]);
  const url = site ? primaryUrl(site) : '';
  const dirty = useMemo(() => JSON.stringify(seo) !== JSON.stringify(site?.seo ?? {}), [seo, site?.seo]);

  if (!site) {
    return (
      <div className="rounded-14 border border-[var(--lm-line)] bg-[var(--lm-bg)] p-16 text-[13px] text-[var(--lm-ink-2)]">
        Publish once to create your site, then set how it appears in Google and when shared.
      </div>
    );
  }

  const set = (k: keyof SiteSeo, v: string | boolean) => setSeo((s) => ({ ...s, [k]: v }));

  async function save() {
    setSaving(true);
    try {
      await saveSeo(site!.id, seo);
      toast.success('SEO saved', { description: 'It goes live the next time you publish.' });
      onSaved();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-12">
      <div className="rounded-14 border border-[var(--lm-line)] p-14">
        <div className="text-[11px] text-[var(--lm-ink-3)] font-medium mb-6">Search preview</div>
        <div className="text-[12px] lm-serp-url truncate">{hostOf(url) || 'your-site.vercel.app'}</div>
        <div className="text-[17px] lm-serp-title leading-tight truncate">{seo.title || site.name}</div>
        <div className="text-[13px] lm-serp-url line-clamp-2">{seo.description || 'Add a description to tell people what your site is about.'}</div>
      </div>

      <label className="block">
        <span className="text-[13px] font-medium">Page title</span>
        <input className="lm-input mt-6" maxLength={70} value={seo.title ?? ''} onChange={(e) => set('title', e.target.value)} placeholder={site.name} />
        <span className="text-[11px] text-[var(--lm-ink-3)]">{(seo.title ?? '').length}/60 recommended</span>
      </label>
      <label className="block">
        <span className="text-[13px] font-medium">Description</span>
        <textarea
          className="lm-input mt-6 !h-[84px] py-8 resize-none"
          maxLength={300}
          value={seo.description ?? ''}
          onChange={(e) => set('description', e.target.value)}
          placeholder="One or two sentences about your site"
        />
        <span className="text-[11px] text-[var(--lm-ink-3)]">{(seo.description ?? '').length}/160 recommended</span>
      </label>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-12">
        <label className="block">
          <span className="text-[13px] font-medium">Share image URL</span>
          <input className="lm-input mt-6" value={seo.image ?? ''} onChange={(e) => set('image', e.target.value)} placeholder="https://… (1200×630)" />
        </label>
        <label className="block">
          <span className="text-[13px] font-medium">Favicon</span>
          <input className="lm-input mt-6" value={seo.favicon ?? ''} onChange={(e) => set('favicon', e.target.value)} placeholder="/favicon.png or https://…" />
        </label>
        <label className="block">
          <span className="text-[13px] font-medium">Language</span>
          <input className="lm-input mt-6" value={seo.language ?? ''} onChange={(e) => set('language', e.target.value)} placeholder="en" maxLength={5} />
        </label>
        <label className="flex items-center gap-8 mt-24 text-[13px]">
          <input type="checkbox" checked={!!seo.noindex} onChange={(e) => set('noindex', e.target.checked)} />
          Hide from search engines
        </label>
      </div>
      <p className="text-[12px] text-[var(--lm-ink-3)]">
        Every publish also adds social sharing cards, a canonical link, <span className="font-mono">robots.txt</span> and <span className="font-mono">sitemap.xml</span>.
      </p>
      <div className="flex justify-end">
        <button className="lm-btn lm-btn-dark !h-36 !px-16" onClick={save} disabled={saving || !dirty}>
          {saving && <Loader2 className="w-14 h-14 animate-spin" />} Save SEO
        </button>
      </div>
    </div>
  );
}
