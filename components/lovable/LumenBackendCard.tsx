'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Database, ExternalLink, FileText, Inbox, Loader2, Lock, RefreshCw, Shield, ShieldCheck, Trash2, Users } from 'lucide-react';
import { timeAgo } from '@/lib/auth/browser';
import { formatBytes, notifyBackendChanged, ownerCall, useBackendInfo, type AppUserRow } from '@/lib/cloud/backend-client';
import { confirmDialog } from '@/lib/ui/confirm';

type Tab = 'data' | 'users' | 'files';

const KIND_HINT: Record<string, { label: string; icon: React.ReactNode }> = {
  private: { label: 'Private to each visitor', icon: <Lock className="w-12 h-12" /> },
  inbox: { label: 'Inbox: only admins read', icon: <Inbox className="w-12 h-12" /> },
  admin: { label: 'Admins write, anyone reads', icon: <Shield className="w-12 h-12" /> },
  shared: { label: 'Anyone reads and adds', icon: <Users className="w-12 h-12" /> },
};
const kindOf = (c: string) => (c.startsWith('private_') ? 'private' : c.startsWith('inbox_') ? 'inbox' : c.startsWith('admin_') ? 'admin' : 'shared');

/**
 * The app's built-in backend in the Cloud tab: turn it on, then browse its data, the people who
 * signed up to the app, and uploaded files.
 */
export default function LumenBackendCard({
  backendId,
  ownSupabase,
  busy,
  onEnable,
}: {
  backendId: string | null;
  ownSupabase: boolean;
  busy: boolean;
  onEnable: () => void;
}) {
  const { info, error, loading, reload } = useBackendInfo(backendId);
  const [tab, setTab] = useState<Tab>('data');

  if (ownSupabase) {
    return (
      <div className="lm-card p-20">
        <Header />
        <p className="mt-10 text-[13px] text-[var(--lm-ink-2)]">
          This app uses your own Supabase project (below), so Studio Cloud is off. Disconnect Supabase to use Studio Cloud instead.
        </p>
      </div>
    );
  }

  if (!backendId) {
    return (
      <div className="lm-card p-20">
        <Header />
        <p className="mt-10 text-[14px] text-[var(--lm-ink-2)]">
          A database, visitor sign-in and file storage for this app, run by AI Studio. Nothing to set up: it turns on by itself the first time you
          ask AI Studio to build, or you can turn it on now.
        </p>
        <button className="lm-btn lm-btn-dark mt-14" onClick={onEnable} disabled={busy}>
          {busy ? <Loader2 className="w-14 h-14 animate-spin" /> : <Database className="w-14 h-14" />} Turn on Studio Cloud
        </button>
      </div>
    );
  }

  const records = info?.collections.reduce((n, c) => n + Number(c.records), 0) ?? 0;

  return (
    <div className="lm-card p-20">
      <div className="flex items-start justify-between gap-12">
        <Header on />
        <button className="lm-btn lm-btn-ghost lm-icon-btn" onClick={() => reload()} title="Refresh" aria-label="Refresh backend">
          <RefreshCw className={`w-14 h-14 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>
      {error && <div className="mt-10 text-[13px] text-[var(--lm-danger-ink)]">{error}</div>}

      <div className="mt-14 grid grid-cols-3 gap-8">
        <Stat label="Records" value={info ? records.toLocaleString() : null} />
        <Stat label="Signed-up visitors" value={info ? info.users.toLocaleString() : null} />
        <Stat label="Files" value={info ? formatBytes(info.fileBytes) : null} />
      </div>

      <div className="mt-16 lm-seg w-fit">
        <button data-active={tab === 'data'} onClick={() => setTab('data')}>
          <Database className="w-14 h-14" /> Data
        </button>
        <button data-active={tab === 'users'} onClick={() => setTab('users')}>
          <Users className="w-14 h-14" /> Visitors
        </button>
        <button data-active={tab === 'files'} onClick={() => setTab('files')}>
          <FileText className="w-14 h-14" /> Files
        </button>
      </div>

      <div className="mt-12">
        {tab === 'data' && <DataView appId={backendId} collections={info?.collections ?? []} />}
        {tab === 'users' && <UsersView appId={backendId} />}
        {tab === 'files' && <FilesView appId={backendId} />}
      </div>
    </div>
  );
}

function Header({ on }: { on?: boolean }) {
  return (
    <div className="flex items-center gap-12">
      <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center">
        <Database className="w-18 h-18" />
      </div>
      <div>
        <div className="flex items-center gap-8 text-[15px] font-semibold">
          Studio Cloud backend
          <span className={`inline-flex items-center h-22 px-8 rounded-full text-[11px] font-medium ${on ? 'bg-[var(--lm-ok-bg)] text-[var(--lm-ok)]' : 'bg-[var(--lm-chip)] text-[var(--lm-ink-3)]'}`}>
            {on ? 'On' : 'Off'}
          </span>
        </div>
        <div className="text-[13px] text-[var(--lm-ink-2)]">Database, visitor sign-in and file storage, hosted by AI Studio</div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="rounded-12 border border-[var(--lm-line)] px-12 py-10">
      {value === null ? (
        <div className="h-[27px] flex items-center" aria-label={`${label}: loading`}>
          <span className="lm-skeleton w-48 h-16" />
        </div>
      ) : (
        <div className="text-[18px] font-semibold tabular-nums">{value}</div>
      )}
      <div className="text-[12px] text-[var(--lm-ink-3)]">{label}</div>
    </div>
  );
}

function DataView({ appId, collections }: { appId: string; collections: { collection: string; records: number }[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const [rows, setRows] = useState<Record<string, any>[] | null>(null);

  const load = useCallback(async (c: string) => {
    setRows(null);
    try {
      const { items } = await ownerCall<{ items: Record<string, any>[] }>('records', { appId, collection: c, limit: 100 });
      setRows(items);
    } catch (e) {
      toast.error((e as Error).message);
      setRows([]);
    }
  }, [appId]);

  useEffect(() => {
    if (open) load(open);
  }, [open, load]);

  if (!collections.length) {
    return <Empty text="No data yet. When the app saves something (a sign-up, a form, a task), it shows up here." />;
  }

  return (
    <div className="flex flex-col gap-6">
      {collections.map(({ collection, records }) => {
        const kind = KIND_HINT[kindOf(collection)];
        const expanded = open === collection;
        return (
          <div key={collection} className="rounded-12 border border-[var(--lm-line)] overflow-hidden">
            <button className="w-full flex items-center justify-between gap-12 px-12 py-10 hover:bg-[var(--lm-chip)] text-left" onClick={() => setOpen(expanded ? null : collection)} aria-expanded={expanded}>
              <div className="min-w-0">
                <div className="text-[14px] font-medium font-mono truncate">{collection}</div>
                <div className="flex items-center gap-4 text-[12px] text-[var(--lm-ink-3)]">
                  {kind.icon} {kind.label}
                </div>
              </div>
              <span className="text-[13px] text-[var(--lm-ink-2)] shrink-0">{Number(records).toLocaleString()} records</span>
            </button>
            {expanded && (
              <div className="border-t border-[var(--lm-line)] max-h-[360px] overflow-auto lm-scroll">
                {rows === null ? (
                  <div className="p-12 text-[13px] text-[var(--lm-ink-3)] flex items-center gap-6">
                    <Loader2 className="w-14 h-14 animate-spin" /> Loading
                  </div>
                ) : !rows.length ? (
                  <div className="p-12 text-[13px] text-[var(--lm-ink-3)]">Empty</div>
                ) : (
                  rows.map((r) => {
                    const { id, created_at, updated_at, created_by, ...fields } = r;
                    return (
                      <div key={id} className="flex items-start gap-10 px-12 py-8 border-b border-[var(--lm-line)] last:border-0">
                        <pre className="flex-1 min-w-0 text-[12px] font-mono whitespace-pre-wrap break-words text-[var(--lm-ink)]">{JSON.stringify(fields, null, 1).slice(0, 600)}</pre>
                        <div className="shrink-0 text-right">
                          <div className="text-[11px] text-[var(--lm-ink-3)]">{timeAgo(created_at)}</div>
                          <button
                            className="lm-icon-btn rounded-8 text-[var(--lm-ink-3)] hover:text-[var(--lm-danger-ink)] hover:bg-[var(--lm-chip)]"
                            aria-label="Delete record"
                            title="Delete record"
                            onClick={async () => {
                              if (!(await confirmDialog({ title: 'Delete this record?', message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true }))) return;
                              try {
                                await ownerCall('delete_record', { appId, id });
                                setRows((x) => (x ?? []).filter((y) => y.id !== id));
                                notifyBackendChanged();
                              } catch (e) {
                                toast.error((e as Error).message);
                              }
                            }}
                          >
                            <Trash2 className="w-13 h-13" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function UsersView({ appId }: { appId: string }) {
  const [users, setUsers] = useState<AppUserRow[] | null>(null);
  const load = useCallback(async () => {
    try {
      setUsers((await ownerCall<{ users: AppUserRow[] }>('users', { appId })).users);
    } catch (e) {
      toast.error((e as Error).message);
      setUsers([]);
    }
  }, [appId]);
  useEffect(() => {
    load();
  }, [load]);

  if (users === null) return <Empty text="Loading…" />;
  if (!users.length) return <Empty text="Nobody has signed up to this app yet. When you add a sign-up page, accounts appear here; you can make yourself an admin." />;

  return (
    <div className="rounded-12 border border-[var(--lm-line)] divide-y divide-[var(--lm-line)]">
      {users.map((u) => (
        <div key={u.id} className="flex items-center justify-between gap-10 px-12 py-8">
          <div className="min-w-0">
            <div className="text-[14px] font-medium truncate">
              {u.name || u.email}
              {u.is_admin && (
                <span className="ml-6 inline-flex items-center gap-4 h-20 px-6 rounded-full lm-badge text-[11px] font-medium align-middle">
                  <ShieldCheck className="w-11 h-11" /> Admin
                </span>
              )}
            </div>
            <div className="text-[12px] text-[var(--lm-ink-3)] truncate">
              {u.email} · joined {timeAgo(u.created_at)}
            </div>
          </div>
          <div className="flex items-center gap-4 shrink-0">
            <button
              className="lm-btn lm-btn-outline !h-28 !text-[12px]"
              onClick={async () => {
                try {
                  await ownerCall('set_admin', { appId, userId: u.id, admin: !u.is_admin });
                  setUsers((x) => (x ?? []).map((y) => (y.id === u.id ? { ...y, is_admin: !u.is_admin } : y)));
                } catch (e) {
                  toast.error((e as Error).message);
                }
              }}
            >
              {u.is_admin ? 'Remove admin' : 'Make admin'}
            </button>
            <button
              className="lm-icon-btn rounded-8 text-[var(--lm-ink-3)] hover:text-[var(--lm-danger-ink)] hover:bg-[var(--lm-chip)]"
              aria-label={`Delete ${u.email}`}
              title="Delete account"
              onClick={async () => {
                if (!(await confirmDialog({ title: `Delete ${u.email}'s account?`, message: 'Their records in this app stay but no longer belong to anyone. This cannot be undone.', confirmLabel: 'Delete account', danger: true }))) return;
                try {
                  await ownerCall('delete_user', { appId, userId: u.id });
                  setUsers((x) => (x ?? []).filter((y) => y.id !== u.id));
                  notifyBackendChanged();
                } catch (e) {
                  toast.error((e as Error).message);
                }
              }}
            >
              <Trash2 className="w-13 h-13" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function FilesView({ appId }: { appId: string }) {
  const [files, setFiles] = useState<{ name: string; path: string; size: number; type: string; created_at: string; url: string }[] | null>(null);
  const load = useCallback(async () => {
    try {
      setFiles((await ownerCall<{ files: any[] }>('files', { appId })).files);
    } catch (e) {
      toast.error((e as Error).message);
      setFiles([]);
    }
  }, [appId]);
  useEffect(() => {
    load();
  }, [load]);

  if (files === null) return <Empty text="Loading…" />;
  if (!files.length) return <Empty text="No uploaded files yet." />;
  return (
    <div className="rounded-12 border border-[var(--lm-line)] divide-y divide-[var(--lm-line)]">
      {files.map((f) => (
        <div key={f.path} className="flex items-center justify-between gap-10 px-12 py-8">
          <div className="min-w-0">
            <div className="text-[13px] font-medium truncate">{f.name.replace(/^[0-9a-f-]{36}-/, '')}</div>
            <div className="text-[12px] text-[var(--lm-ink-3)]">
              {formatBytes(f.size)} · {timeAgo(f.created_at)}
            </div>
          </div>
          <div className="flex items-center gap-4 shrink-0">
            <a href={f.url} target="_blank" rel="noopener noreferrer" className="lm-icon-btn rounded-8 text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)]" aria-label="Open file">
              <ExternalLink className="w-13 h-13" />
            </a>
            <button
              className="lm-icon-btn rounded-8 text-[var(--lm-ink-3)] hover:text-[var(--lm-danger-ink)] hover:bg-[var(--lm-chip)]"
              aria-label="Delete file"
              onClick={async () => {
                if (!(await confirmDialog({ title: 'Delete this file?', message: 'Links to it stop working. This cannot be undone.', confirmLabel: 'Delete', danger: true }))) return;
                try {
                  await ownerCall('delete_file', { appId, path: f.path });
                  setFiles((x) => (x ?? []).filter((y) => y.path !== f.path));
                  notifyBackendChanged();
                } catch (e) {
                  toast.error((e as Error).message);
                }
              }}
            >
              <Trash2 className="w-13 h-13" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="rounded-12 border border-dashed border-[var(--lm-line-2)] px-14 py-16 text-[13px] text-[var(--lm-ink-2)]">{text}</div>;
}
