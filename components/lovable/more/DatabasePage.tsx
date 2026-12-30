'use client';

import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, Database, Download, Filter, History, Info, Plus, Shield, Sparkles, Trash2, Wand2, X } from 'lucide-react';
import { formatBytes, notifyBackendChanged, ownerCall, useBackendInfo } from '@/lib/cloud/backend-client';
import { dateTime, downloadCsv, num, tableKind, useOwner, type Backup } from '@/lib/cloud/more-client';
import { confirmDialog } from '@/lib/ui/confirm';
import { RulesCard, TABLE_RULES, useCloudGate } from './cloud';
import { useMore } from './context';
import { Card, ColumnChooser, Empty, ErrorNote, Loading, Modal, Note, Page, Pager, Pill, Popover, RefreshButton, Spinner, Switch, Table, TableTools, TD, TH, useColumns } from './ui';

const rowsOf = (n: number) => `${num(n)} ${n === 1 ? 'row' : 'rows'}`;

/** More › Cloud › Database: the tables, one table, the access rules, the backups */
export default function DatabasePage() {
  const { view } = useMore();
  const gate = useCloudGate('Everything your app saves goes into tables here, without any setup.');
  if (gate) {
    return (
      <Page title="Database" guide="database" sub="Everything your app saves is kept here in tables, like sheets in Excel. Look up, correct or download what people entered, without asking a developer.">
        {gate}
      </Page>
    );
  }
  if (view === 'rules') return <Rules />;
  if (view === 'backups') return <Backups />;
  if (view.startsWith('t:')) return <TableView key={view} name={view.slice(2)} />;
  return <Tables />;
}

function useTables() {
  const { backendId } = useMore();
  const state = useBackendInfo(backendId);
  return { ...state, tables: [...(state.info?.collections ?? [])].sort((a, b) => a.collection.localeCompare(b.collection)) };
}

// ---------------------------------------------------------------- all tables

function Tables() {
  const { go, ask } = useMore();
  const { info, error, reload, tables } = useTables();
  const [checking, setChecking] = useState(false);
  return (
    <Page
      title="Database"
      guide="database"
      sub={`Everything your app saves is kept here in tables, like sheets in Excel. Open one to look up, correct or download what people entered.${info && tables.length ? ` This app has ${num(tables.length)} ${tables.length === 1 ? 'table' : 'tables'}.` : ''}`}
      actions={
        <>
          <button type="button" className="lm-btn lm-btn-outline" onClick={() => setChecking(true)}>
            <Wand2 className="w-14 h-14" /> Optimize
          </button>
          <button type="button" className="lm-btn lm-btn-outline" onClick={() => go('database', 'rules')}>
            <Shield className="w-14 h-14" /> Access rules
          </button>
          <button type="button" className="lm-btn lm-btn-outline" onClick={() => go('database', 'backups')}>
            <History className="w-14 h-14" /> Backups
          </button>
        </>
      }
    >
      {error && <ErrorNote text={error} onRetry={reload} />}
      {!info ? (
        !error && (
          <Card>
            <Loading label="Loading tables" />
          </Card>
        )
      ) : tables.length ? (
        <>
          <ul className="grid sm:grid-cols-2 gap-12">
            {tables.map((t) => {
              const rule = TABLE_RULES[tableKind(t.collection)];
              return (
                <li key={t.collection}>
                  <button type="button" className="lm-card w-full px-14 py-12 flex items-center gap-12 text-left hover:border-[var(--lm-line-2)] transition-colors" onClick={() => go('database', `t:${t.collection}`)}>
                    <span className="w-34 h-34 rounded-8 bg-[var(--lm-chip)] flex items-center justify-center shrink-0" aria-hidden>
                      <Database className="w-15 h-15" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-mono text-[13px] font-semibold truncate">{t.collection}</span>
                      <span className="mt-4 flex flex-wrap items-center gap-x-8 gap-y-4">
                        <Pill title={rule.hint}>
                          {rule.icon} {rule.label}
                        </Pill>
                        <span className="text-[12px] text-[var(--lm-ink-3)]">{rowsOf(Number(t.records))}</span>
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <Note icon={<Info className="w-13 h-13" />}>
            <button type="button" className="underline underline-offset-2 hover:text-[var(--lm-ink)]" onClick={() => ask('Add a table to my app that keeps ')}>
              Ask the AI
            </button>{' '}
            to add or change tables: it makes them, with the right rules, while it builds.
          </Note>
        </>
      ) : (
        <Card>
          <Empty
            icon={<Database className="w-20 h-20" />}
            title="No tables yet"
            action={
              <button type="button" className="lm-btn lm-btn-outline" onClick={() => ask('Save the data of my app, so it is still there after a reload.')}>
                <Sparkles className="w-14 h-14" /> Ask AI to save data
              </button>
            }
          >
            When your app saves something for the first time (a sign-up, a form, a task), its table appears here.
          </Empty>
        </Card>
      )}
      {checking && <Optimize onClose={() => setChecking(false)} />}
    </Page>
  );
}

interface Check {
  sessions: number;
  guests: number;
  records: number;
  large: { collection: string; records: number; average: number }[];
  full: { collection: string; records: number }[];
}

/** Looks for what slows an app down: clears what nobody needs, and suggests the rest to the AI */
function Optimize({ onClose }: { onClose: () => void }) {
  const { backendId, ask } = useMore();
  const { data, error, reload } = useOwner<Check>('optimize', { appId: backendId, run: false });
  const [cleaning, setCleaning] = useState(false);
  const old = data ? Number(data.sessions) + Number(data.guests) : 0;
  const advice = data
    ? [
        ...data.large.map((t) => `“${t.collection}” keeps about ${formatBytes(Number(t.average))} in each row. Files and long texts are faster in Storage.`),
        ...data.full.filter((t) => !data.large.some((l) => l.collection === t.collection)).map((t) => `“${t.collection}” has ${rowsOf(Number(t.records))}. Load it page by page instead of all at once.`),
      ]
    : [];
  const clean = async () => {
    setCleaning(true);
    try {
      await ownerCall('optimize', { appId: backendId, run: true });
      toast.success('Cleaned up');
      await reload();
      notifyBackendChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setCleaning(false);
    }
  };
  return (
    <Modal open onClose={onClose} title="Optimize" sub="Checks this app’s data for what slows it down or takes up space for nothing.">
      {error ? (
        <ErrorNote text={error} onRetry={reload} />
      ) : !data ? (
        <Loading label="Checking your data" />
      ) : (
        <div className="flex flex-col gap-12">
          <div className="rounded-12 border border-[var(--lm-line)] p-14 flex flex-wrap items-center justify-between gap-10">
            <div className="min-w-0 text-[13px] leading-[20px]">
              <div className="font-medium">{old ? 'There is something to clean up' : 'Nothing to clean up'}</div>
              <div className="text-[var(--lm-ink-2)]">{old ? `${num(Number(data.sessions))} ended sign-ins and ${num(Number(data.guests))} guests who left nothing behind more than 30 days ago.` : 'No ended sign-ins or old guests are kept.'}</div>
            </div>
            {old > 0 && (
              <button type="button" className="lm-btn lm-btn-dark" onClick={clean} disabled={cleaning}>
                {cleaning && <Spinner />} Clean up
              </button>
            )}
          </div>
          <div className="rounded-12 border border-[var(--lm-line)] p-14 text-[13px] leading-[20px]">
            <div className="font-medium">{advice.length ? 'Suggestions' : 'Your tables look good'}</div>
            {advice.length ? (
              <>
                <ul className="mt-4 list-disc pl-18 text-[var(--lm-ink-2)]">
                  {advice.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="lm-btn lm-btn-outline mt-10"
                  onClick={() => {
                    onClose();
                    ask(`Make my app's data faster: ${advice.join(' ')}`);
                  }}
                >
                  <Sparkles className="w-14 h-14" /> Ask AI to fix it
                </button>
              </>
            ) : (
              <div className="text-[var(--lm-ink-2)]">{Number(data.records) ? `${rowsOf(Number(data.records))}, none of them too large.` : 'There is no data yet.'}</div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- access rules

function Rules() {
  const { go } = useMore();
  const { info, error, reload, tables } = useTables();
  return (
    <Page title="Access rules" guide="access-rules" sub="Who may read and change each table. They keep one visitor’s details away from another. The server checks these rules on every request, whatever the page in the browser asks for." back={{ label: 'Database', onClick: () => go('database') }}>
      {error && <ErrorNote text={error} onRetry={reload} />}
      {!info && !error && (
        <Card>
          <Loading label="Loading rules" />
        </Card>
      )}
      {tables.map((t) => (
        <RulesCard key={t.collection} name={t.collection} rules={TABLE_RULES[tableKind(t.collection)].rules} />
      ))}
      <Card title="How rules are chosen" sub="The start of a table’s name decides. Ask the AI to use another kind of table when the rules should be different.">
        <dl className="mt-10 flex flex-col gap-8 text-[13px] leading-[19px]">
          {(
            [
              ['private_', 'private'],
              ['inbox_', 'inbox'],
              ['admin_', 'admin'],
              ['any other name', 'shared'],
            ] as const
          ).map(([prefix, kind]) => (
            <div key={kind} className="flex flex-wrap gap-x-12 gap-y-2">
              <dt className="w-[110px] font-mono text-[12px]">{prefix}</dt>
              <dd className="flex-1 min-w-[220px] text-[var(--lm-ink-2)]">{TABLE_RULES[kind].hint}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </Page>
  );
}

// ---------------------------------------------------------------- backups

const BACKUP_KIND = { daily: 'Daily', manual: 'Made by you', safety: 'Before a restore' } as const;

function dayAgo(iso: string) {
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(new Date()) - midnight(new Date(iso))) / 86400_000);
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : `${days} days ago`;
}

function Backups() {
  const { backendId, go } = useMore();
  const { data, error, loading, reload } = useOwner<{ backups: Backup[] }>('backups', { appId: backendId });
  const [busy, setBusy] = useState('');
  const list = data?.backups ?? [];

  const take = async () => {
    setBusy('new');
    try {
      await ownerCall('backup_now', { appId: backendId });
      toast.success('Backup made');
      reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const restore = async (b: Backup) => {
    const when = dateTime(b.created_at);
    const yes = await confirmDialog({
      title: `Go back to ${when}?`,
      message: `All rows become what they were then (${rowsOf(b.records)}), and deleted accounts and products come back. Rows added since then are removed.\n\nA copy of today’s data is made first, so you can undo this.`,
      confirmLabel: 'Restore',
      danger: true,
    });
    if (!yes) return;
    setBusy(b.id);
    try {
      await ownerCall('restore_backup', { appId: backendId, id: b.id });
      toast.success(`Your data is back to ${when}`);
      notifyBackendChanged();
      reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  return (
    <Page
      title="Backups"
      guide="backups"
      sub="A copy of your tables, accounts and products, made every night, so you can go back if something is deleted or spoiled. Files and code aren’t part of it."
      back={{ label: 'Database', onClick: () => go('database') }}
      actions={
        <>
          <button type="button" className="lm-btn lm-btn-outline" onClick={take} disabled={!!busy}>
            {busy === 'new' ? <Spinner /> : <Plus className="w-14 h-14" />} Back up now
          </button>
          <RefreshButton loading={loading} onClick={reload} />
        </>
      }
    >
      {error && <ErrorNote text={error} onRetry={reload} />}
      <Card>
        {!data ? (
          !error && <Loading label="Loading backups" />
        ) : !list.length ? (
          <Empty icon={<History className="w-20 h-20" />} title="No backups yet">
            The first copy is made tonight. Want one now? Use Back up now.
          </Empty>
        ) : (
          <ul className="divide-y divide-[var(--lm-line)] -my-6">
            {list.map((b, i) => (
              <li key={b.id} className="flex flex-wrap items-center gap-x-12 gap-y-8 py-12">
                <History className="w-14 h-14 text-[var(--lm-ink-3)] shrink-0" aria-hidden />
                <div className="flex-1 min-w-[200px]">
                  <span className="text-[14px] font-medium">{dayAgo(b.created_at)}</span> <span className="ml-4 text-[12px] text-[var(--lm-ink-2)] tabular-nums">{dateTime(b.created_at)}</span>
                  <div className="text-[12px] text-[var(--lm-ink-3)]">
                    {BACKUP_KIND[b.kind]} · {rowsOf(b.records)}, {num(b.users)} {b.users === 1 ? 'account' : 'accounts'}
                  </div>
                </div>
                {i === 0 && <Pill>Latest</Pill>}
                <button type="button" className="lm-btn lm-btn-outline" onClick={() => restore(b)} disabled={!!busy} aria-label={`Restore the backup of ${dateTime(b.created_at)}`}>
                  {busy === b.id && <Spinner />} Restore
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Note icon={<Info className="w-13 h-13" />}>Seven daily copies are kept, and the last three you made yourself. A day without changes keeps the copy from before. Restoring replaces the live data.</Note>
    </Page>
  );
}

// ---------------------------------------------------------------- one table

interface Row {
  id: string;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  source: string | null;
}
interface Answer {
  total: number;
  fields: string[];
  items: Row[];
}
type Op = 'is' | 'is_not' | 'contains' | 'more' | 'less' | 'empty' | 'not_empty';
interface FilterRule {
  field: string;
  op: Op;
  value: string;
}
const OPS: { value: Op; label: string; bare?: boolean }[] = [
  { value: 'contains', label: 'contains' },
  { value: 'is', label: 'is' },
  { value: 'is_not', label: 'is not' },
  { value: 'more', label: 'is more than' },
  { value: 'less', label: 'is less than' },
  { value: 'empty', label: 'is empty', bare: true },
  { value: 'not_empty', label: 'is not empty', bare: true },
];

// The table's own columns. "$" keeps them apart from the app's fields, which may have the same names.
const OWN = [
  { id: '$created_at', label: 'created at' },
  { id: '$updated_at', label: 'changed at', off: true },
  { id: '$created_by', label: 'added by (account)', off: true },
  { id: '$id', label: 'id', off: true },
];
const SORTABLE_OWN = new Set(['$created_at', '$updated_at']);
const nameOf = (id: string) => id.replace(/^\$/, '');

function Cell({ v }: { v: unknown }) {
  if (v === null || v === undefined || v === '') return <span className="text-[var(--lm-ink-3)]">—</span>;
  if (typeof v === 'boolean') return <>{v ? 'yes' : 'no'}</>;
  if (typeof v === 'object') return <span className="font-mono text-[12px]">{JSON.stringify(v).slice(0, 200)}</span>;
  return <>{String(v).slice(0, 300)}</>;
}

function TableView({ name }: { name: string }) {
  const { backendId, go } = useMore();
  const [filters, setFilters] = useState<FilterRule[]>([]);
  const [sort, setSort] = useState({ by: '$created_at', desc: true });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(50);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const [exporting, setExporting] = useState(false);
  const query = { appId: backendId, collection: name, filters, sort: nameOf(sort.by), desc: sort.desc };
  const { data, error, loading, reload } = useOwner<Answer>('rows', { ...query, page, size });
  const fields = useMemo(() => data?.fields ?? [], [data?.fields]);
  const all = useMemo(() => [...fields.map((f) => ({ id: f, label: f })), ...OWN], [fields]);
  const columns = useColumns(`table.${name}`, all);
  const shown = all.filter((c) => columns.shown.has(c.id));
  const items = data?.items ?? [];
  const every = items.length > 0 && items.every((r) => picked.has(r.id));
  const rule = TABLE_RULES[tableKind(name)];

  const restart = () => {
    setPage(1);
    setPicked(new Set());
  };
  const order = (id: string) => {
    setSort((s) => (s.by === id ? { by: id, desc: !s.desc } : { by: id, desc: id.startsWith('$') }));
    restart();
  };
  const remove = async (ids: string[]) => {
    if (!(await confirmDialog({ title: ids.length > 1 ? `Delete ${ids.length} rows?` : 'Delete this row?', message: ids.length > 1 ? 'Your app stops showing them right away. A backup can bring them back.' : 'Your app stops showing it right away. A backup can bring it back.', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await ownerCall('delete_rows', { appId: backendId, collection: name, ids });
      setEditing(null);
      setPicked(new Set());
      if (page > 1 && ids.length >= items.length) setPage(page - 1);
      else reload();
      notifyBackendChanged();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const save = async () => {
    setExporting(true);
    try {
      const rows: Row[] = [];
      const keys = new Set(fields);
      let total = 0;
      for (let p = 1; p <= 100; p++) {
        const part = await ownerCall<Answer>('rows', { ...query, page: p, size: 100 });
        rows.push(...part.items);
        total = part.total;
        part.items.forEach((r) => Object.keys(r.data).forEach((k) => keys.add(k)));
        if (!part.items.length || rows.length >= total) break;
      }
      downloadCsv(name, ['id', ...keys, 'created_at', 'updated_at'], rows.map((r) => [r.id, ...[...keys].map((k) => r.data[k]), r.created_at, r.updated_at]));
      if (rows.length < total) toast(`The file has the first ${num(rows.length)} of ${num(total)} rows`, { description: 'Use a filter to export the others.' });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <Page
      title={name}
      sub={rule.hint}
      back={{ label: 'Database', onClick: () => go('database') }}
      actions={
        <button type="button" className="lm-btn lm-btn-outline" onClick={() => go('database', 'rules')}>
          <Shield className="w-14 h-14" /> Access rules
        </button>
      }
    >
      <div className="flex flex-wrap items-center gap-8">
        <AddFilter
          fields={all.map((c) => c.id)}
          disabled={filters.length >= 10}
          onAdd={(f) => {
            setFilters((x) => [...x, f]);
            restart();
          }}
        />
        <button type="button" className="lm-btn lm-btn-outline" onClick={() => setEditing('new')}>
          <Plus className="w-14 h-14" /> Add row
        </button>
        <TableTools
          picked={picked.size}
          onClear={() => setPicked(new Set())}
          actions={
            <button type="button" className="lm-btn lm-btn-danger" onClick={() => remove([...picked])}>
              <Trash2 className="w-14 h-14" /> Delete
            </button>
          }
        >
          <button type="button" className="lm-btn lm-btn-outline" onClick={save} disabled={!items.length || exporting}>
            {exporting ? <Spinner /> : <Download className="w-14 h-14" />} Export CSV
          </button>
          <ColumnChooser columns={columns} />
          <RefreshButton loading={loading} onClick={reload} />
        </TableTools>
      </div>
      {filters.length > 0 && (
        <ul className="flex flex-wrap gap-6" aria-label="Filters">
          {filters.map((f, i) => (
            <li key={i} className="inline-flex items-center gap-6 h-28 pl-10 pr-4 rounded-full bg-[var(--lm-chip)] text-[12px]">
              <span>
                <span className="font-mono">{nameOf(f.field)}</span> {OPS.find((o) => o.value === f.op)!.label} {!OPS.find((o) => o.value === f.op)!.bare && `“${f.value}”`}
              </span>
              <button
                type="button"
                className="w-20 h-20 rounded-full inline-flex items-center justify-center hover:bg-[var(--lm-line-2)]"
                aria-label={`Remove the filter on ${nameOf(f.field)}`}
                onClick={() => {
                  setFilters((x) => x.filter((_, j) => j !== i));
                  restart();
                }}
              >
                <X className="w-12 h-12" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <ErrorNote text={error} onRetry={reload} />}

      <Card className="!p-0 overflow-hidden">
        {!data ? (
          <div className="p-18">{!error && <Loading label="Loading rows" />}</div>
        ) : !items.length ? (
          <Empty icon={<Database className="w-20 h-20" />} title={filters.length ? 'No results' : 'This table is empty'}>
            {filters.length ? 'No row fits these filters.' : 'Rows your app saves appear here. You can also add one yourself.'}
          </Empty>
        ) : (
          <div className={`transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <Table label={`Rows of ${name}`} minWidth={120 + shown.length * 130}>
              <thead>
                <tr>
                  <th scope="col" className={`${TH} w-38`}>
                    <input type="checkbox" className="accent-[var(--brand-main)]" aria-label="Select all on this page" checked={every} onChange={() => setPicked(every ? new Set() : new Set(items.map((r) => r.id)))} />
                  </th>
                  {shown.map((c) => {
                    const on = sort.by === c.id;
                    const can = !c.id.startsWith('$') || SORTABLE_OWN.has(c.id);
                    return (
                      <th key={c.id} scope="col" className={`${TH} font-mono`} aria-sort={on ? (sort.desc ? 'descending' : 'ascending') : undefined}>
                        {can ? (
                          <button type="button" className={`inline-flex items-center gap-4 hover:text-[var(--lm-ink)] ${on ? 'text-[var(--lm-ink)]' : ''}`} onClick={() => order(c.id)} title={`Sort by ${c.label}`}>
                            {c.label} {on && (sort.desc ? <ArrowDown className="w-11 h-11" /> : <ArrowUp className="w-11 h-11" />)}
                          </button>
                        ) : (
                          c.label
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.id} className="hover:bg-[var(--lm-chip)] cursor-pointer" onClick={() => setEditing(r)}>
                    <td className={TD} onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        className="accent-[var(--brand-main)]"
                        aria-label={`Select the row of ${dateTime(r.created_at)}`}
                        checked={picked.has(r.id)}
                        onChange={() =>
                          setPicked((p) => {
                            const next = new Set(p);
                            if (!next.delete(r.id)) next.add(r.id);
                            return next;
                          })
                        }
                      />
                    </td>
                    {shown.map((c, i) => {
                      const content =
                        c.id === '$created_at' ? dateTime(r.created_at) : c.id === '$updated_at' ? dateTime(r.updated_at) : c.id === '$created_by' ? <Cell v={r.created_by} /> : c.id === '$id' ? <span className="font-mono text-[12px]">{r.id}</span> : <Cell v={r.data[c.id]} />;
                      return (
                        <td key={c.id} className={`${TD} max-w-[260px] truncate`}>
                          {i === 0 ? (
                            <button
                              type="button"
                              className="max-w-full truncate text-left hover:underline underline-offset-2"
                              aria-label={`Open the row of ${dateTime(r.created_at)}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditing(r);
                              }}
                            >
                              {content}
                            </button>
                          ) : (
                            content
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </Table>
            <div className="px-14 pb-12">
              <Pager
                page={page}
                size={size}
                total={data.total}
                onPage={(p) => {
                  setPage(p);
                  setPicked(new Set());
                }}
                onSize={(n) => {
                  setSize(n);
                  restart();
                }}
                noun={data.total === 1 ? 'row' : 'rows'}
              />
            </div>
          </div>
        )}
      </Card>

      {editing && (
        <RowDialog
          collection={name}
          fields={fields}
          sample={items}
          row={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onDelete={() => editing !== 'new' && remove([editing.id])}
          onSaved={() => {
            setEditing(null);
            reload();
            notifyBackendChanged();
          }}
        />
      )}
    </Page>
  );
}

function AddFilter({ fields, disabled, onAdd }: { fields: string[]; disabled: boolean; onAdd: (f: FilterRule) => void }) {
  return (
    <Popover
      label="Filter"
      align="left"
      width={270}
      disabled={disabled}
      button={
        <>
          <Filter className="w-14 h-14" /> Filter
        </>
      }
    >
      {(close) => (
        <FilterForm
          fields={fields}
          onAdd={(f) => {
            onAdd(f);
            close();
          }}
        />
      )}
    </Popover>
  );
}

function FilterForm({ fields, onAdd }: { fields: string[]; onAdd: (f: FilterRule) => void }) {
  const [field, setField] = useState(fields[0]);
  const [op, setOp] = useState<Op>('contains');
  const [value, setValue] = useState('');
  const bare = OPS.find((o) => o.value === op)!.bare;
  return (
    <form
      className="p-6 flex flex-col gap-8"
      onSubmit={(e) => {
        e.preventDefault();
        if (bare || value.trim()) onAdd({ field: nameOf(field), op, value: bare ? '' : value.trim() });
      }}
    >
      <select className="lm-input !h-32 !text-[13px]" aria-label="Column" value={field} onChange={(e) => setField(e.target.value)}>
        {fields.map((f) => (
          <option key={f} value={f}>
            {nameOf(f)}
          </option>
        ))}
      </select>
      <select className="lm-input !h-32 !text-[13px]" aria-label="Condition" value={op} onChange={(e) => setOp(e.target.value as Op)}>
        {OPS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {!bare && <input className="lm-input !h-32 !text-[13px]" aria-label="Value" placeholder="Value" maxLength={500} value={value} onChange={(e) => setValue(e.target.value)} autoFocus />}
      <button className="lm-btn lm-btn-dark !h-32" disabled={!bare && !value.trim()}>
        Add filter
      </button>
    </form>
  );
}

// ---------------------------------------------------------------- one row

type FieldType = 'text' | 'number' | 'yesno' | 'json';
const TYPES: { value: FieldType; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'yesno', label: 'Yes or no' },
  { value: 'json', label: 'JSON' },
];
interface Draft {
  key: string;
  type: FieldType;
  value: string;
  /** Several lines. Decided once: changing the box while someone types would lose their cursor. */
  long: boolean;
  /** Was it in the row before? An emptied field stays in the row, as empty. */
  had: boolean;
}
const typeOf = (v: unknown): FieldType => (typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'yesno' : v !== null && typeof v === 'object' ? 'json' : 'text');

function RowDialog({ collection, fields, sample, row, onClose, onDelete, onSaved }: { collection: string; fields: string[]; sample: Row[]; row: Row | null; onClose: () => void; onDelete: () => void; onSaved: () => void }) {
  const { backendId } = useMore();
  const [drafts, setDrafts] = useState<Draft[]>(() => {
    const keys = row ? [...new Set([...Object.keys(row.data), ...fields])] : fields;
    return keys.map((key) => {
      const had = !!row && key in row.data;
      const v = had ? row.data[key] : undefined;
      // An empty field takes the type other rows use for it
      const like = v ?? sample.find((r) => r.data[key] !== null && r.data[key] !== undefined)?.data[key];
      const type = typeOf(like);
      const long = [v, ...sample.map((r) => r.data[key])].some((x) => typeof x === 'string' && (x.length > 70 || x.includes('\n')));
      return { key, type, long, had, value: v === null || v === undefined ? '' : type === 'json' ? JSON.stringify(v, null, 2) : String(v) };
    });
  });
  const [name, setName] = useState('');
  const [type, setType] = useState<FieldType>('text');
  const [added, setAdded] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (key: string, value: string) => setDrafts((d) => d.map((x) => (x.key === key ? { ...x, value } : x)));

  const addField = () => {
    const key = name.trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,59}$/.test(key)) return setError('Use letters, numbers and _ for the name, and start with a letter.');
    if (drafts.some((d) => d.key === key)) return setError(`There is already a field called ${key}.`);
    setError('');
    setDrafts((d) => [...d, { key, type, long: false, value: type === 'yesno' ? 'false' : '', had: false }]);
    setName('');
    setAdded(key);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const data: Record<string, unknown> = {};
    for (const d of drafts) {
      const v = d.value;
      if (v === '' || (d.type !== 'text' && !v.trim())) {
        if (d.had) data[d.key] = d.type === 'text' && row?.data[d.key] !== null ? '' : null;
        continue;
      }
      if (d.type === 'number') {
        const n = Number(v);
        if (!Number.isFinite(n)) return setError(`${d.key} must be a number.`);
        data[d.key] = n;
      } else if (d.type === 'yesno') data[d.key] = v === 'true';
      else if (d.type === 'json') {
        try {
          data[d.key] = JSON.parse(v);
        } catch {
          return setError(`${d.key} isn’t valid JSON.`);
        }
      } else data[d.key] = v;
    }
    if (!Object.keys(data).length) return setError('Fill in at least one field.');
    setSaving(true);
    setError('');
    try {
      await ownerCall('save_row', { appId: backendId, collection, id: row?.id, data });
      toast.success(row ? 'Row saved' : 'Row added');
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} width={560} title={row ? 'Edit row' : 'Add row'} sub={row ? `Added ${dateTime(row.created_at)}${row.updated_at !== row.created_at ? `, changed ${dateTime(row.updated_at)}` : ''}` : <span className="font-mono text-[12px]">{collection}</span>}>
      <form onSubmit={save} className="flex flex-col gap-14">
        {drafts.map((d) => (
          <label key={d.key} className="block">
            <span className="flex items-center justify-between gap-8">
              <span className="font-mono text-[12px] font-medium">{d.key}</span>
              <span className="text-[11px] text-[var(--lm-ink-3)]">{TYPES.find((t) => t.value === d.type)!.label}</span>
            </span>
            <span className="block mt-6">
              {d.type === 'yesno' ? (
                <span className="flex items-center gap-10 h-34 text-[13px]">
                  <Switch on={d.value === 'true'} onChange={(on) => set(d.key, String(on))} label={d.key} /> {d.value === '' ? 'Empty' : d.value === 'true' ? 'Yes' : 'No'}
                </span>
              ) : d.type === 'json' ? (
                <textarea className="lm-input !h-auto py-8 font-mono !text-[12px] leading-[18px]" rows={Math.min(10, Math.max(3, d.value.split('\n').length))} spellCheck={false} autoFocus={d.key === added} value={d.value} onChange={(e) => set(d.key, e.target.value)} />
              ) : d.long ? (
                <textarea className="lm-input !h-auto py-8 !text-[13px] leading-[19px]" rows={4} value={d.value} onChange={(e) => set(d.key, e.target.value)} />
              ) : (
                <input className="lm-input !h-34 !text-[13px]" inputMode={d.type === 'number' ? 'decimal' : undefined} autoFocus={d.key === added} value={d.value} onChange={(e) => set(d.key, e.target.value)} />
              )}
            </span>
          </label>
        ))}
        <div className="flex flex-wrap items-end gap-8 pt-4 border-t border-[var(--lm-line)]">
          <label className="flex-1 min-w-[150px] pt-10">
            <span className="block text-[12px] text-[var(--lm-ink-3)]">Another field</span>
            <input
              className="lm-input mt-4 !h-32 font-mono !text-[12px]"
              placeholder="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                addField();
              }}
            />
          </label>
          <select className="lm-input !h-32 !w-auto !text-[12px]" aria-label="Type of the new field" value={type} onChange={(e) => setType(e.target.value as FieldType)}>
            {TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          <button type="button" className="lm-btn lm-btn-outline !h-32" onClick={addField} disabled={!name.trim()}>
            <Plus className="w-13 h-13" /> Add
          </button>
        </div>
        {error && (
          <p role="alert" className="text-[13px] text-[var(--lm-danger-ink)]">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-8">
          {row && (
            <button type="button" className="lm-btn lm-btn-ghost !text-[var(--lm-danger-ink)]" onClick={onDelete}>
              <Trash2 className="w-14 h-14" /> Delete
            </button>
          )}
          <button type="button" className="lm-btn lm-btn-outline ml-auto" onClick={onClose}>
            Cancel
          </button>
          <button className="lm-btn lm-btn-dark" disabled={saving}>
            {saving && <Spinner />} {row ? 'Save' : 'Add row'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
