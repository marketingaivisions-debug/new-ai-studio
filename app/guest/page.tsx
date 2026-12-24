'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, ExternalLink, FolderOpen, Globe, Loader2, Plug, RefreshCw, Rocket, UserCog } from 'lucide-react';
import GuestBar, { useGuestVisit } from '@/components/lovable/GuestBar';
import GuestProjectView from '@/components/lovable/GuestProjectView';
import Logo from '@/components/lovable/Logo';
import ProjectsGallery from '@/components/lovable/ProjectsGallery';
import { SiteStatus } from '@/components/lovable/PublishDialog';
import { describeDevice, timeAgo } from '@/lib/auth/browser';
import { loadGuestAccount, type GuestAccount, type GuestSite, type GuestVisit } from '@/lib/auth/guest';
import { connectorById } from '@/lib/cloud/connectors';
import { hostOf } from '@/lib/cloud/sites-client';
import { formatWhen, TRIAL_STATUS_LABEL, trialTotalText } from '@/lib/trials';

/**
 * A customer's account, opened by a Super Admin as a guest (lib/auth/guest.ts). It shows what the customer sees
 * on their own pages, to look at only. The admin stays signed in as themselves the whole time.
 */

type Tab = 'projects' | 'sites' | 'account';
const TABS: { id: Tab; label: string; icon: typeof Globe }[] = [
  { id: 'projects', label: 'Projects', icon: FolderOpen },
  { id: 'sites', label: 'Sites', icon: Rocket },
  { id: 'account', label: 'Account', icon: UserCog },
];

const STATUS: Record<string, string> = { pending: 'Waiting for approval', approved: 'Approved', suspended: 'Suspended', rejected: 'Not approved' };
const PLAN_STATE: Record<string, string> = { connected: 'Connected', signed_out: 'Signed out', not_installed: 'Not set up', api_key: 'Uses an API key' };
const SIGN_IN: Record<string, string> = {
  login: 'Signed in',
  logout: 'Signed out',
  replaced_other_device: 'Signed in, earlier sign-in logged out',
  signed_out_by_other_device: 'Logged out by a newer sign-in',
  blocked_pending: 'Sign-in blocked: waiting for approval',
  blocked_rejected: 'Sign-in blocked: not approved',
  blocked_suspended: 'Sign-in blocked: suspended',
  signed_out_by_admin: 'Signed out by an admin',
  password_changed: 'Chose their own password',
};

function GuestPage() {
  const state = useGuestVisit();
  const { visit } = state;
  // A project fills the window (its preview and code scroll inside it); the other pages scroll as usual
  const inProject = !!useSearchParams().get('project') && !!visit;

  return (
    <div className={`lm-app flex flex-col ${inProject ? 'h-dvh' : 'min-h-screen'}`}>
      <GuestBar state={state} />
      {visit === undefined ? (
        <div className="flex-1 flex items-center justify-center" role="status" aria-label="Loading">
          <Loader2 className="w-20 h-20 animate-spin" />
        </div>
      ) : visit === null ? (
        <main className="flex-1 flex flex-col items-center justify-center text-center px-20">
          <h1 className="text-[20px] font-semibold">No guest visit is open</h1>
          <p className="mt-6 max-w-[420px] text-[14px] leading-[21px] text-[var(--lm-ink-2)]">
            The visit has ended, or none was started. To look at a customer&apos;s account, open them in User management and choose Open account as a guest.
          </p>
          <Link href="/admin?tab=users" className="lm-btn lm-btn-dark mt-18">
            Go to User management
          </Link>
        </main>
      ) : (
        <Account key={visit.id} visit={visit} />
      )}
    </div>
  );
}

function Account({ visit }: { visit: GuestVisit }) {
  const router = useRouter();
  const params = useSearchParams();
  const projectId = params.get('project');
  const tab = (TABS.find((t) => t.id === params.get('tab'))?.id ?? 'projects') as Tab;
  const [account, setAccount] = useState<GuestAccount | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setAccount(await loadGuestAccount(visit.id));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [visit.id]);
  useEffect(() => void load(), [load]);

  if (projectId) return <GuestProjectView key={projectId} visit={visit.id} projectId={projectId} onBack={() => router.push('/guest')} />;

  const go = (t: Tab) => router.push(t === 'projects' ? '/guest' : `/guest?tab=${t}`);

  return (
    <>
      <header className="h-60 border-b border-[var(--lm-line)] bg-[var(--lm-glass)] px-16 sm:px-20 flex items-center justify-between gap-12">
        <Logo />
        <button className="lm-btn lm-btn-ghost" onClick={load} disabled={loading}>
          <RefreshCw className={`w-14 h-14 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </header>
      <div className="flex-1 flex flex-col md:flex-row">
        <nav aria-label="Account sections" className="md:w-[232px] shrink-0 flex md:flex-col gap-2 p-8 md:p-12 overflow-x-auto border-b md:border-b-0 md:border-r border-[var(--lm-line)] bg-[var(--lm-glass-soft)]">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => go(id)}
              aria-current={tab === id ? 'page' : undefined}
              className={`flex items-center gap-10 h-36 px-12 rounded-8 text-[13px] font-medium whitespace-nowrap ${tab === id ? 'bg-[var(--lm-tab-on)] text-[var(--lm-ink)]' : 'text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)]'}`}
            >
              <Icon className="w-16 h-16" /> {label}
            </button>
          ))}
        </nav>
        <main className="flex-1 min-w-0 px-16 sm:px-32 py-28">
          <div className="max-w-[1120px] mx-auto">
            {error && (
              <p role="alert" className="mb-20 rounded-14 border border-[var(--lm-danger-line)] bg-[var(--lm-danger-bg)] p-14 text-[13px] text-[var(--lm-danger-ink)] flex items-center gap-8">
                <AlertTriangle className="w-16 h-16 shrink-0" /> {error}
              </p>
            )}
            {!account ? (
              !error && <div className="h-[220px] rounded-16 bg-[var(--lm-chip)] animate-pulse" role="status" aria-label="Loading the account" />
            ) : tab === 'projects' ? (
              <ProjectsGallery
                title="All projects"
                browseAll={false}
                initialTab="mine"
                guest={{ projects: account.projects, owner: account.profile.full_name || account.profile.email, onOpen: (id) => router.push(`/guest?project=${id}`) }}
              />
            ) : tab === 'sites' ? (
              <Sites sites={account.sites} />
            ) : (
              <AccountDetails account={account} />
            )}
          </div>
        </main>
      </div>
    </>
  );
}

function Sites({ sites }: { sites: GuestSite[] }) {
  return (
    <>
      <h1 className="text-[24px] font-semibold tracking-[-0.02em]">Sites</h1>
      {!sites.length && <p className="mt-12 text-[14px] text-[var(--lm-ink-2)]">No published sites yet.</p>}
      <div className="mt-20 flex flex-col gap-12">
        {sites.map((s) => {
          const own = s.site_domains.find((d) => d.verified && d.configured);
          const url = s.status === 'offline' ? '' : own ? `https://${own.domain}` : s.production_url || '';
          return (
            <section key={s.id} className="lm-card p-20">
              <div className="flex items-center gap-8 flex-wrap">
                <h2 className="text-[16px] font-semibold break-words min-w-0">{s.name}</h2>
                <SiteStatus site={s} />
              </div>
              {url ? (
                <a href={url} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex items-center gap-6 text-[14px] text-[var(--lm-accent-2)] hover:underline break-all">
                  {hostOf(url)} <ExternalLink className="w-13 h-13 shrink-0" />
                </a>
              ) : (
                <p className="mt-4 text-[13px] text-[var(--lm-ink-3)]">{s.address || 'Not published yet'}</p>
              )}
              <p className="mt-6 flex flex-wrap gap-x-12 gap-y-4 text-[12px] text-[var(--lm-ink-3)]">
                <span>{s.last_deployed_at ? `Published ${timeAgo(s.last_deployed_at)}` : `Created ${timeAgo(s.created_at)}`}</span>
                <span>{s.hosting === 'own' ? 'In their own Vercel account' : 'On the workspace’s hosting'}</span>
                {!!s.connectors.length && (
                  <span className="inline-flex items-center gap-4">
                    <Plug className="w-12 h-12" /> {s.connectors.map((c) => connectorById(c)?.name ?? 'Custom API').join(', ')}
                  </span>
                )}
              </p>
              {!!s.site_domains.length && (
                <ul className="mt-12 text-[13px]">
                  {s.site_domains.map((d) => (
                    <li key={d.domain} className="flex items-center gap-8 py-4">
                      <Globe className="w-14 h-14 shrink-0 text-[var(--lm-ink-3)]" />
                      <span className="break-all">{d.domain}</span>
                      <span className={d.verified && d.configured ? 'text-[var(--lm-ok-ink)]' : 'text-[var(--lm-warn-ink)]'}>
                        {!d.verified ? 'Not verified yet' : !d.configured ? 'DNS not set up yet' : 'Working'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {s.last_error && (s.status === 'error' || s.status === 'offline') && (
                <div className="mt-12">
                  <h3 className="text-[12px] text-[var(--lm-danger-ink)]">Why the last publish failed</h3>
                  <pre className="mt-6 whitespace-pre-wrap break-words font-mono text-[12px] text-[var(--lm-ink-2)] max-h-[240px] overflow-y-auto lm-scroll">{s.last_error}</pre>
                </div>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}

function AccountDetails({ account: { profile: p, trial, logins } }: { account: GuestAccount }) {
  const rows: [string, string][] = [
    ['Name', p.full_name || '—'],
    ['Email', `${p.email}${p.email_verified ? '' : ' (not verified)'}`],
    ['Account', `${STATUS[p.status] ?? p.status}${p.status_reason ? `: ${p.status_reason}` : ''}`],
    ['Member since', formatWhen(p.created_at, false)],
    ['Last sign-in', timeAgo(p.last_login_at)],
    ['Password', p.must_change_password ? 'Temporary, they choose their own at the next sign-in' : 'Their own'],
    [
      'Free trial',
      !trial ? 'None' : `${TRIAL_STATUS_LABEL[trial.status]}, ${trialTotalText(trial)}, ${trial.status === 'active' ? 'ends' : 'ended'} ${formatWhen(trial.ended_at || trial.expires_at)}`,
    ],
    ['Building with AI', p.ai_paused ? `Paused by an admin${p.ai_paused_reason ? `: ${p.ai_paused_reason}` : ''}` : trial?.blocked ? 'Stopped: their free trial has ended' : 'Allowed'],
    ['AI plan', p.ai ? `${PLAN_STATE[p.ai.state] ?? p.ai.state}, checked ${timeAgo(p.ai.checked_at)}${p.ai.last_build_at ? `, last build ${timeAgo(p.ai.last_build_at)}` : ''}` : 'Not connected'],
  ];
  return (
    <>
      <h1 className="text-[24px] font-semibold tracking-[-0.02em]">Account</h1>
      <dl className="lm-card p-20 mt-20 grid grid-cols-1 sm:grid-cols-2 gap-14 text-[13px]">
        {rows.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-[12px] text-[var(--lm-ink-3)]">{label}</dt>
            <dd className="mt-2 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <h2 className="mt-28 text-[15px] font-semibold">Sign-in history</h2>
      {!logins.length ? (
        <p className="mt-8 text-[13px] text-[var(--lm-ink-3)]">No sign-ins yet.</p>
      ) : (
        <ul className="mt-12 lm-card p-0 divide-y divide-[var(--lm-line)] text-[13px]">
          {logins.map((l, i) => (
            <li key={i} className="px-16 py-10">
              <div className="font-medium">{SIGN_IN[l.event] || l.event}</div>
              <div className="text-[12px] text-[var(--lm-ink-3)]">
                {formatWhen(l.created_at)} · {describeDevice(l.user_agent)}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function Page() {
  return (
    <Suspense>
      <GuestPage />
    </Suspense>
  );
}
