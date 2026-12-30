'use client';

import { brand } from '@/config/brand';
import { useCallback, useEffect, useState } from 'react';
import { confirmDialog } from '@/lib/ui/confirm';
import {
  CheckCircle2,
  ChevronRight,
  Database,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  Shield,
  ShieldAlert,
  Table2,
  Unplug,
  Users,
} from 'lucide-react';
import {
  projectRef,
  setSupabaseConnection,
  SUPABASE_HEADERS,
  SupabaseConnection,
  useSupabaseConnection,
} from '@/lib/cloud/client-supabase';

interface TableInfo {
  name: string;
  rls: boolean;
  rows: number;
  columns: { name: string; type: string; nullable: boolean }[];
}

interface Status {
  connected: boolean;
  error?: string;
  ref?: string;
  canRunSql?: boolean;
  managementError?: string | null;
  auth?: { signupEnabled: boolean; emailConfirmation: boolean; providers: string[] };
  tables?: TableInfo[] | null;
  users?: number | null;
}

// Always send all three headers explicitly so a draft connection is never mixed with the saved one.
const headersFor = (c: SupabaseConnection) => ({
  [SUPABASE_HEADERS.url]: c.url.trim().replace(/\/$/, ''),
  [SUPABASE_HEADERS.anonKey]: c.anonKey.trim(),
  [SUPABASE_HEADERS.accessToken]: c.accessToken?.trim() || '',
});

async function fetchStatus(c: SupabaseConnection): Promise<Status> {
  try {
    const res = await fetch('/api/cloud/supabase/status', { method: 'POST', headers: headersFor(c) });
    return await res.json();
  } catch {
    return { connected: false, error: 'Could not reach the server' };
  }
}

function Pill({ tone, children }: { tone: 'ok' | 'off' | 'warn'; children: React.ReactNode }) {
  const cls =
    tone === 'ok' ? 'bg-[var(--lm-ok-bg)] text-[var(--lm-ok)]' : tone === 'warn' ? 'bg-[var(--lm-warn-bg)] text-[var(--lm-warn)]' : 'bg-[var(--lm-chip)] text-[var(--lm-ink-3)]';
  return <span className={`inline-flex items-center h-24 px-10 rounded-full text-[12px] font-medium shrink-0 ${cls}`}>{children}</span>;
}

function CardHeader({ icon, title, sub, right }: { icon: React.ReactNode; title: string; sub?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-12">
      <div className="flex items-center gap-12 min-w-0">
        <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">{icon}</div>
        <div className="min-w-0">
          <div className="text-[15px] font-semibold">{title}</div>
          {sub && <div className="text-[13px] text-[var(--lm-ink-2)] truncate">{sub}</div>}
        </div>
      </div>
      {right}
    </div>
  );
}

function ConnectForm({ initial, onConnected, onCancel }: { initial?: SupabaseConnection | null; onConnected: (s: Status) => void; onCancel?: () => void }) {
  const [url, setUrl] = useState(initial?.url || '');
  const [anonKey, setAnonKey] = useState(initial?.anonKey || '');
  const [accessToken, setAccessToken] = useState(initial?.accessToken || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setBusy(true);
    setError('');
    const conn: SupabaseConnection = { url: url.trim().replace(/\/$/, ''), anonKey: anonKey.trim(), accessToken: accessToken.trim() || undefined };
    const status = await fetchStatus(conn);
    setBusy(false);
    if (!status.connected) {
      setError(status.error || 'Could not connect');
      return;
    }
    if (conn.accessToken && status.managementError) {
      setError(`Connected, but the access token did not work: ${status.managementError}`);
      return;
    }
    setSupabaseConnection(conn);
    onConnected(status);
  };

  return (
    <form
      className="mt-16 flex flex-col gap-12"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label className="flex flex-col gap-4">
        <span className="text-[13px] font-medium">Project URL</span>
        <input className="lm-input font-mono" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://abcdefghijklmnopqrst.supabase.co" spellCheck={false} />
        <span className="text-[12px] text-[var(--lm-ink-3)]">The address of your project, on the same page as the key below.</span>
      </label>
      <label className="flex flex-col gap-4">
        <span className="text-[13px] font-medium">Anon / publishable key</span>
        <input className="lm-input font-mono" value={anonKey} onChange={(e) => setAnonKey(e.target.value)} placeholder="eyJhbGci… or sb_publishable_…" spellCheck={false} autoComplete="off" />
        <span className="text-[12px] text-[var(--lm-ink-3)]">Supabase dashboard → Project Settings → API. This key is public and goes into your app. Never paste the service_role key here.</span>
      </label>
      <label className="flex flex-col gap-4">
        <span className="text-[13px] font-medium">
          Access token <span className="font-normal text-[var(--lm-ink-3)]">(optional, recommended)</span>
        </span>
        <input
          className="lm-input font-mono"
          type="password"
          value={accessToken}
          onChange={(e) => setAccessToken(e.target.value)}
          placeholder="sbp_…"
          spellCheck={false}
          autoComplete="off"
        />
        <span className="text-[12px] text-[var(--lm-ink-3)]">
          Lets {brand.shortName} create tables for you and show your data and users. It stays in this browser and is never put into your app.{' '}
          <a className="underline" href="https://supabase.com/dashboard/account/tokens" target="_blank" rel="noopener noreferrer">
            Create one
          </a>
        </span>
      </label>
      {error && <div className="text-[13px] text-[var(--lm-danger-ink)]">{error}</div>}
      <div className="flex items-center gap-8">
        <button className="lm-btn lm-btn-dark !h-36 !px-16" disabled={busy || !url.trim() || !anonKey.trim()}>
          {busy ? <Loader2 className="w-14 h-14 animate-spin" /> : 'Test and connect'}
        </button>
        {onCancel && (
          <button type="button" className="lm-btn lm-btn-ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

export default function SupabaseCloud({ sandboxUrl }: { sandboxUrl?: string }) {
  const conn = useSupabaseConnection();
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [openTable, setOpenTable] = useState<string | null>(null);
  const [sql, setSql] = useState('');
  const [sqlBusy, setSqlBusy] = useState(false);
  const [sqlResult, setSqlResult] = useState<{ ok: boolean; rows?: Record<string, unknown>[]; error?: string; count?: number } | null>(null);

  const refresh = useCallback(async () => {
    if (!conn) return;
    setLoading(true);
    setStatus(await fetchStatus(conn));
    setLoading(false);
  }, [conn]);

  useEffect(() => {
    if (conn) refresh();
    else setStatus(null);
  }, [conn, refresh]);

  const runQuery = async () => {
    if (!conn || !sql.trim()) return;
    setSqlBusy(true);
    try {
      const res = await fetch('/api/cloud/supabase/sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headersFor(conn) },
        body: JSON.stringify({ query: sql }),
      });
      const data = await res.json();
      setSqlResult(data.success ? { ok: true, rows: data.rows, count: data.rowCount } : { ok: false, error: data.error });
      if (data.success) refresh();
    } catch {
      setSqlResult({ ok: false, error: 'Supabase could not be reached. Check your internet connection and try again.' });
    }
    setSqlBusy(false);
  };

  // ---- Not connected ----
  if (!conn || editing) {
    return (
      <div className="lm-card p-20">
        <CardHeader
          icon={<Database className="w-18 h-18" />}
          title={editing ? 'Update Supabase connection' : 'Add a database and login'}
          sub="Connect a Supabase project: Postgres database + user accounts for the apps you build"
        />
        {!editing && (
          <a
            href="https://supabase.com/dashboard/new"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-12 inline-flex items-center gap-4 text-[13px] text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)]"
          >
            No project yet? Create a free one <ExternalLink className="w-12 h-12" />
          </a>
        )}
        <ConnectForm
          initial={editing ? conn : null}
          onConnected={(s) => {
            setStatus(s);
            setEditing(false);
          }}
          onCancel={editing ? () => setEditing(false) : undefined}
        />
      </div>
    );
  }

  const ref = projectRef(conn.url);
  const dash = `https://supabase.com/dashboard/project/${ref}`;
  const tables = status?.tables;

  return (
    <>
      {/* Connection */}
      <div className="lm-card p-20">
        <CardHeader
          icon={<Database className="w-18 h-18" />}
          title="Supabase"
          sub={<span className="font-mono">{ref}</span>}
          right={
            loading ? (
              <Pill tone="off">Checking…</Pill>
            ) : status?.connected ? (
              <Pill tone="ok">Connected</Pill>
            ) : (
              <Pill tone="warn">Problem</Pill>
            )
          }
        />
        {status && !status.connected && <div className="mt-12 text-[13px] text-[var(--lm-danger-ink)]">{status.error}</div>}
        {status?.managementError && <div className="mt-12 text-[13px] text-[var(--lm-warn)]">Access token problem: {status.managementError}</div>}
        <div className="mt-14 flex flex-wrap gap-8">
          <a className="lm-btn lm-btn-outline" href={dash} target="_blank" rel="noopener noreferrer">
            Open dashboard <ExternalLink className="w-12 h-12" />
          </a>
          <button className="lm-btn lm-btn-outline" onClick={refresh} disabled={loading}>
            <RefreshCw className={`w-14 h-14 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
          <button className="lm-btn lm-btn-outline" onClick={() => setEditing(true)}>
            <KeyRound className="w-14 h-14" /> {conn.accessToken ? 'Edit keys' : 'Add access token'}
          </button>
          <button
            className="lm-btn lm-btn-ghost"
            onClick={async () => {
              if (await confirmDialog({ title: `Disconnect Supabase from ${brand.shortName}?`, message: 'Your Supabase project and its data are not changed.', confirmLabel: 'Disconnect' })) setSupabaseConnection(null);
            }}
          >
            <Unplug className="w-14 h-14" /> Disconnect
          </button>
        </div>
      </div>

      {/* Database */}
      <div className="lm-card p-20">
        <CardHeader
          icon={<Table2 className="w-18 h-18" />}
          title="Database"
          sub={tables ? `${tables.length} table${tables.length === 1 ? '' : 's'} in public schema` : 'Postgres'}
          right={
            <a className="lm-btn lm-btn-ghost" href={`${dash}/editor`} target="_blank" rel="noopener noreferrer">
              Table editor <ExternalLink className="w-12 h-12" />
            </a>
          }
        />

        {!conn.accessToken ? (
          <p className="mt-14 text-[13px] text-[var(--lm-ink-2)]">
            Your app can already read and write data. Add an access token to see tables here and let {brand.shortName} create tables automatically.
          </p>
        ) : tables && tables.length === 0 ? (
          <p className="mt-14 text-[13px] text-[var(--lm-ink-2)]">No tables yet. Ask {brand.shortName} for something that saves data, like &quot;let users save notes&quot;.</p>
        ) : tables ? (
          <div className="mt-12 divide-y divide-[var(--lm-line)] border-y border-[var(--lm-line)]">
            {tables.map((t) => (
              <div key={t.name}>
                <button className="w-full flex items-center justify-between gap-8 py-10 text-left" onClick={() => setOpenTable(openTable === t.name ? null : t.name)}>
                  <span className="flex items-center gap-8 min-w-0">
                    <ChevronRight className={`w-14 h-14 transition-transform ${openTable === t.name ? 'rotate-90' : ''}`} />
                    <span className="font-mono text-[13px] truncate">{t.name}</span>
                    <span className="text-[12px] text-[var(--lm-ink-3)]">~{t.rows} rows</span>
                  </span>
                  {t.rls ? (
                    <span className="inline-flex items-center gap-4 text-[12px] text-[var(--lm-ok)]">
                      <Shield className="w-12 h-12" /> RLS on
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-4 text-[12px] text-[var(--lm-danger-ink)]" title="Anyone with the anon key can read and change this table">
                      <ShieldAlert className="w-12 h-12" /> RLS off
                    </span>
                  )}
                </button>
                {openTable === t.name && (
                  <div className="pb-10 pl-22 flex flex-col gap-2">
                    {t.columns.map((c) => (
                      <div key={c.name} className="flex gap-8 text-[12px] font-mono">
                        <span>{c.name}</span>
                        <span className="text-[var(--lm-ink-3)]">
                          {c.type}
                          {c.nullable ? '' : ' not null'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : null}

        {conn.accessToken && (
          <div className="mt-16">
            <div className="text-[13px] font-medium mb-6">Run SQL</div>
            <textarea
              className="lm-input !h-auto min-h-[84px] py-8 font-mono text-[12px] resize-y"
              value={sql}
              onChange={(e) => setSql(e.target.value)}
              placeholder="select * from profiles limit 10;"
              spellCheck={false}
            />
            <div className="mt-8 flex items-center gap-8">
              <button className="lm-btn lm-btn-dark" onClick={runQuery} disabled={sqlBusy || !sql.trim()}>
                {sqlBusy ? <Loader2 className="w-14 h-14 animate-spin" /> : <Play className="w-14 h-14" />} Run
              </button>
              <span className="text-[12px] text-[var(--lm-ink-3)]">Runs on your project as the database owner. Be careful with delete and drop.</span>
            </div>
            {sqlResult && (
              <div className="mt-10">
                {!sqlResult.ok ? (
                  <div className="text-[12px] text-[var(--lm-danger-ink)] font-mono whitespace-pre-wrap">{sqlResult.error}</div>
                ) : sqlResult.rows && sqlResult.rows.length > 0 ? (
                  <div className="overflow-auto max-h-[260px] border border-[var(--lm-line)] rounded-10 lm-scroll">
                    <table className="text-[12px] font-mono w-full">
                      <thead className="bg-[var(--lm-chip)] sticky top-0">
                        <tr>
                          {Object.keys(sqlResult.rows[0]).map((k) => (
                            <th key={k} className="text-left px-8 py-6 font-medium whitespace-nowrap">
                              {k}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sqlResult.rows.map((r, i) => (
                          <tr key={i} className="border-t border-[var(--lm-line)]">
                            {Object.values(r).map((v, j) => (
                              <td key={j} className="px-8 py-6 whitespace-nowrap max-w-[260px] truncate">
                                {v === null ? 'null' : typeof v === 'object' ? JSON.stringify(v) : String(v)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="text-[12px] text-[var(--lm-ok)] flex items-center gap-4">
                    <CheckCircle2 className="w-12 h-12" /> Done{typeof sqlResult.count === 'number' ? ` · ${sqlResult.count} rows` : ''}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Auth */}
      <div className="lm-card p-20">
        <CardHeader
          icon={<Lock className="w-18 h-18" />}
          title="Auth"
          sub="Sign-up and login for your app's users"
          right={
            <a className="lm-btn lm-btn-ghost" href={`${dash}/auth/users`} target="_blank" rel="noopener noreferrer">
              Users <ExternalLink className="w-12 h-12" />
            </a>
          }
        />
        <div className="mt-12 divide-y divide-[var(--lm-line)]">
          <div className="flex items-center justify-between py-10">
            <span className="text-[14px] flex items-center gap-8">
              <Users className="w-14 h-14" /> Registered users
            </span>
            <span className="text-[14px] font-medium">{typeof status?.users === 'number' ? status.users : conn.accessToken ? (loading ? <span className="lm-skeleton w-32 h-14 align-middle" aria-label="Loading" /> : '—') : 'Add access token'}</span>
          </div>
          <div className="flex items-center justify-between py-10">
            <span className="text-[14px]">Email + password sign-up</span>
            {status?.auth ? <Pill tone={status.auth.signupEnabled ? 'ok' : 'off'}>{status.auth.signupEnabled ? 'Enabled' : 'Disabled'}</Pill> : loading ? <span className="lm-skeleton w-56 h-20" aria-label="Loading" /> : <Pill tone="off">—</Pill>}
          </div>
          <div className="flex items-center justify-between py-10">
            <span className="text-[14px]">Email confirmation</span>
            {status?.auth ? <Pill tone={status.auth.emailConfirmation ? 'warn' : 'ok'}>{status.auth.emailConfirmation ? 'Required' : 'Off'}</Pill> : loading ? <span className="lm-skeleton w-56 h-20" aria-label="Loading" /> : <Pill tone="off">—</Pill>}
          </div>
          <div className="flex items-center justify-between py-10">
            <span className="text-[14px]">Social logins</span>
            <span className="text-[13px] text-[var(--lm-ink-2)] capitalize">{status?.auth?.providers.length ? status.auth.providers.join(', ') : 'None'}</span>
          </div>
        </div>
        <p className="mt-12 text-[12px] text-[var(--lm-ink-3)]">
          Confirmation emails link back to your project&apos;s Site URL. While testing, either turn off email confirmation or add{' '}
          {sandboxUrl ? <span className="font-mono">{sandboxUrl}</span> : 'your preview URL'} under{' '}
          <a className="underline" href={`${dash}/auth/url-configuration`} target="_blank" rel="noopener noreferrer">
            Auth → URL Configuration
          </a>
          .
        </p>
      </div>
    </>
  );
}
