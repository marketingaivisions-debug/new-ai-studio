'use client';

import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { ChevronLeft, ChevronRight, Copy, ExternalLink, File, FileAudio, FileText, FileVideo, Folder, Info, Plus, Shield, Trash2, Upload } from 'lucide-react';
import { formatBytes, notifyBackendChanged, ownerCall } from '@/lib/cloud/backend-client';
import { dateTime, num, useOwner, useSettled, type Bucket, type StoredFile } from '@/lib/cloud/more-client';
import { confirmDialog } from '@/lib/ui/confirm';
import { RulesCard, useCloudGate } from './cloud';
import { useMore } from './context';
import { Card, Empty, ErrorNote, Field, Loading, Modal, Note, Page, Pill, RefreshButton, SearchBox, Spinner, SwitchRow, Table, TableTools, TD, TH } from './ui';

interface Answer {
  uploadBytes: number;
  uploadMost: number;
  buckets: Bucket[];
}

// What the storage service takes (the function checks it again)
const ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,image/avif,application/pdf,text/plain,text/csv,application/json,audio/mpeg,audio/wav,video/mp4,video/webm';
const filesOf = (n: number) => `${num(n)} ${n === 1 ? 'file' : 'files'}`;

/** More › Cloud › Storage: the buckets, one bucket's files, and who may open them */
export default function StoragePage() {
  const { view, backendId } = useMore();
  const gate = useCloudGate('Pictures and documents people upload to your app are kept here.');
  const state = useOwner<Answer>('buckets', gate ? null : { appId: backendId }, view);
  if (gate) {
    return (
      <Page title="Storage" guide="storage" sub="The pictures, PDFs and other files of your app. They are sorted into buckets, which are folders with their own rules about who may open what is inside.">
        {gate}
      </Page>
    );
  }
  if (view === 'rules') return <Rules state={state} />;
  if (view.startsWith('b:')) return <BucketView key={view} name={view.slice(2)} state={state} />;
  return <Buckets state={state} />;
}

type State = ReturnType<typeof useOwner<Answer>>;

// ---------------------------------------------------------------- all buckets

function Buckets({ state }: { state: State }) {
  const { go } = useMore();
  const { data, error, reload, setData } = state;
  const [adding, setAdding] = useState(false);
  return (
    <Page
      title="Storage"
      guide="storage"
      sub="The pictures, PDFs and other files of your app. They are sorted into buckets, which are folders with their own rules about who may open what is inside."
      actions={
        <>
          <button type="button" className="lm-btn lm-btn-outline" onClick={() => go('storage', 'rules')}>
            <Shield className="w-14 h-14" /> Access rules
          </button>
          <button type="button" className="lm-btn lm-btn-dark" onClick={() => setAdding(true)}>
            <Plus className="w-14 h-14" /> New bucket
          </button>
        </>
      }
    >
      {error && <ErrorNote text={error} onRetry={reload} />}
      {!data ? (
        !error && (
          <Card>
            <Loading label="Loading buckets" />
          </Card>
        )
      ) : (
        <>
          <SizeLimit key={data.uploadBytes} bytes={data.uploadBytes} most={data.uploadMost} onSaved={(uploadBytes) => setData((d) => ({ ...d, uploadBytes }))} />
          <ul className="grid sm:grid-cols-2 gap-12">
            {data.buckets.map((b) => (
              <li key={b.name}>
                <button type="button" className="lm-card w-full px-14 py-12 flex items-center gap-12 text-left hover:border-[var(--lm-line-2)] transition-colors" onClick={() => go('storage', `b:${b.name}`)}>
                  <span className="w-34 h-34 rounded-8 bg-[var(--lm-chip)] flex items-center justify-center shrink-0" aria-hidden>
                    <Folder className="w-15 h-15" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-mono text-[13px] font-semibold truncate">{b.name}</span>
                    <span className="mt-4 flex flex-wrap items-center gap-x-8 gap-y-4">
                      <Pill>{b.public ? 'Public' : 'Private'}</Pill>
                      <span className="text-[12px] text-[var(--lm-ink-3)]">
                        {filesOf(b.files)}
                        {b.files > 0 && `, ${formatBytes(b.bytes)}`}
                      </span>
                    </span>
                  </span>
                  <ChevronRight className="w-14 h-14 text-[var(--lm-ink-3)]" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <Note icon={<Info className="w-13 h-13" />}>Your app uses the bucket “uploads” unless you ask the AI to use another one.</Note>
        </>
      )}
      {adding && (
        <NewBucket
          onClose={() => setAdding(false)}
          onDone={(name) => {
            setAdding(false);
            reload();
            go('storage', `b:${name}`);
          }}
        />
      )}
    </Page>
  );
}

const MB = 1024 * 1024;

function SizeLimit({ bytes, most, onSaved }: { bytes: number; most: number; onSaved: (bytes: number) => void }) {
  const { backendId } = useMore();
  const [unit, setUnit] = useState<'KB' | 'MB'>(bytes >= MB ? 'MB' : 'KB');
  const size = unit === 'MB' ? MB : 1024;
  const [text, setText] = useState(String(+(bytes / size).toFixed(2)));
  const [saving, setSaving] = useState(false);
  const want = Math.round(Number(text) * size);
  const bad = !Number.isFinite(want) || want < 1024 || want > most;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const r = await ownerCall<{ uploadBytes: number }>('upload_limit', { appId: backendId, bytes: want });
      onSaved(r.uploadBytes);
      toast.success(`Files can be ${formatBytes(r.uploadBytes)} now`);
    } catch (err) {
      toast.error((err as Error).message);
      setSaving(false);
    }
  };
  return (
    <Card title="Upload size limit" sub={`The largest file people can upload to your app. ${formatBytes(most)} at most.`}>
      <form className="mt-12 flex flex-wrap items-center gap-8" onSubmit={save}>
        <input className="lm-input !w-[110px] !h-36" type="number" min={0} step="any" aria-label="Largest file" value={text} onChange={(e) => setText(e.target.value)} />
        <select className="lm-input !w-auto !h-36" aria-label="Unit" value={unit} onChange={(e) => setUnit(e.target.value as 'KB' | 'MB')}>
          <option>KB</option>
          <option>MB</option>
        </select>
        <button className="lm-btn lm-btn-dark !h-36" disabled={saving || bad || want === bytes}>
          {saving && <Spinner />} Save
        </button>
        {bad && <span className="text-[12px] text-[var(--lm-danger-ink)]">Choose a size from 1 KB to {formatBytes(most)}.</span>}
      </form>
    </Card>
  );
}

function NewBucket({ onClose, onDone }: { onClose: () => void; onDone: (name: string) => void }) {
  const { backendId } = useMore();
  const [name, setName] = useState('');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const good = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(name);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await ownerCall('create_bucket', { appId: backendId, name, public: open });
      toast.success('Bucket made');
      onDone(name);
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };
  return (
    <Modal open onClose={onClose} width={420} title="New bucket" sub="A place of its own for one kind of file, such as invoices or profile pictures.">
      <form onSubmit={save} className="flex flex-col gap-12">
        <Field label="Bucket name" hint="3 to 63 lowercase letters, numbers and hyphens. The name can’t be changed later." error={error || undefined}>
          <input className="lm-input font-mono !text-[13px]" placeholder="profile-pictures" maxLength={63} autoComplete="off" spellCheck={false} value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[\s_]+/g, '-'))} />
        </Field>
        <SwitchRow title="Make bucket public" hint={open ? 'Anyone who has a file’s address can open it.' : 'Only the person who uploaded a file, and your app’s admins, can open it.'} on={open} onChange={setOpen} />
        <div className="flex justify-end gap-8">
          <button type="button" className="lm-btn lm-btn-outline" onClick={onClose}>
            Cancel
          </button>
          <button className="lm-btn lm-btn-dark" disabled={!good || saving}>
            {saving && <Spinner />} Create bucket
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- who may open files

function Rules({ state }: { state: State }) {
  const { go } = useMore();
  const { data, error, reload } = state;
  return (
    <Page title="Access rules" guide="access-rules" sub="Who may open, add and delete the files in each bucket. Put anything personal, such as invoices, in a private bucket. Public ones open for everyone who has the address." back={{ label: 'Storage', onClick: () => go('storage') }}>
      {error && <ErrorNote text={error} onRetry={reload} />}
      {!data && !error && (
        <Card>
          <Loading label="Loading rules" />
        </Card>
      )}
      {data?.buckets.map((b) => (
        <RulesCard
          key={b.name}
          name={b.name}
          right={<Pill>{b.public ? 'Public' : 'Private'}</Pill>}
          rules={[
            b.public
              ? { name: 'Anyone with the address opens files', allows: 'Open', who: 'Everyone', which: 'All files' }
              : { name: 'People open their own', allows: 'Open', who: 'Signed-in visitors', which: 'Files they uploaded' },
            ...(b.public ? [] : [{ name: 'Admins open everything', allows: 'Open', who: 'App admins', which: 'All files' }]),
            { name: 'Signed-in visitors upload', allows: 'Add', who: 'Signed-in visitors', which: `Up to ${formatBytes(data.uploadBytes)} each` },
            { name: 'You manage files here', allows: 'Add, delete', who: 'You', which: 'All files' },
          ]}
        />
      ))}
    </Page>
  );
}

// ---------------------------------------------------------------- one bucket

const PER_PAGE = 50;

const base64Of = (file: globalThis.File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error(`${file.name} could not be read.`));
    r.readAsDataURL(file);
  });

function Thumb({ file }: { file: StoredFile }) {
  const [broken, setBroken] = useState(false);
  if (file.type.startsWith('image/') && file.url && !broken) {
    // Addresses come from the storage service; next/image would need a list of allowed hosts
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={file.url} alt="" loading="lazy" className="w-34 h-34 rounded-6 object-cover bg-[var(--lm-chip)]" onError={() => setBroken(true)} />;
  }
  const Icon = file.type.startsWith('video/') ? FileVideo : file.type.startsWith('audio/') ? FileAudio : /pdf|text|csv|json/.test(file.type) ? FileText : File;
  return (
    <span className="w-34 h-34 rounded-6 bg-[var(--lm-chip)] inline-flex items-center justify-center">
      <Icon className="w-15 h-15 text-[var(--lm-ink-3)]" />
    </span>
  );
}

function BucketView({ name, state }: { name: string; state: State }) {
  const { backendId, go } = useMore();
  const bucket = state.data?.buckets.find((b) => b.name === name);
  const [search, setSearch] = useState('');
  const settled = useSettled(search.trim());
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useOwner<{ files: StoredFile[]; more: boolean }>('files', { appId: backendId, bucket: name, search: settled, page, size: PER_PAGE });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [uploading, setUploading] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const files = data?.files ?? [];
  const every = files.length > 0 && files.every((f) => picked.has(f.path));

  const refresh = () => {
    reload();
    state.reload();
  };
  const upload = async (list: FileList | null) => {
    const chosen = [...(list ?? [])];
    if (input.current) input.current.value = '';
    const most = state.data?.uploadBytes ?? 5 * MB;
    let done = 0;
    for (const f of chosen) {
      setUploading(chosen.length > 1 ? `${done + 1} of ${chosen.length}` : f.name);
      try {
        if (f.size > most) throw new Error(`This file is larger than ${formatBytes(most)}.`);
        await ownerCall('upload_file', { appId: backendId, bucket: name, name: f.name, type: f.type, base64: await base64Of(f) });
        done++;
      } catch (e) {
        toast.error(`Couldn’t upload ${f.name}`, { description: (e as Error).message });
      }
    }
    setUploading('');
    if (!done) return;
    toast.success(`${filesOf(done)} uploaded`);
    setPage(1);
    refresh();
    notifyBackendChanged();
  };
  const remove = async (paths: string[]) => {
    const one = paths.length === 1 ? files.find((f) => f.path === paths[0])?.name : '';
    if (!(await confirmDialog({ title: one ? `Delete ${one}?` : `Delete ${filesOf(paths.length)}?`, message: one ? 'Links to it stop working, also on your live site. This can’t be undone: files aren’t part of the backups.' : 'Links to them stop working, also on your live site. This can’t be undone: files aren’t part of the backups.', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await ownerCall('delete_files', { appId: backendId, paths });
      setPicked(new Set());
      if (page > 1 && paths.length >= files.length) setPage(page - 1);
      refresh();
      notifyBackendChanged();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const removeBucket = async () => {
    if (!(await confirmDialog({ title: `Delete the bucket “${name}”?`, message: `${bucket?.files ? `Its ${filesOf(bucket.files)} are deleted too, and links to them stop working. ` : ''}This can’t be undone.`, confirmLabel: 'Delete bucket', danger: true }))) return;
    try {
      await ownerCall('delete_bucket', { appId: backendId, name });
      toast.success('Bucket deleted');
      state.reload();
      notifyBackendChanged();
      go('storage');
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <Page
      title={name}
      badge={bucket && <Pill>{bucket.public ? 'Public' : 'Private'}</Pill>}
      sub={bucket ? `${filesOf(bucket.files)}${bucket.files ? `, ${formatBytes(bucket.bytes)}` : ''}. ${bucket.public ? 'Anyone with a file’s address can open it.' : 'Only the person who uploaded a file, and your app’s admins, can open it.'}` : undefined}
      back={{ label: 'Storage', onClick: () => go('storage') }}
      actions={
        <>
          {bucket && !bucket.builtIn && (
            <button type="button" className="lm-btn lm-btn-outline" onClick={removeBucket}>
              <Trash2 className="w-14 h-14" /> Delete bucket
            </button>
          )}
          <button type="button" className="lm-btn lm-btn-dark" onClick={() => input.current?.click()} disabled={!!uploading}>
            {uploading ? <Spinner /> : <Upload className="w-14 h-14" />} <span className="max-w-[140px] truncate">{uploading || 'Upload'}</span>
          </button>
          <input ref={input} type="file" multiple accept={ACCEPT} className="hidden" aria-label="Files to upload" onChange={(e) => upload(e.target.files)} />
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-8">
        <SearchBox
          className="flex-1 min-w-[180px] max-w-[360px]"
          placeholder="Search files"
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
            setPicked(new Set());
          }}
        />
        <TableTools
          picked={picked.size}
          onClear={() => setPicked(new Set())}
          actions={
            <button type="button" className="lm-btn lm-btn-danger" onClick={() => remove([...picked])}>
              <Trash2 className="w-14 h-14" /> Delete
            </button>
          }
        >
          <RefreshButton loading={loading} onClick={refresh} />
        </TableTools>
      </div>
      {error && <ErrorNote text={error} onRetry={reload} />}
      <Card className="!p-0 overflow-hidden">
        {!data ? (
          <div className="p-18">{!error && <Loading label="Loading files" />}</div>
        ) : !files.length ? (
          <Empty icon={<Folder className="w-20 h-20" />} title={settled ? 'No files found' : page > 1 ? 'No more files' : 'No files yet'}>
            {settled ? `Nothing here is called “${settled}”.` : page > 1 ? '' : 'Files people upload to your app appear here. You can also upload some yourself.'}
          </Empty>
        ) : (
          <div className={`transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <Table label={`Files in ${name}`} minWidth={600}>
              <thead>
                <tr>
                  <th scope="col" className={`${TH} w-38`}>
                    <input type="checkbox" className="accent-[var(--brand-main)]" aria-label="Select all on this page" checked={every} onChange={() => setPicked(every ? new Set() : new Set(files.map((f) => f.path)))} />
                  </th>
                  {['File', 'Size', 'Added', ''].map((h) => (
                    <th key={h} scope="col" className={TH}>
                      {h || <span className="lm-sr-only">Actions</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {files.map((f) => (
                  <tr key={f.path}>
                    <td className={TD}>
                      <input
                        type="checkbox"
                        className="accent-[var(--brand-main)]"
                        aria-label={`Select ${f.name}`}
                        checked={picked.has(f.path)}
                        onChange={() =>
                          setPicked((p) => {
                            const next = new Set(p);
                            if (!next.delete(f.path)) next.add(f.path);
                            return next;
                          })
                        }
                      />
                    </td>
                    <td className={`${TD} max-w-[300px]`}>
                      <span className="flex items-center gap-10">
                        <span className="shrink-0" aria-hidden>
                          <Thumb file={f} />
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{f.name}</span>
                          <span className="block text-[11px] text-[var(--lm-ink-3)]">{f.type}</span>
                        </span>
                      </span>
                    </td>
                    <td className={`${TD} whitespace-nowrap tabular-nums text-[var(--lm-ink-2)]`}>{formatBytes(Number(f.size))}</td>
                    <td className={`${TD} whitespace-nowrap text-[var(--lm-ink-2)]`}>{dateTime(f.created_at)}</td>
                    <td className={`${TD} whitespace-nowrap text-right`}>
                      {bucket?.public && (
                        <button
                          type="button"
                          className="lm-btn lm-btn-ghost !h-28 !w-28 !px-0"
                          title="Copy the address"
                          aria-label={`Copy the address of ${f.name}`}
                          onClick={() =>
                            navigator.clipboard
                              .writeText(f.url)
                              .then(() => toast.success('Address copied'))
                              .catch(() => toast.error('The address could not be copied.'))
                          }
                        >
                          <Copy className="w-14 h-14" />
                        </button>
                      )}
                      <a className="lm-btn lm-btn-ghost !h-28 !w-28 !px-0" href={f.url} target="_blank" rel="noopener noreferrer" title="Open" aria-label={`Open ${f.name}`}>
                        <ExternalLink className="w-14 h-14" />
                      </a>
                      <button type="button" className="lm-btn lm-btn-ghost !h-28 !w-28 !px-0" onClick={() => remove([f.path])} title="Delete" aria-label={`Delete ${f.name}`}>
                        <Trash2 className="w-14 h-14" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
        {(page > 1 || data?.more) && (
          <div className="flex items-center justify-end gap-6 px-14 py-12 text-[12px] text-[var(--lm-ink-2)]">
            Page {page}
            <button type="button" className="lm-btn lm-btn-outline !h-28 !w-28 !px-0" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page">
              <ChevronLeft className="w-14 h-14" />
            </button>
            <button type="button" className="lm-btn lm-btn-outline !h-28 !w-28 !px-0" disabled={!data?.more} onClick={() => setPage(page + 1)} aria-label="Next page">
              <ChevronRight className="w-14 h-14" />
            </button>
          </div>
        )}
      </Card>
    </Page>
  );
}
