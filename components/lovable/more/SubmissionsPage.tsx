'use client';

import { brand } from '@/config/brand';
import { useState } from 'react';
import { toast } from 'sonner';
import { Download, FileSearch, Mail, Sparkles, Trash2, Workflow as WorkflowIcon } from 'lucide-react';
import { notifyBackendChanged, ownerCall } from '@/lib/cloud/backend-client';
import { dateTime, downloadCsv, myTimeZone, num, prettyName, useOwner, useSettled, type Submission } from '@/lib/cloud/more-client';
import { confirmDialog } from '@/lib/ui/confirm';
import { TurnOnCloud, useMore } from './context';
import { Card, ColumnChooser, DateRange, Empty, ErrorNote, Loading, Modal, Page, Pager, Pill, presetRange, RefreshButton, SearchBox, Select, Spinner, Table, TableTools, TD, TH, useColumns, type Range } from './ui';
import { useWorkflows, WorkflowDialog, WorkflowList } from './workflows';

interface Answer {
  total: number;
  forms: string[];
  items: Submission[];
}

const COLUMNS = [
  { id: 'at', label: 'Submitted at', always: true },
  { id: 'contact', label: 'Contact' },
  { id: 'form', label: 'Form' },
  { id: 'source', label: 'Sent from', off: true },
];
const SOURCE = { site: 'Published app', preview: 'Preview', studio: brand.shortName } as const;

const text = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const label = (key: string) => prettyName(key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());

/** Who sent it: the name, email and phone among the answers, else the first answer */
export function contactOf(data: Record<string, unknown>) {
  const entries = Object.entries(data)
    .map(([k, v]) => [k.toLowerCase(), text(v).trim()] as const)
    .filter(([, v]) => v);
  const email = entries.find(([k, v]) => /mail/.test(k) && v.includes('@'))?.[1] ?? entries.find(([, v]) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))?.[1] ?? '';
  const phone = entries.find(([k, v]) => /phone|mobile|^tel|whatsapp/.test(k) && /\d{5}/.test(v.replace(/\D/g, '')))?.[1] ?? '';
  const first = entries.find(([k]) => /^first_?name$/.test(k))?.[1] ?? '';
  const last = entries.find(([k]) => /^(last_?name|surname)$/.test(k))?.[1] ?? '';
  const name = [first, last].filter(Boolean).join(' ') || entries.find(([k]) => /^(full_?|your_?|contact_?|customer_?)?name$/.test(k))?.[1] || '';
  return { name, email, phone, first: name || email || phone || entries[0]?.[1] || 'No answers' };
}

/** More › Analytics › Form Submissions */
export default function SubmissionsPage() {
  const { backendId, ask } = useMore();
  const [range, setRange] = useState<Range>(() => presetRange('30d'));
  const [form, setForm] = useState('');
  const [search, setSearch] = useState('');
  const asked = useSettled(search.trim());
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Submission | null>(null);
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const columns = useColumns('submissions', COLUMNS);
  const has = (id: string) => columns.shown.has(id);
  const filter = { appId: backendId, form, from: range.from, to: range.to, tz: myTimeZone(), search: asked };
  const { data, error, loading, reload } = useOwner<Answer>('submissions', backendId ? { ...filter, page, size } : null);
  const workflows = useWorkflows(backendId);

  // Other filters show other rows, from the first page and with nothing ticked
  const change =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setPage(1);
      setPicked(new Set());
    };

  const remove = async (ids: string[]) => {
    const many = ids.length > 1;
    if (!(await confirmDialog({ title: many ? `Delete ${ids.length} submissions?` : 'Delete this submission?', message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await ownerCall('delete_submissions', { appId: backendId, ids });
      toast.success(many ? 'Submissions deleted' : 'Submission deleted');
      setOpen(null);
      setPicked(new Set());
      if (data && page > 1 && ids.length >= data.items.length) setPage(page - 1);
      else reload();
      notifyBackendChanged();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const save = async (only?: Set<string>) => {
    setExporting(true);
    try {
      let rows = data?.items.filter((i) => only?.has(i.id)) ?? [];
      if (!only) {
        rows = [];
        for (let p = 1; p <= 100; p++) {
          const part = await ownerCall<Answer>('submissions', { ...filter, page: p, size: 100 });
          rows.push(...part.items);
          if (!part.items.length || rows.length >= part.total) break;
        }
      }
      const keys = [...new Set(rows.flatMap((r) => Object.keys(r.data)))];
      downloadCsv(`submissions-${range.from}-to-${range.to}`, ['Submitted at', 'Form', 'Sent from', ...keys.map(label)], rows.map((r) => [r.created_at, prettyName(r.form), r.source ? SOURCE[r.source] : '', ...keys.map((k) => r.data[k])]));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const forms = data?.forms ?? [];
  const items = data?.items ?? [];
  const all = items.length > 0 && items.every((i) => picked.has(i.id));

  return (
    <Page
      title="Submissions"
      badge={data && <Pill tone="brand">Total submissions {num(data.total)}</Pill>}
      guide="submissions"
      sub="Every answer people send through the forms in your app lands here. Read and download them, or let a workflow email you or post to Slack the moment a new one arrives."
    >
      {!backendId ? (
        <TurnOnCloud what="Forms save what visitors send in your app's own inbox, and you read it here." />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-8">
            <Select label="Form" value={form} onChange={change(setForm)} options={[{ value: '', label: 'All forms' }, ...forms.map((f) => ({ value: f, label: prettyName(f) }))]} />
            <button type="button" className="lm-btn lm-btn-outline" disabled={!forms.length} title={forms.length ? undefined : 'Available after the first submission'} onClick={() => setCreating(true)}>
              <WorkflowIcon className="w-14 h-14" /> Create workflow
            </button>
            <div className="md:ml-auto flex items-center gap-8">
              <DateRange value={range} onChange={change(setRange)} />
              <RefreshButton
                loading={loading}
                onClick={() => {
                  reload();
                  workflows.reload();
                }}
              />
            </div>
          </div>
          {error && <ErrorNote text={error} onRetry={reload} />}

          <Card
            title="All submissions"
            tools={
              <TableTools
                picked={picked.size}
                onClear={() => setPicked(new Set())}
                actions={
                  <>
                    <button type="button" className="lm-btn lm-btn-outline" onClick={() => save(picked)} disabled={exporting}>
                      {exporting ? <Spinner /> : <Download className="w-14 h-14" />} Export
                    </button>
                    <button type="button" className="lm-btn lm-btn-danger" onClick={() => remove([...picked])}>
                      <Trash2 className="w-14 h-14" /> Delete
                    </button>
                  </>
                }
              >
                <SearchBox className="w-full md:w-[190px]" value={search} onChange={change(setSearch)} placeholder="Search submissions" />
                <ColumnChooser columns={columns} />
                <button type="button" className="lm-btn lm-btn-outline" onClick={() => save()} disabled={!items.length || exporting}>
                  {exporting ? <Spinner /> : <Download className="w-14 h-14" />} Export
                </button>
              </TableTools>
            }
          >
            {!data ? (
              !error && <Loading label="Loading submissions" />
            ) : !items.length ? (
              forms.length ? (
                <Empty icon={<FileSearch className="w-20 h-20" />} title={asked ? 'No matches' : 'Nothing in these dates'}>
                  {asked ? `No submission contains “${asked}”.` : 'Choose other dates or another form.'}
                </Empty>
              ) : (
                <Empty
                  icon={<FileSearch className="w-20 h-20" />}
                  title="No submissions yet"
                  action={
                    <button type="button" className="lm-btn lm-btn-outline" onClick={() => ask('Add a contact form with name, email and message. Save what visitors send to the inbox, and show a thank-you message.')}>
                      <Sparkles className="w-14 h-14" /> Ask AI to add a form
                    </button>
                  }
                >
                  Everything people send with a form on your app lands here. Try it: fill in a form in your app and send it. After the first one you can also filter by form and create a workflow above.
                </Empty>
              )
            ) : (
              <div className={`mt-10 transition-opacity ${loading ? 'opacity-60' : ''}`}>
                <Table label="Submissions" minWidth={480}>
                  <thead>
                    <tr>
                      <th scope="col" className={`${TH} !px-4 w-30`}>
                        <input type="checkbox" className="accent-[var(--brand-main)]" aria-label="Select all on this page" checked={all} onChange={() => setPicked(all ? new Set() : new Set(items.map((i) => i.id)))} />
                      </th>
                      <th scope="col" className={TH}>Submitted at</th>
                      {has('contact') && <th scope="col" className={TH}>Contact</th>}
                      {has('form') && <th scope="col" className={TH}>Form</th>}
                      {has('source') && <th scope="col" className={TH}>Sent from</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((i) => {
                      const c = contactOf(i.data);
                      return (
                        <tr key={i.id} className="hover:bg-[var(--lm-chip)] cursor-pointer" onClick={() => setOpen(i)}>
                          <td className={`${TD} !px-4`} onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              className="accent-[var(--brand-main)]"
                              aria-label={`Select the submission of ${dateTime(i.created_at)}`}
                              checked={picked.has(i.id)}
                              onChange={() =>
                                setPicked((p) => {
                                  const next = new Set(p);
                                  if (!next.delete(i.id)) next.add(i.id);
                                  return next;
                                })
                              }
                            />
                          </td>
                          <td className={`${TD} whitespace-nowrap`}>
                            <button
                              type="button"
                              className="hover:underline underline-offset-2"
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpen(i);
                              }}
                            >
                              {dateTime(i.created_at)}
                            </button>
                          </td>
                          {has('contact') && (
                            <td className={`${TD} max-w-[300px]`}>
                              <div className="truncate font-medium">{c.first}</div>
                              {[c.email, c.phone].some((v) => v && v !== c.first) && <div className="truncate text-[12px] text-[var(--lm-ink-3)]">{[c.email, c.phone].filter((v) => v && v !== c.first).join(' · ')}</div>}
                            </td>
                          )}
                          {has('form') && <td className={TD}>{prettyName(i.form)}</td>}
                          {has('source') && <td className={`${TD} text-[var(--lm-ink-2)]`}>{i.source ? SOURCE[i.source] : 'Unknown'}</td>}
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
                <Pager page={page} size={size} total={data.total} onPage={setPage} onSize={change(setSize)} noun={data.total === 1 ? 'submission' : 'submissions'} />
              </div>
            )}
          </Card>

          <WorkflowList event="form" forms={forms} state={workflows} />
        </>
      )}

      {open && <Details item={open} onClose={() => setOpen(null)} onDelete={() => remove([open.id])} />}
      {creating && (
        <WorkflowDialog
          event="form"
          forms={forms}
          form={form}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            workflows.reload();
          }}
        />
      )}
    </Page>
  );
}

function Details({ item, onClose, onDelete }: { item: Submission; onClose: () => void; onDelete: () => void }) {
  const c = contactOf(item.data);
  return (
    <Modal
      open
      onClose={onClose}
      title={prettyName(item.form)}
      sub={`${dateTime(item.created_at)}${item.source ? ` · ${SOURCE[item.source]}` : ''}`}
      width={560}
      footer={
        <>
          <button type="button" className="lm-btn lm-btn-ghost mr-auto !text-[var(--lm-danger-ink)]" onClick={onDelete}>
            <Trash2 className="w-14 h-14" /> Delete
          </button>
          {c.email && (
            <a className="lm-btn lm-btn-dark" href={`mailto:${encodeURIComponent(c.email)}`}>
              <Mail className="w-14 h-14" /> Write an email
            </a>
          )}
        </>
      }
    >
      <dl className="divide-y divide-[var(--lm-line)]">
        {Object.entries(item.data).map(([k, v]) => (
          <div key={k} className="grid sm:grid-cols-[150px_minmax(0,1fr)] gap-x-14 gap-y-2 py-10 text-[13px] leading-[20px]">
            <dt className="text-[var(--lm-ink-3)]">{label(k)}</dt>
            <dd className="whitespace-pre-wrap break-words">{text(v) || <span className="text-[var(--lm-ink-3)]">Empty</span>}</dd>
          </div>
        ))}
        {!Object.keys(item.data).length && <div className="py-10 text-[13px] text-[var(--lm-ink-3)]">The form was sent without answers.</div>}
      </dl>
    </Modal>
  );
}
