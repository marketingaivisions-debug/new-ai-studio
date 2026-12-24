'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, Loader2, RefreshCw } from 'lucide-react';
import CodeExplorer from '@/components/lovable/CodeExplorer';
import { guestPreview, loadGuestProject, type GuestProject } from '@/lib/auth/guest';
import { timeAgo } from '@/lib/auth/browser';

type View = 'preview' | 'chat' | 'code';

/** One of the visited customer's projects: its chat, its code and a running preview, to look at only. */
export default function GuestProjectView({ visit, projectId, onBack }: { visit: string; projectId: string; onBack: () => void }) {
  const [project, setProject] = useState<GuestProject | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<View>('preview');
  const [preview, setPreview] = useState<{ url?: string; error?: string }>({});
  const [file, setFile] = useState<string | null>(null);

  const openPreview = useCallback(async () => {
    setPreview({});
    try {
      setPreview({ url: await guestPreview(visit, projectId) });
    } catch (e) {
      setPreview({ error: (e as Error).message });
    }
  }, [visit, projectId]);

  useEffect(() => {
    let alive = true;
    loadGuestProject(visit, projectId)
      .then((p) => {
        if (!alive) return;
        setProject(p);
        const names = Object.keys(p.files);
        setFile(names.find((n) => /^src\/App\.[jt]sx$/.test(n)) ?? names[0] ?? null);
        void openPreview();
      })
      .catch((e) => alive && setError((e as Error).message));
    return () => {
      alive = false;
    };
  }, [visit, projectId, openPreview]);

  const files = useMemo(() => Object.keys(project?.files ?? {}).map((path) => ({ path })), [project]);
  const tabs: { id: View; label: string }[] = [
    { id: 'preview', label: 'Preview' },
    { id: 'chat', label: `Chat (${project?.chat.length ?? 0})` },
    { id: 'code', label: 'Code' },
  ];

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <header className="shrink-0 min-h-52 px-12 sm:px-16 py-8 flex flex-wrap items-center gap-x-12 gap-y-8 border-b border-[var(--lm-line)]">
        <button className="lm-btn lm-btn-ghost" onClick={onBack}>
          <ArrowLeft className="w-14 h-14" /> Projects
        </button>
        <div className="min-w-[200px] flex-1">
          <h1 className="text-[15px] font-semibold truncate">{project?.name ?? 'Opening…'}</h1>
          {project && <p className="text-[12px] text-[var(--lm-ink-3)]">Saved {timeAgo(project.updated_at)}</p>}
        </div>
        <div className="flex gap-4" role="group" aria-label="View">
          {tabs.map((t) => (
            <button key={t.id} aria-pressed={view === t.id} onClick={() => setView(t.id)} className={`h-32 px-12 rounded-8 text-[13px] ${view === t.id ? 'bg-[var(--lm-tab-on)] font-medium' : 'text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)]'}`}>
              {t.label}
            </button>
          ))}
        </div>
      </header>

      {error ? (
        <Note text={error} />
      ) : !project ? (
        <div className="flex-1 flex items-center justify-center" role="status" aria-label="Opening the project">
          <Loader2 className="w-20 h-20 animate-spin" />
        </div>
      ) : (
        <>
          {/* Kept while the other views show, so the app doesn't start again */}
          <div className={`flex-1 min-h-0 flex-col ${view === 'preview' ? 'flex' : 'hidden'}`}>
            <div className="shrink-0 px-16 py-8 flex items-center gap-12 text-[12px] text-[var(--lm-ink-2)] border-b border-[var(--lm-line)]">
              <p className="flex-1">The app runs for real: a form you send or an order you place in it reaches the customer. Only look, unless they know you are testing.</p>
              <button className="lm-btn lm-btn-ghost !h-28" onClick={openPreview} disabled={!preview.url && !preview.error}>
                <RefreshCw className="w-13 h-13" /> Reload
              </button>
            </div>
            {preview.error ? (
              <Note text={preview.error} />
            ) : preview.url ? (
              // The same limits as the builder's preview: the app can't reach AI Studio or the admin's sign-in
              <iframe
                src={preview.url}
                title={`Preview of ${project.name}`}
                className="flex-1 w-full border-none bg-white [color-scheme:normal]"
                sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
              />
            ) : (
              <div className="flex-1 flex items-center justify-center" role="status" aria-label="Preparing the preview">
                <Loader2 className="w-20 h-20 animate-spin" />
              </div>
            )}
          </div>

          {view === 'chat' && (
            <div className="flex-1 min-h-0 overflow-y-auto lm-scroll px-16 py-20">
              <ol className="max-w-[760px] mx-auto flex flex-col gap-12">
                {!project.chat.length && <li className="text-[14px] text-[var(--lm-ink-2)]">No chat is saved with this project.</li>}
                {project.chat.map((m, i) => (
                  <li
                    key={i}
                    className={`rounded-14 px-14 py-10 text-[14px] leading-[21px] ${
                      m.type === 'user' ? 'self-end max-w-[85%] bg-[var(--lm-chip)]' : m.type === 'error' ? 'border border-[var(--lm-danger-line)] bg-[var(--lm-danger-bg)] text-[var(--lm-danger-ink)]' : 'border border-[var(--lm-line)]'
                    }`}
                  >
                    <div className="text-[11px] text-[var(--lm-ink-3)]">
                      {m.type === 'user' ? 'Customer' : m.type === 'error' ? 'Error' : 'AI Studio'} · {new Date(m.at).toLocaleString()}
                    </div>
                    <p className="mt-4 whitespace-pre-wrap break-words">{m.content}</p>
                    {!!m.meta?.appliedFiles?.length && <p className="mt-6 text-[12px] text-[var(--lm-ink-3)] break-words">Changed: {m.meta.appliedFiles.join(', ')}</p>}
                  </li>
                ))}
              </ol>
            </div>
          )}

          {view === 'code' && (
            <div className="flex-1 min-h-0 flex sm-max:flex-col">
              <CodeExplorer files={files} selected={file} onSelect={setFile} />
              <pre tabIndex={0} aria-label={file ? `Code of ${file}` : 'Code'} className="flex-1 min-w-0 min-h-0 overflow-auto lm-scroll p-16 font-mono text-[12px] leading-[19px]">
                {file ? project.files[file] : 'This project has no saved code yet.'}
              </pre>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Note({ text }: { text: string }) {
  return (
    <div role="alert" className="flex-1 flex flex-col items-center justify-center gap-10 text-center px-20 text-[14px] text-[var(--lm-ink-2)]">
      <AlertTriangle className="w-20 h-20 text-[var(--lm-warn-ink)]" /> {text}
    </div>
  );
}
