'use client';

import LearnButton from '@/components/lovable/guide/LearnButton';
import { brand } from '@/config/brand';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { AlertTriangle, ArrowLeft, ExternalLink, Globe, Loader2, Plug, PowerOff, Rocket, Search, Trash2 } from 'lucide-react';
import Logo from '@/components/lovable/Logo';
import AccountMenu from '@/components/lovable/AccountMenu';
import { CopyButton, DomainsSection, SiteStatus } from '@/components/lovable/PublishDialog';
import { SeoSection } from '@/components/lovable/SeoSettings';
import { connectorById } from '@/lib/cloud/connectors';
import { timeAgo } from '@/lib/auth/browser';
import { addressOf, cloudCall, hostOf, loadMySites, primaryUrl, type Site } from '@/lib/cloud/sites-client';
import { confirmDialog } from '@/lib/ui/confirm';

export default function SitesPage() {
  const [sites, setSites] = useState<Site[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<{ id: string; tab: 'domains' | 'seo' } | null>(null);

  const load = useCallback(() => {
    loadMySites()
      .then((s) => {
        setSites(s);
        setError('');
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  useEffect(() => {
    load();
    window.addEventListener('lumen-site-change', load);
    return () => window.removeEventListener('lumen-site-change', load);
  }, [load]);

  // Sites still building: ask the host for news until they finish
  useEffect(() => {
    const building = (sites ?? []).filter((s) => s.status === 'building');
    if (!building.length) return;
    const t = setTimeout(async () => {
      await Promise.all(building.map((s) => cloudCall('deployment_status', { siteId: s.id }).catch(() => null)));
      load();
    }, 4000);
    return () => clearTimeout(t);
  }, [sites, load]);

  return (
    <div className="lm-app min-h-screen relative overflow-x-clip">
      <div className="lm-sky lm-sky-soft" aria-hidden />
      <header className="h-60 border-b border-[var(--lm-line)] bg-[var(--lm-glass)] backdrop-blur sticky top-0 z-30">
        <div className="max-w-[1200px] mx-auto h-full px-16 sm:px-20 flex items-center justify-between">
          <Logo />
          <div className="flex items-center gap-6">
            <Link href="/" className="lm-btn lm-btn-ghost">
              <ArrowLeft className="w-14 h-14" />
              <span className="hidden sm:inline">Back to workspace</span>
            </Link>
            <AccountMenu />
          </div>
        </div>
      </header>

      <main className="relative z-10 max-w-[880px] mx-auto px-16 sm:px-20 py-32">
        <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.02em]">My sites</h1>
        <p className="mt-4 text-[13px] text-[var(--lm-ink-2)]">
          The apps you put online, each at its own address. Connect your own domain, change how a site looks in Google, or take it offline. To publish changes
          or bring a site back, open the project in the builder and press Publish.
        </p>
        <LearnButton guide="sites" className="mt-12" />

        {error && (
          <div className="mt-20 rounded-14 border border-[var(--lm-danger-line)] bg-[var(--lm-danger-bg)] p-14 text-[13px] text-[var(--lm-danger-ink)] flex items-center gap-8">
            <AlertTriangle className="w-16 h-16" /> {error}
          </div>
        )}

        {sites === null && !error ? (
          <div className="mt-20 flex flex-col gap-12">
            {[0, 1].map((i) => (
              <div key={i} className="h-[112px] rounded-20 bg-[var(--lm-chip)] animate-pulse" />
            ))}
          </div>
        ) : sites && sites.length === 0 ? (
          <div className="lm-card p-32 mt-20 text-center">
            <Rocket className="w-28 h-28 mx-auto text-[var(--lm-ink-3)]" />
            <div className="text-[15px] font-semibold mt-10">No published sites yet</div>
            <p className="text-[13px] text-[var(--lm-ink-2)] mt-4">When you publish an app, it shows here with its address and settings. Build one first, then press Publish at the top right of the builder.</p>
            <Link href="/" className="lm-btn lm-btn-accent mt-16 inline-flex">
              Start building
            </Link>
          </div>
        ) : (
          <div className="mt-20 flex flex-col gap-12">
            {(sites ?? []).map((s) => (
              <SiteCard key={s.id} site={s} open={open?.id === s.id ? open.tab : null} onOpen={(tab) => setOpen(tab ? { id: s.id, tab } : null)} onChange={load} />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

function SiteCard({
  site,
  open,
  onOpen,
  onChange,
}: {
  site: Site;
  open: 'domains' | 'seo' | null;
  onOpen: (tab: 'domains' | 'seo' | null) => void;
  onChange: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [goingOffline, setGoingOffline] = useState(false);
  const url = primaryUrl(site);
  const address = addressOf(site);
  const own = site.hosting === 'own';
  const domains = site.site_domains ?? [];
  const connectors = site.site_connectors ?? [];

  async function remove() {
    if (
      !(await confirmDialog({
        title: `Delete "${site.name}"?`,
        message: "The site goes offline, its addresses stop working and its connector keys are removed. This can't be undone. Your project in the builder is not affected.",
        confirmLabel: "Delete site",
        danger: true,
      }))
    )
      return;
    setDeleting(true);
    try {
      const r = await cloudCall<{ left?: boolean }>('delete_site', { siteId: site.id });
      if (r.left) {
        toast.success(`${site.name} removed from ${brand.shortName}`, {
          description: 'It is still in your Vercel account, which isn’t connected here any more. Delete the project there too to take it offline.',
          duration: 12000,
        });
      } else {
        toast.success(`${site.name} deleted`);
      }
      onChange();
    } catch (e) {
      toast.error((e as Error).message);
      setDeleting(false);
    }
  }

  async function takeOffline() {
    const ok = await confirmDialog({
      title: `Unpublish "${site.name}"?`,
      message: `Visitors to ${hostOf(url) || 'the site'} will see that it is paused. Its address, domains and settings are kept. To bring it back, open the project in the builder and press Publish.`,
      confirmLabel: 'Unpublish',
      danger: true,
    });
    if (!ok) return;
    setGoingOffline(true);
    try {
      await cloudCall('unpublish', { siteId: site.id });
      toast.success(`${site.name} is offline`);
      onChange();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setGoingOffline(false);
    }
  }

  return (
    <section className="lm-card p-20">
      <div className="flex items-start justify-between gap-12">
        <div className="min-w-0">
          <div className="flex items-center gap-8 flex-wrap">
            <h2 className="text-[16px] font-semibold truncate">{site.name}</h2>
            <SiteStatus site={site} />
            {own && (
              <span className="inline-flex items-center h-24 px-10 rounded-full text-[12px] font-medium shrink-0 bg-[var(--lm-chip)] text-[var(--lm-ink-2)]" title="This site is hosted in your own Vercel account">
                Your Vercel account
              </span>
            )}
          </div>
          {url ? (
            <div className="flex items-center gap-4 mt-4 sm-max:flex-wrap">
              <a href={url} target="_blank" rel="noopener noreferrer" className="min-w-0 break-words text-[14px] text-[var(--lm-accent-2)] hover:underline">
                {hostOf(url)}
              </a>
              <span className="flex items-center gap-4 shrink-0">
                <CopyButton text={url} label="Copy link" />
                <a className="lm-btn lm-btn-ghost !h-28 !px-8" href={url} target="_blank" rel="noopener noreferrer" title="Open">
                  <ExternalLink className="w-14 h-14" />
                </a>
              </span>
            </div>
          ) : address ? (
            <div className="text-[13px] text-[var(--lm-ink-3)] mt-4 break-words">
              <span className="text-[var(--lm-ink-2)]">{address}</span> · {site.status === 'offline' ? 'offline, its address is kept' : site.status === 'building' ? 'going online' : 'not published yet'}
            </div>
          ) : (
            <div className="text-[13px] text-[var(--lm-ink-3)] mt-4">Not published yet</div>
          )}
          <div className="flex items-center gap-12 flex-wrap text-[12px] text-[var(--lm-ink-3)] mt-6">
            <span>{site.last_deployed_at ? `Published ${timeAgo(site.last_deployed_at)}` : `Created ${timeAgo(site.created_at)}`}</span>
            <span className="inline-flex items-center gap-4">
              <Globe className="w-12 h-12" /> {domains.length} domain{domains.length === 1 ? '' : 's'}
            </span>
            <span className="inline-flex items-center gap-4" title={connectors.map((c) => connectorById(c.connector)?.name ?? 'Custom API').join(', ')}>
              <Plug className="w-12 h-12" /> {connectors.length} connector{connectors.length === 1 ? '' : 's'}
            </span>
          </div>
        </div>
        <button className="lm-btn lm-btn-ghost lm-icon-btn shrink-0" onClick={remove} disabled={deleting} title="Delete site" aria-label="Delete site">
          {deleting ? <Loader2 className="w-14 h-14 animate-spin" /> : <Trash2 className="w-14 h-14" />}
        </button>
      </div>

      {(site.status === 'error' || site.status === 'offline') && site.last_error && (
        <details className="mt-10 text-[12px]">
          <summary className="cursor-pointer text-[var(--lm-danger-ink)]">Why the last publish failed</summary>
          <pre className="mt-6 whitespace-pre-wrap break-words font-mono text-[var(--lm-ink-2)] max-h-[180px] overflow-y-auto lm-scroll">{site.last_error}</pre>
        </details>
      )}

      <div className="flex gap-6 mt-14">
        <button className="lm-btn lm-btn-outline" data-active={open === 'domains'} onClick={() => onOpen(open === 'domains' ? null : 'domains')}>
          <Globe className="w-14 h-14" /> Domains
        </button>
        <button className="lm-btn lm-btn-outline" onClick={() => onOpen(open === 'seo' ? null : 'seo')}>
          <Search className="w-14 h-14" /> SEO
        </button>
        {url && site.status !== 'building' && (
          <button className="lm-btn lm-btn-ghost ml-auto" onClick={takeOffline} disabled={goingOffline || deleting}>
            {goingOffline ? <Loader2 className="w-14 h-14 animate-spin" /> : <PowerOff className="w-14 h-14" />} Unpublish
          </button>
        )}
      </div>

      {open && (
        <div className="mt-14 pt-14 border-t border-[var(--lm-line)]">
          {open === 'domains' ? <DomainsSection site={site} onChange={onChange} /> : <SeoSection site={site} onSaved={onChange} />}
        </div>
      )}
    </section>
  );
}
