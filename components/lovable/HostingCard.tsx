'use client';

import { brand } from '@/config/brand';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, Check, Globe, Loader2, RefreshCw, Server, Trash2 } from 'lucide-react';
import { ErrorNote } from '@/components/auth/AuthUI';
import { timeAgo } from '@/lib/auth/browser';
import { cloudCall, refreshCloudStatus } from '@/lib/cloud/sites-client';
import { confirmDialog } from '@/lib/ui/confirm';
import { ConnectHostingForm } from './Hosting';
import { CopyButton } from './PublishDialog';

/** What the lumen-cloud function tells admins who manage settings (host_admin_status) */
interface HostingStatus {
  connected: boolean;
  /** The token comes from the function's own secrets, not from this page */
  fromSecrets: boolean;
  name: string;
  hint: string;
  /** Whether the host accepted the token just now. Null when nothing is connected. */
  working: boolean | null;
  problem: string;
  /** Sites that live in the workspace's hosting account */
  sites: number;
  /** What follows the name in a new site's address */
  suffix: string;
  /** The workspace's own domain for site addresses, when one was asked for */
  domain: { name: string; ok: boolean; problem: string; checkedAt: string | null; record: { type: string; name: string; full: string; value: string } } | null;
}

/**
 * Hosting for the whole workspace: one Vercel account that everyone's published apps go to, and,
 * if wanted, the workspace's own domain so each app gets name.yourdomain.com. The token is checked
 * by the server, kept encrypted there, and never comes back to this page.
 */
export default function HostingCard() {
  const [status, setStatus] = useState<HostingStatus | null>(null);
  const [loadError, setLoadError] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState<'remove' | 'domain' | 'check' | null>(null);
  const [domainInput, setDomainInput] = useState('');
  const [domainError, setDomainError] = useState('');
  const ref = useRef<HTMLElement>(null);
  const domainId = useId();

  const load = useCallback(async () => {
    try {
      setStatus(await cloudCall<HostingStatus>('host_admin_status'));
      setLoadError('');
    } catch (e) {
      setLoadError((e as Error).message || 'Couldn’t load the hosting settings.');
    }
  }, []);

  useEffect(() => {
    load();
    // Links from the Publish panel point here
    if (window.location.hash === '#hosting') ref.current?.scrollIntoView({ block: 'start' });
  }, [load]);

  async function disconnect() {
    const n = status?.sites ?? 0;
    const ok = await confirmDialog({
      title: 'Disconnect the workspace’s hosting?',
      message:
        (n
          ? `${n} ${n === 1 ? 'site is' : 'sites are'} hosted there. ${n === 1 ? 'It stays' : 'They stay'} online, but nobody can update, rename or delete ${n === 1 ? 'it' : 'them'} from ${brand.shortName} until hosting is connected again. `
          : '') + 'After this, people can only publish to their own Vercel account. To stop the token working everywhere, also delete it in Vercel.',
      confirmLabel: 'Disconnect',
      danger: true,
    });
    if (!ok) return;
    setBusy('remove');
    try {
      await cloudCall('host_disconnect', { scope: 'workspace' });
      refreshCloudStatus();
      setReplacing(false);
      toast.success('Workspace hosting disconnected');
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function saveDomain(e: React.FormEvent) {
    e.preventDefault();
    const value = domainInput.trim();
    if (!value) return;
    setDomainError('');
    setBusy('domain');
    try {
      const s = await cloudCall<HostingStatus>('host_set_base', { domain: value });
      setStatus(s);
      setDomainInput('');
      refreshCloudStatus();
      if (s.domain?.ok) toast.success(`New sites now get an address on ${s.domain.name}`);
      else toast.success('Domain saved', { description: 'Add the DNS record shown below at your domain provider.' });
    } catch (err) {
      setDomainError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function checkDomain() {
    setBusy('check');
    try {
      const s = await cloudCall<HostingStatus>('host_check_base');
      setStatus(s);
      refreshCloudStatus();
      if (s.domain?.ok) toast.success(`${s.domain.name} works`, { description: 'New sites get an address on it.' });
      else toast.message('Not working yet', { description: 'DNS changes can take from a few minutes up to 48 hours.' });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function removeDomain() {
    if (!status?.domain) return;
    const ok = await confirmDialog({
      title: `Stop using ${status.domain.name}?`,
      message: 'New sites get a vercel.app address again. Sites that already have an address on this domain keep it for as long as its DNS record stays.',
      confirmLabel: 'Stop using it',
      danger: true,
    });
    if (!ok) return;
    setBusy('domain');
    try {
      setStatus(await cloudCall<HostingStatus>('host_set_base', { domain: null }));
      refreshCloudStatus();
      toast.success('Domain removed');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const broken = status?.connected && status.working === false;
  const showForm = !!status && (!status.connected || replacing);
  const warn = 'mt-10 flex gap-6 text-[12px] leading-[18px] text-[var(--lm-warn-ink)]';
  const chip = 'inline-flex items-center h-22 px-8 rounded-full text-[12px] font-medium';
  const good = 'bg-[var(--lm-ok-bg)] text-[var(--lm-ok-ink)]';
  const waiting = 'bg-[var(--lm-warn-bg)] text-[var(--lm-warn-ink)]';

  return (
    <section ref={ref} id="hosting" className="lm-card p-20 mt-16 scroll-mt-80" aria-labelledby="set-hosting">
      <div className="flex items-start gap-12">
        <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">
          <Server className="w-18 h-18" aria-hidden />
        </div>
        <div className="min-w-0">
          <h2 id="set-hosting" className="text-[15px] font-semibold">
            Hosting for published apps
          </h2>
          <p className="mt-4 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">
            Connect one Vercel account for your workspace. When someone presses Publish, their app goes online there at an address of its own. People
            who prefer it can publish to their own Vercel account instead.
          </p>
        </div>
      </div>

      {loadError && (
        <div className="mt-14">
          <ErrorNote>{loadError}</ErrorNote>
        </div>
      )}
      {!status && !loadError && (
        <p className="mt-14 flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)]">
          <Loader2 className="w-14 h-14 animate-spin" aria-hidden /> Loading…
        </p>
      )}

      {status?.connected && (
        <div className="mt-14 rounded-12 border border-[var(--lm-line)] p-12 text-[13px]">
          <div className="flex flex-wrap items-center gap-8">
            <span className={`${chip} ${broken ? waiting : good}`}>{broken ? 'Needs attention' : 'Connected'}</span>
            <span className="font-medium truncate">{status.name || 'Vercel account'}</span>
            <span className="text-[var(--lm-ink-3)]">{status.fromSecrets ? 'Token from the server’s own settings' : status.hint ? `Token ending in ${status.hint.replace(/^•+/, '')}` : ''}</span>
          </div>
          <p className="mt-8 text-[var(--lm-ink-2)]">
            {status.sites === 0 ? 'No sites are hosted there yet.' : `${status.sites} ${status.sites === 1 ? 'site is' : 'sites are'} hosted there.`} New sites get an address like{' '}
            <span className="font-medium">my-app.{status.suffix}</span>.
          </p>
          {broken && (
            <p role="alert" className={warn}>
              <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
              <span>{status.problem || 'The host didn’t accept the token.'} Until this is fixed, nobody can publish to the workspace’s hosting.</span>
            </p>
          )}
          {status.fromSecrets && (
            <p className="mt-8 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
              This token was set outside {brand.shortName} (VERCEL_TOKEN in the function’s secrets). Connect one here to manage it from this page.
            </p>
          )}
          {!replacing && (
            <div className="mt-12 flex flex-wrap gap-8">
              <button className="lm-btn lm-btn-outline !h-32" disabled={!!busy} onClick={() => setReplacing(true)}>
                <RefreshCw className="w-14 h-14" /> {status.fromSecrets ? 'Connect a token here' : 'Replace token'}
              </button>
              {!status.fromSecrets && (
                <button className="lm-btn lm-btn-ghost !h-32 !text-[var(--lm-danger-ink)]" disabled={!!busy} onClick={disconnect}>
                  {busy === 'remove' ? <Loader2 className="w-14 h-14 animate-spin" /> : <Trash2 className="w-14 h-14" />} Disconnect
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {showForm && (
        <div className="mt-14">
          <ConnectHostingForm
            scope="workspace"
            replacing={!!status?.connected}
            onCancel={status?.connected ? () => setReplacing(false) : undefined}
            onDone={(a) => {
              setReplacing(false);
              toast.success('Workspace hosting connected', { description: a.name || undefined });
              load();
            }}
          />
        </div>
      )}

      {status?.connected && (
        <div className="mt-16 pt-16 border-t border-[var(--lm-line)]">
          <h3 className="flex items-center gap-8 text-[14px] font-semibold">
            <Globe className="w-16 h-16" aria-hidden /> Your own domain for site addresses
          </h3>
          <p className="mt-4 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">
            Optional. With a domain of yours, each app gets an address like <span className="font-medium">my-app.yourdomain.com</span> instead of a vercel.app one. Use
            a domain, or a part of one such as sites.yourdomain.com, that isn’t used for anything else. Safest is a domain where nobody signs in to anything of
            yours, because the apps on it are made by different people.
          </p>

          {status.domain ? (
            <div className="mt-12 rounded-12 border border-[var(--lm-line)] p-12 text-[13px]">
              <div className="flex flex-wrap items-center gap-8">
                <span className={`${chip} ${status.domain.ok ? good : waiting}`}>{status.domain.ok ? 'Working' : 'Waiting for DNS'}</span>
                <span className="font-medium truncate">{status.domain.name}</span>
                {status.domain.checkedAt && <span className="text-[12px] text-[var(--lm-ink-3)]">Checked {timeAgo(status.domain.checkedAt)}</span>}
              </div>
              <p className="mt-8 text-[var(--lm-ink-2)]">
                {status.domain.ok
                  ? 'New sites get an address on this domain. Keep this record at your domain provider:'
                  : 'Add this one record at your domain provider (where the domain was bought). It makes every name on the domain open the right app. Until it is seen, new sites get a vercel.app address.'}
              </p>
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
                    <tr className="border-t border-[var(--lm-line)] align-middle">
                      <td className="py-6 pr-8 font-mono">{status.domain.record.type}</td>
                      <td className="py-6 pr-8">
                        <div className="flex items-center gap-2">
                          <span className="font-mono break-all">{status.domain.record.name}</span>
                          <CopyButton text={status.domain.record.name} label="Copy name" />
                        </div>
                      </td>
                      <td className="py-6 pr-8">
                        <div className="flex items-center gap-2">
                          <span className="font-mono break-all">{status.domain.record.value}</span>
                          <CopyButton text={status.domain.record.value} label="Copy value" />
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="mt-4 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
                Some providers want the full name instead: {status.domain.record.full}. DNS changes can take from a few minutes up to 48 hours.
              </p>
              {status.domain.problem && (
                <p role="alert" className={warn}>
                  <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
                  <span>{status.domain.problem}</span>
                </p>
              )}
              <div className="mt-12 flex flex-wrap gap-8">
                <button className="lm-btn lm-btn-outline !h-32" disabled={!!busy} onClick={checkDomain}>
                  {busy === 'check' ? <Loader2 className="w-14 h-14 animate-spin" /> : <RefreshCw className="w-14 h-14" />} Check again
                </button>
                <button className="lm-btn lm-btn-ghost !h-32 !text-[var(--lm-danger-ink)]" disabled={!!busy} onClick={removeDomain}>
                  <Trash2 className="w-14 h-14" /> Stop using this domain
                </button>
              </div>
            </div>
          ) : (
            <form className="mt-12" onSubmit={saveDomain}>
              <label htmlFor={domainId} className="text-[13px] font-medium">
                Domain
              </label>
              <div className="mt-6 flex flex-col sm:flex-row gap-8">
                <input
                  id={domainId}
                  className="lm-input sm:flex-1 min-w-0"
                  placeholder="sites.yourdomain.com"
                  value={domainInput}
                  onChange={(e) => {
                    setDomainInput(e.target.value);
                    setDomainError('');
                  }}
                  disabled={busy === 'domain'}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-invalid={!!domainError}
                />
                <button type="submit" className="lm-btn lm-btn-dark" disabled={!!busy || !domainInput.trim()}>
                  {busy === 'domain' ? <Loader2 className="w-14 h-14 animate-spin" /> : <Check className="w-14 h-14" />} Use this domain
                </button>
              </div>
              {domainError && (
                <p role="alert" className="mt-6 text-[12px] text-[var(--lm-danger-ink)]">
                  {domainError}
                </p>
              )}
            </form>
          )}
        </div>
      )}

      <p className="mt-14 flex gap-6 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
        <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
        <span>Vercel’s free Hobby plan is only for personal or non-commercial use. For customers’ sites, use an account on a paid plan. Vercel bills that account for what the sites use.</span>
      </p>
    </section>
  );
}
