'use client';

import { brand } from '@/config/brand';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, ChevronRight, Download, ExternalLink, GitBranch, Github, RefreshCw } from 'lucide-react';
import { BackendError, ownerCall, useComposioReady } from '@/lib/cloud/backend-client';
import { dateTime, useOwner, type GitLink, type GitStatus, type GitSync } from '@/lib/cloud/more-client';
import { timeAgo } from '@/lib/auth/browser';
import { confirmDialog } from '@/lib/ui/confirm';
import { AppsNotice, useConnections } from './connections';
import { useMore } from './context';
import { Card, ErrorNote, Field, Loading, Modal, Note, Page, Pill, Spinner, Switch, SwitchRow } from './ui';

const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;
/** GitHub allows letters, digits, dots, dashes and underscores in a repository's name */
const repoName = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60);

const Mark = () => (
  // GitHub's mark is drawn for a light background, so its tile stays light in the dark look
  <span className="w-44 h-44 rounded-12 bg-white text-[#111318] flex items-center justify-center shrink-0" aria-hidden>
    <Github className="w-24 h-24" />
  </span>
);

/** More › Git */
export default function GitPage() {
  const { projectId, projectName, save, reopen, download, building } = useMore();
  const ready = useComposioReady();
  const { connections, connecting, connect } = useConnections(ready === true);
  const { data, error, loading, reload, setData } = useOwner<GitStatus>('git_status', ready ? { projectId } : null);
  const [creating, setCreating] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [conflicts, setConflicts] = useState<string[] | null>(null);

  // Signed in to GitHub (or out) since the page was opened: ask again
  const signedIn = connections?.find((c) => c.toolkit === 'github')?.status;
  const before = useRef(signedIn);
  useEffect(() => {
    if (before.current !== undefined && before.current !== signedIn) reload();
    before.current = signedIn;
  }, [signedIn, reload]);

  // The AI changed the app while this page was open, and the change was sent by itself
  useEffect(() => {
    window.addEventListener('lumen-git-change', reload);
    return () => window.removeEventListener('lumen-git-change', reload);
  }, [reload]);

  const expired = signedIn === 'EXPIRED' || signedIn === 'FAILED' || signedIn === 'INACTIVE';
  const link = data?.link ?? null;

  const finished = async (r: GitSync) => {
    setData((d) => ({ ...d, link: r.link, behind: false, missing: false }));
    if (r.received) await reopen();
    const done = [r.sent ? `${files(r.sent)} sent` : '', r.received ? `${files(r.received)} received` : ''].filter(Boolean).join(', ');
    const left = r.skipped.length ? `${files(r.skipped.length)} left out, because ${r.skipped.length === 1 ? 'it is' : 'they are'} not text: ${r.skipped.slice(0, 3).join(', ')}${r.skipped.length > 3 ? '…' : ''}` : '';
    toast.success(done ? 'Synced with GitHub' : 'Already the same', { description: [done && `${done}.`, left].filter(Boolean).join(' ') || 'Nothing changed here or on GitHub.' });
  };

  const sync = async (keep?: 'mine' | 'theirs') => {
    setSyncing(true);
    try {
      const id = await save();
      if (!id) throw new Error('The project could not be saved, so nothing was synced.');
      const r = await ownerCall<GitSync>('git_sync', { projectId: id, ...(keep ? { keep } : {}) });
      if (r.conflicts.length) return setConflicts(r.conflicts);
      setConflicts(null);
      await finished(r);
    } catch (e) {
      setConflicts(null);
      toast.error((e as Error).message);
      reload();
    } finally {
      setSyncing(false);
    }
  };

  const setAuto = async (autoSync: boolean) => {
    const set = (on: boolean) => setData((d) => ({ ...d, link: d.link && { ...d.link, autoSync: on } }));
    set(autoSync);
    try {
      await ownerCall('git_settings', { projectId, autoSync });
    } catch (e) {
      set(!autoSync);
      toast.error((e as Error).message);
    }
  };

  const leave = async () => {
    if (
      !(await confirmDialog({
        title: `Stop syncing with ${link!.repo}?`,
        message: 'The repository stays on GitHub with all its files. Connecting this project again later makes a new repository.',
        confirmLabel: 'Disconnect',
        danger: true,
      }))
    )
      return;
    try {
      await ownerCall('git_disconnect', { projectId });
      setData((d) => ({ ...d, link: null, behind: false, missing: false }));
      toast.success('Disconnected from the repository');
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <Page title="Git" guide="git" sub="Keep a copy of your code on GitHub, the place where developers store and share their work. You get a full history outside this app, and others can work with you on it.">
      <p className="text-[13px] leading-[20px] text-[var(--lm-ink-2)]">
        Sync works both ways. Each change {brand.shortName} makes is sent to your repository, and commits made on GitHub come in here when you press Sync now. So you can also work in your own editor, or together with your team.
      </p>

      {ready === false ? (
        <AppsNotice />
      ) : !data && error ? (
        <ErrorNote text={error} onRetry={reload} />
      ) : !data ? (
        <Card>
          <Loading label="Loading Git" rows={2} />
        </Card>
      ) : link ? (
        <Linked
          link={link}
          status={data}
          busy={syncing}
          building={building}
          checking={loading}
          connecting={connecting === 'github'}
          onSync={() => sync()}
          onAuto={setAuto}
          onConnect={() => connect('github')}
          onLeave={leave}
        />
      ) : (
        <>
          <section className="lm-card min-w-0">
            <button
              type="button"
              className="group w-full flex items-center gap-14 p-18 text-left rounded-[inherit] disabled:cursor-default"
              disabled={connecting === 'github'}
              onClick={() => (data.connected ? setCreating(true) : connect('github'))}
            >
              <Mark />
              <span className="flex-1 min-w-0">
                <span className="block text-[14px] font-semibold">GitHub</span>
                <span className="block mt-2 text-[13px] leading-[19px] text-[var(--lm-ink-2)]">
                  {connecting === 'github'
                    ? 'Finish signing in, in the window that opened'
                    : data.connected
                      ? `Signed in${data.account ? ` as ${data.account}` : ''}. Choose a name for the repository.`
                      : expired
                        ? 'Your sign-in to GitHub has ended. Sign in again to go on.'
                        : 'Sync with your personal account'}
                </span>
              </span>
              {connecting === 'github' ? <Spinner className="w-16 h-16" /> : <ChevronRight className="w-16 h-16 shrink-0 text-[var(--lm-ink-3)] group-hover:text-[var(--lm-ink)]" aria-hidden />}
            </button>
          </section>
          <Note>Connecting makes a new repository for this project. Bringing in a repository you already have isn’t possible.</Note>
        </>
      )}

      <Card
        title="Download codebase"
        sub="Get this project’s source code as a ZIP file. No repository needed."
        right={
          <button type="button" className="lm-btn lm-btn-outline" onClick={download}>
            <Download className="w-14 h-14" /> Download
          </button>
        }
      />

      {creating && (
        <CreateDialog
          account={data?.account ?? null}
          name={repoName(projectName) || 'my-app'}
          save={save}
          onClose={() => setCreating(false)}
          onDone={(r) => {
            setCreating(false);
            if (r) finished(r).then(() => reload());
            else reload();
          }}
        />
      )}

      <Modal
        open={!!conflicts}
        onClose={() => !syncing && setConflicts(null)}
        title={conflicts?.length === 1 ? 'A file changed in both places' : 'Some files changed in both places'}
        sub={`Since the last sync, ${conflicts?.length === 1 ? 'this file was' : 'these files were'} changed here and on GitHub. Which version should stay? All other changes are synced as usual.`}
        footer={
          <>
            <button type="button" className="lm-btn lm-btn-outline" disabled={syncing} onClick={() => sync('theirs')}>
              Use GitHub’s version
            </button>
            <button type="button" className="lm-btn lm-btn-dark" disabled={syncing} onClick={() => sync('mine')}>
              {syncing && <Spinner />} Keep the version here
            </button>
          </>
        }
      >
        <ul className="max-h-[240px] overflow-y-auto lm-scroll rounded-12 border border-[var(--lm-line)] px-14 py-10 flex flex-col gap-4">
          {conflicts?.map((p) => (
            <li key={p} className="font-mono text-[12px] leading-[18px] break-all">
              {p}
            </li>
          ))}
        </ul>
        <p className="mt-10 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">The other version isn’t lost on GitHub: every commit stays in the repository’s history. A version that is only here is replaced.</p>
      </Modal>
    </Page>
  );
}

function Linked({
  link,
  status,
  busy,
  building,
  checking,
  connecting,
  onSync,
  onAuto,
  onConnect,
  onLeave,
}: {
  link: GitLink;
  status: GitStatus;
  busy: boolean;
  building: boolean;
  checking: boolean;
  connecting: boolean;
  onSync: () => void;
  onAuto: (on: boolean) => void;
  onConnect: () => void;
  onLeave: () => void;
}) {
  const state = !status.connected
    ? { tone: 'bad' as const, text: 'Signed out' }
    : status.missing
      ? { tone: 'bad' as const, text: 'Not found' }
      : link.lastError
        ? { tone: 'warn' as const, text: 'Needs attention' }
        : status.behind
          ? { tone: 'warn' as const, text: 'New on GitHub' }
          : { tone: 'ok' as const, text: 'In sync' };
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-14">
        <Mark />
        <div className="flex-1 min-w-[200px]">
          <div className="flex flex-wrap items-center gap-8">
            <a href={link.url} target="_blank" rel="noopener noreferrer" className="text-[14px] font-semibold hover:underline underline-offset-2 inline-flex items-center gap-6 min-w-0">
              <span className="truncate">{link.repo}</span> <ExternalLink className="w-12 h-12 shrink-0 text-[var(--lm-ink-3)]" aria-label="opens GitHub" />
            </a>
            <Pill tone={state.tone}>{state.text}</Pill>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-10 gap-y-2 text-[12px] text-[var(--lm-ink-3)]">
            <span className="inline-flex items-center gap-4">
              <GitBranch className="w-12 h-12" aria-hidden /> {link.branch}
            </span>
            <span>{link.private ? 'Private' : 'Public'}</span>
            <span title={link.lastSyncedAt ? dateTime(link.lastSyncedAt) : undefined}>{link.lastSyncedAt ? `Synced ${timeAgo(link.lastSyncedAt)}` : 'Not synced yet'}</span>
          </div>
        </div>
        {status.connected ? (
          <button type="button" className="lm-btn lm-btn-dark" disabled={busy || building || status.missing} onClick={onSync}>
            <RefreshCw className={`w-14 h-14 ${busy || checking ? 'animate-spin' : ''}`} /> {busy ? 'Syncing…' : 'Sync now'}
          </button>
        ) : (
          <button type="button" className="lm-btn lm-btn-dark" disabled={connecting} onClick={onConnect}>
            {connecting ? <Spinner /> : <Github className="w-14 h-14" />} Sign in to GitHub
          </button>
        )}
      </div>

      {busy ? null : building ? (
        <p className="mt-12 text-[12px] text-[var(--lm-ink-3)]">You can sync as soon as your app is open and no change is being made.</p>
      ) : !status.connected ? (
        <Problem>Your sign-in to GitHub has ended, so nothing is synced until you sign in again.</Problem>
      ) : status.missing ? (
        <Problem>This repository isn’t on GitHub any more. It was deleted, or its name changed. Disconnect it to make a new one.</Problem>
      ) : link.lastError ? (
        <Problem>{link.lastError.replace(/\.?$/, '.')} Press Sync now to go on.</Problem>
      ) : status.behind ? (
        <p className="mt-12 text-[13px] text-[var(--lm-ink-2)]">GitHub has commits that aren’t here yet. Press Sync now to bring them in.</p>
      ) : null}

      <div className="mt-14 border-t border-[var(--lm-line)]">
        <SwitchRow title="Send changes by itself" hint={`After each change ${brand.shortName} makes to your app. With this off, changes wait for Sync now.`} on={link.autoSync} onChange={onAuto} />
      </div>
      <div className="pt-12 border-t border-[var(--lm-line)] flex flex-wrap items-center justify-between gap-10">
        <span className="text-[12px] text-[var(--lm-ink-3)]">{status.account ? `Signed in to GitHub as ${status.account}` : ''}</span>
        <button type="button" className="lm-btn lm-btn-danger !h-28 !text-[12px]" disabled={busy} onClick={onLeave}>
          Disconnect
        </button>
      </div>
    </Card>
  );
}

const Problem = ({ children }: { children: React.ReactNode }) => (
  <p className="mt-12 flex items-start gap-8 text-[13px] leading-[19px] text-[var(--lm-warn-ink)]">
    <AlertTriangle className="w-14 h-14 mt-3 shrink-0" aria-hidden /> <span>{children}</span>
  </p>
);

function CreateDialog({ account, name: suggested, save, onClose, onDone }: { account: string | null; name: string; save: () => Promise<string | null>; onClose: () => void; /** null: the repository exists, but the first sync didn't finish */ onDone: (r: GitSync | null) => void }) {
  const [name, setName] = useState(suggested);
  const [isPrivate, setPrivate] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const clean = name.trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const id = await save();
      if (!id) throw new Error('There is nothing to send yet. Build your app first, then connect it.');
      onDone(await ownerCall<GitSync>('git_create', { projectId: id, name: clean, private: isPrivate }));
    } catch (err) {
      const code = (err as BackendError).code;
      // The repository may have been made before this went wrong: show the page as it is now
      if (code && !['name_taken', 'not_connected', 'github_refused'].includes(code)) {
        toast.error((err as Error).message);
        return onDone(null);
      }
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={() => !busy && onClose()} title="Create a repository" sub={`${brand.shortName} makes it in your GitHub account and sends this project’s code to it.`}>
      <form onSubmit={create} className="flex flex-col gap-16">
        <Field label="Repository name" tip="A repository is a folder on GitHub that holds your project and remembers every change." error={error} hint={`github.com/${account ?? 'you'}/${clean || '…'}`}>
          <input className="lm-input" autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} autoCapitalize="off" />
        </Field>
        <div className="flex items-center justify-between gap-16">
          <div>
            <div className="text-[13px] font-medium">Private</div>
            <div className="mt-2 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">{isPrivate ? 'Only you, and people you invite on GitHub, can see the code.' : 'Everyone on the internet can see the code.'}</div>
          </div>
          <Switch on={isPrivate} onChange={setPrivate} label="Private repository" />
        </div>
        <div className="flex justify-end gap-8">
          <button type="button" className="lm-btn lm-btn-outline" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="lm-btn lm-btn-dark" disabled={busy || !clean}>
            {busy && <Spinner />} {busy ? 'Sending your code…' : 'Create repository'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
