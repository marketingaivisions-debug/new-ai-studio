'use client';

import InfoTip from '@/components/lovable/guide/InfoTip';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Download, Mail, MessageCircle, MessagesSquare, Phone, RotateCcw, Send, Star, Trash2, Workflow as WorkflowIcon, XCircle } from 'lucide-react';
import { ownerCall, type Connection } from '@/lib/cloud/backend-client';
import { compact, dateTime, downloadCsv, myTimeZone, notifyChatsRead, num, useOwner, useSettled, type ChatLead, type ChatMessageRow, type ChatWidget } from '@/lib/cloud/more-client';
import { confirmDialog } from '@/lib/ui/confirm';
import { TurnOnCloud, useMore } from './context';
import { Card, ColumnChooser, DateRange, Empty, ErrorNote, Loading, Modal, Page, Pager, Pill, presetRange, RefreshButton, SearchBox, Select, Spinner, Table, TableTools, TD, TH, useColumns, type Range } from './ui';
import { useWorkflows, WorkflowDialog, WorkflowList } from './workflows';
import { countryName } from './WorldMap';

interface Answer {
  loaded: number;
  opened: number;
  rated: number;
  rating: number | null;
  total: number;
  items: ChatLead[];
}

// This table has the most columns: less space between them, so all six fit
const CELL = `${TD} !px-8`;
const COLUMNS = [
  { id: 'at', label: 'Created at', always: true },
  { id: 'contact', label: 'Contact' },
  { id: 'email', label: 'Email' },
  { id: 'phone', label: 'Phone' },
  { id: 'kind', label: 'Chat type' },
  { id: 'status', label: 'Status' },
  { id: 'page', label: 'Page', off: true },
  { id: 'country', label: 'Country', off: true },
];
const KIND = { live: 'Live chat', message: 'SMS / Email' } as const;

/** More › Analytics › Chat Widgets */
export default function ChatLeadsPage() {
  const { backendId, go } = useMore();
  const [range, setRange] = useState<Range>(() => presetRange('30d'));
  const [widget, setWidget] = useState('');
  const [search, setSearch] = useState('');
  const asked = useSettled(search.trim());
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<ChatLead | null>(null);
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const columns = useColumns('chat-leads', COLUMNS);
  const has = (id: string) => columns.shown.has(id);
  const filter = { appId: backendId, widget: widget || null, from: range.from, to: range.to, tz: myTimeZone(), search: asked };
  const { data, error, loading, reload, setData } = useOwner<Answer>('chat_leads', backendId ? { ...filter, page, size } : null);
  const { data: have } = useOwner<{ widgets: ChatWidget[] }>('chat_widgets', backendId ? { appId: backendId } : null);
  const workflows = useWorkflows(backendId);

  const change =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setPage(1);
      setPicked(new Set());
    };

  const remove = async (ids: string[]) => {
    const many = ids.length > 1;
    if (!(await confirmDialog({ title: many ? `Delete ${ids.length} chats?` : 'Delete this chat?', message: 'The messages and contact details are deleted too. This cannot be undone.', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await ownerCall('delete_chats', { appId: backendId, ids });
      setOpen(null);
      setPicked(new Set());
      if (data && page > 1 && ids.length >= data.items.length) setPage(page - 1);
      else reload();
      notifyChatsRead();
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
          const part = await ownerCall<Answer>('chat_leads', { ...filter, page: p, size: 100 });
          rows.push(...part.items);
          if (!part.items.length || rows.length >= part.total) break;
        }
      }
      downloadCsv(
        `chat-leads-${range.from}-to-${range.to}`,
        ['Created at', 'Widget', 'Chat type', 'Name', 'Email', 'Phone', 'Status', 'Messages', 'Rating', 'Feedback', 'Page', 'Country'],
        rows.map((r) => [r.created_at, r.widget, KIND[r.kind], r.name, r.email, r.phone, r.status, r.messages, r.rating, r.feedback, r.page, r.country ? countryName(r.country) : ''])
      );
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const widgets = have?.widgets ?? [];
  const items = data?.items ?? [];
  const all = items.length > 0 && items.every((i) => picked.has(i.id));
  const tiles = [
    { label: 'Loaded', value: data?.loaded ? compact(data.loaded) : '—', hint: 'How often a page with the chat button was opened' },
    { label: 'Opened', value: data?.opened ? compact(data.opened) : '—', hint: 'How often a visitor opened the chat' },
    { label: 'Feedback', value: data?.rating ? `${data.rating} / 5` : '—', hint: data?.rated ? `From ${num(data.rated)} ${data.rated === 1 ? 'rating' : 'ratings'}` : 'What visitors think of the chat, once they rate it' },
  ];

  return (
    <Page title="Chat widget leads" badge={data && <Pill tone="brand">Total leads {num(data.total)}</Pill>} guide="chat-leads" sub="Every chat a visitor starts on your app lands here, with the contact details they left. Open one to read it and answer while they are still interested, or export the list to follow up later.">
      {!backendId ? (
        <TurnOnCloud what="Chats and the contact details visitors leave are kept in your app's own backend." />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-8">
            <Select label="Widget" value={widget} onChange={change(setWidget)} options={[{ value: '', label: 'All widgets' }, ...widgets.map((w) => ({ value: w.id, label: w.name }))]} />
            <button type="button" className="lm-btn lm-btn-outline" disabled={!widgets.length} title={widgets.length ? undefined : 'Available once your app has a chat widget'} onClick={() => setCreating(true)}>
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

          <dl className="grid grid-cols-3 gap-8 md:gap-12">
            {tiles.map((t) => (
              <div key={t.label} className="lm-card px-12 md:px-16 py-12 min-w-0">
                <dt className="text-[13px] text-[var(--lm-ink-2)]">
                  {t.label} <InfoTip about={t.label}>{`${t.hint}.`}</InfoTip>
                </dt>
                <dd className="mt-4 text-[20px] md:text-[24px] leading-[30px] font-semibold tracking-tight whitespace-nowrap">{t.value}</dd>
              </div>
            ))}
          </dl>

          <Card
            title="All leads"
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
                <SearchBox className="w-full md:w-[180px]" value={search} onChange={change(setSearch)} placeholder="Search leads" />
                <ColumnChooser columns={columns} />
                <button type="button" className="lm-btn lm-btn-outline" onClick={() => save()} disabled={!items.length || exporting}>
                  {exporting ? <Spinner /> : <Download className="w-14 h-14" />} Export
                </button>
              </TableTools>
            }
          >
            {!data ? (
              !error && <Loading label="Loading leads" />
            ) : !items.length ? (
              <Empty
                icon={<MessagesSquare className="w-20 h-20" />}
                title={asked ? 'No matches' : widgets.length ? 'No leads in these dates' : 'No leads yet'}
                action={
                  !widgets.length && (
                    <button type="button" className="lm-btn lm-btn-outline" onClick={() => go('widgets')}>
                      <MessageCircle className="w-14 h-14" /> Add a chat widget
                    </button>
                  )
                }
              >
                {asked ? `No chat has “${asked}” in its contact details.` : widgets.length ? 'Choose other dates or another widget.' : 'When a visitor starts a chat, it shows here with their contact details. Add a chat button to your app first, then publish.'}
              </Empty>
            ) : (
              <div className={`mt-10 transition-opacity ${loading ? 'opacity-60' : ''}`}>
                <Table label="Leads" minWidth={270 + columns.shown.size * 85}>
                  <thead>
                    <tr>
                      <th scope="col" className={`${TH} !px-4 w-30`}>
                        <input type="checkbox" className="accent-[var(--brand-main)]" aria-label="Select all on this page" checked={all} onChange={() => setPicked(all ? new Set() : new Set(items.map((i) => i.id)))} />
                      </th>
                      {COLUMNS.filter((c) => has(c.id)).map((c) => (
                        <th key={c.id} scope="col" className={`${TH} !px-8`}>
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((i) => (
                      <tr key={i.id} className="hover:bg-[var(--lm-chip)] cursor-pointer" onClick={() => setOpen(i)}>
                        <td className={`${CELL} !px-4`} onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            className="accent-[var(--brand-main)]"
                            aria-label={`Select the chat of ${dateTime(i.created_at)}`}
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
                        <td className={`${CELL} whitespace-nowrap`}>
                          <button
                            type="button"
                            className={`inline-flex items-center gap-6 hover:underline underline-offset-2 ${i.unread ? 'font-semibold' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpen(i);
                            }}
                          >
                            {i.unread > 0 && <span className="w-7 h-7 rounded-full bg-[var(--lm-brand)]" aria-hidden />}
                            {dateTime(i.created_at)}
                            {i.unread > 0 && <span className="lm-sr-only">, {i.unread} unread</span>}
                          </button>
                        </td>
                        {has('contact') && <td className={`${CELL} max-w-[180px] truncate`}>{i.name || <span className="text-[var(--lm-ink-3)]">No name</span>}</td>}
                        {has('email') && <td className={`${CELL} max-w-[200px] truncate`}>{i.email || '—'}</td>}
                        {has('phone') && <td className={`${CELL} whitespace-nowrap`}>{i.phone || '—'}</td>}
                        {has('kind') && <td className={`${CELL} whitespace-nowrap`}>{KIND[i.kind]}</td>}
                        {has('status') && (
                          <td className={CELL}>
                            <Pill tone={i.status === 'open' ? 'ok' : 'off'}>{i.status === 'open' ? 'Open' : 'Closed'}</Pill>
                          </td>
                        )}
                        {has('page') && <td className={`${CELL} max-w-[160px] truncate`}>{i.page || '—'}</td>}
                        {has('country') && <td className={CELL}>{i.country ? countryName(i.country) : '—'}</td>}
                      </tr>
                    ))}
                  </tbody>
                </Table>
                <Pager page={page} size={size} total={data.total} onPage={setPage} onSize={change(setSize)} noun={data.total === 1 ? 'lead' : 'leads'} />
              </div>
            )}
          </Card>

          <WorkflowList event="chat" forms={[]} state={workflows} />
        </>
      )}

      {open && (
        <Conversation
          key={open.id}
          lead={open}
          onClose={() => setOpen(null)}
          onDelete={() => remove([open.id])}
          onChange={(patch) => setData((d) => ({ ...d, items: d.items.map((i) => (i.id === open.id ? { ...i, ...patch } : i)) }))}
        />
      )}
      {creating && (
        <WorkflowDialog
          event="chat"
          forms={[]}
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

/** One chat: what was said, and a place to answer. New messages arrive while it is open. */
function Conversation({ lead, onClose, onDelete, onChange }: { lead: ChatLead; onClose: () => void; onDelete: () => void; onChange: (patch: Partial<ChatLead>) => void }) {
  const { backendId, go } = useMore();
  const [chat, setChat] = useState(lead);
  const [messages, setMessages] = useState<ChatMessageRow[] | null>(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const last = useRef(0);
  const end = useRef<HTMLDivElement>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const byEmail = chat.kind === 'message';
  const { data: accounts } = useOwner<{ connections: Connection[] }>('connections', byEmail ? { refresh: false } : null);
  const gmail = !!accounts?.connections.some((c) => c.toolkit === 'gmail' && c.status === 'ACTIVE');

  const add = useCallback((more: ChatMessageRow[]) => {
    setMessages((m) => {
      const seen = new Set((m ?? []).map((x) => x.id));
      return [...(m ?? []), ...more.filter((x) => !seen.has(x.id))].sort((a, b) => a.id - b.id);
    });
    last.current = Math.max(last.current, ...more.map((m) => m.id));
  }, []);

  const load = useCallback(async () => {
    try {
      const r = await ownerCall<{ chat: ChatLead; messages: ChatMessageRow[] }>('chat_open', { appId: backendId, chat: lead.id, after: last.current });
      setChat(r.chat);
      add(r.messages);
      setError('');
      if (r.messages.length) {
        change.current({ unread: 0, status: r.chat.status, rating: r.chat.rating });
        notifyChatsRead();
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, [backendId, lead.id, add]);

  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 4000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages?.length]);

  const send = async () => {
    const message = text.trim();
    if (!message || sending) return;
    setSending(true);
    try {
      const r = await ownerCall<{ message: ChatMessageRow }>('chat_reply', { appId: backendId, chat: chat.id, message, ...(byEmail ? { via: 'email' } : {}) });
      add([r.message]);
      setText('');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSending(false);
    }
  };
  const close = async (closed: boolean) => {
    try {
      const { status } = await ownerCall<{ status: 'open' | 'closed' }>('chat_status', { appId: backendId, chat: chat.id, closed });
      change.current({ status });
      load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const canWrite = chat.status === 'open' && (!byEmail || (gmail && !!chat.email));
  return (
    <Modal
      open
      onClose={onClose}
      width={580}
      title={chat.name || chat.email || chat.phone || 'Visitor'}
      sub={
        <span className="flex flex-wrap items-center gap-x-12 gap-y-4">
          <span>
            {KIND[chat.kind]} · {dateTime(chat.created_at)}
          </span>
          {chat.email && (
            <a className="inline-flex items-center gap-4 hover:text-[var(--lm-ink)] underline underline-offset-2" href={`mailto:${encodeURIComponent(chat.email)}`}>
              <Mail className="w-12 h-12" /> {chat.email}
            </a>
          )}
          {chat.phone && (
            <a className="inline-flex items-center gap-4 hover:text-[var(--lm-ink)] underline underline-offset-2" href={`tel:${chat.phone.replace(/[^\d+]/g, '')}`}>
              <Phone className="w-12 h-12" /> {chat.phone}
            </a>
          )}
        </span>
      }
    >
      {(chat.page || chat.country || chat.rating) && (
        <div className="mb-10 flex flex-wrap items-center gap-6 text-[12px]">
          {chat.page && <Pill>On {chat.page}</Pill>}
          {chat.country && <Pill>{countryName(chat.country)}</Pill>}
          {chat.source === 'preview' && <Pill>From the preview</Pill>}
          {chat.rating && (
            <Pill tone="warn" title={chat.feedback ?? undefined}>
              <Star className="w-11 h-11" /> {chat.rating} of 5
            </Pill>
          )}
        </div>
      )}
      {chat.feedback && <p className="mb-10 text-[13px] leading-[19px] text-[var(--lm-ink-2)]">“{chat.feedback}”</p>}
      <div className="h-[min(340px,46dvh)] overflow-y-auto lm-scroll rounded-12 bg-[var(--lm-bg)] border border-[var(--lm-line)] p-12 flex flex-col gap-8" role="log" aria-label="Messages" tabIndex={0}>
        {messages === null && !error && <Loading label="Loading messages" />}
        {error && <ErrorNote text={error} onRetry={load} />}
        {messages?.map((m) =>
          m.sender === 'system' ? (
            <div key={m.id} className="self-center text-[12px] text-[var(--lm-ink-3)]">
              {m.body}
            </div>
          ) : (
            <div key={m.id} className={`max-w-[82%] ${m.sender === 'owner' ? 'self-end' : 'self-start'}`}>
              <div className={`rounded-12 px-12 py-8 text-[13px] leading-[20px] whitespace-pre-wrap break-words ${m.sender === 'owner' ? 'bg-[#6d4ae6] text-white' : 'bg-[var(--lm-raised)]'}`}>{m.body}</div>
              <div className={`mt-2 text-[11px] text-[var(--lm-ink-3)] ${m.sender === 'owner' ? 'text-right' : ''}`}>
                {m.sender === 'owner' ? 'You · ' : ''}
                {new Date(m.created_at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
              </div>
            </div>
          )
        )}
        <div ref={end} />
      </div>

      {canWrite ? (
        <form
          className="mt-12 flex items-end gap-8"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <textarea
            className="lm-input !h-auto min-h-[40px] max-h-[140px] py-8 resize-y"
            rows={2}
            maxLength={4000}
            aria-label="Your answer"
            placeholder={byEmail ? `Answer by email to ${chat.email}` : 'Write an answer. The visitor sees it in the chat.'}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              send();
            }}
          />
          <button className="lm-btn lm-btn-dark !h-40" disabled={!text.trim() || sending}>
            {sending ? <Spinner /> : <Send className="w-14 h-14" />} Send
          </button>
        </form>
      ) : chat.status === 'closed' ? (
        <p className="mt-12 text-[13px] text-[var(--lm-ink-3)]">This chat is closed. Open it again to answer.</p>
      ) : (
        byEmail && (
          <div className="mt-12 flex flex-wrap items-center justify-between gap-10 text-[13px] leading-[19px] text-[var(--lm-ink-2)]">
            <span className="flex-1 min-w-[220px]">{chat.email ? 'This visitor waits for an answer by email. Connect Gmail to answer from here, or write from your own mail app.' : 'This visitor left a phone number: call or text them from your phone.'}</span>
            {chat.email && (
              <button
                type="button"
                className="lm-btn lm-btn-outline"
                onClick={() => {
                  onClose();
                  go('connectors');
                }}
              >
                Connect Gmail
              </button>
            )}
          </div>
        )
      )}

      <div className="mt-14 flex flex-wrap items-center gap-8">
        <button type="button" className="lm-btn lm-btn-ghost !text-[var(--lm-danger-ink)]" onClick={onDelete}>
          <Trash2 className="w-14 h-14" /> Delete
        </button>
        <button type="button" className="lm-btn lm-btn-outline ml-auto" onClick={() => close(chat.status === 'open')}>
          {chat.status === 'open' ? <XCircle className="w-14 h-14" /> : <RotateCcw className="w-14 h-14" />} {chat.status === 'open' ? 'Close chat' : 'Open again'}
        </button>
      </div>
    </Modal>
  );
}
