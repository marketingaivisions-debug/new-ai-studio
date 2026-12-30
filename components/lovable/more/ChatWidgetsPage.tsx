'use client';

import { brand } from '@/config/brand';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ChevronRight, Headset, Mail, MessageCircle, Plus, Trash2 } from 'lucide-react';
import { ownerCall } from '@/lib/cloud/backend-client';
import { notifyChatsRead, num, useOwner, type ChatWidget, type ChatWidgetSettings } from '@/lib/cloud/more-client';
import { confirmDialog } from '@/lib/ui/confirm';
import { TurnOnCloud, useMore } from './context';
import { Card, ErrorNote, Field, Loading, Modal, Note, Page, Pill, Spinner, Switch, SwitchRow } from './ui';

type Kind = ChatWidget['kind'];
const KINDS: Record<Kind, { label: string; text: string; icon: React.ComponentType<{ className?: string }>; title: string; intro: string }> = {
  live: {
    label: 'Live chat',
    text: 'Visitors write to you while they are on your site, and you answer them here in real time.',
    icon: Headset,
    title: 'Chat with us',
    intro: 'Write to us and we’ll answer right here.',
  },
  message: {
    label: 'SMS / Email chat',
    text: 'Visitors leave their details and a message, and you answer by SMS or email. Good when nobody is online all day.',
    icon: Mail,
    title: 'Send us a message',
    intro: 'Leave a message and we’ll get back to you.',
  },
};
const MOST = 5;
const COLORS = ['#7c5cff', '#2563eb', '#0f766e', '#15803d', '#c2410c', '#be185d', '#111827'];

/** More › Chat Widgets */
export default function ChatWidgetsPage() {
  const { backendId, go, view } = useMore();
  const { data, error, loading, reload, setData } = useOwner<{ widgets: ChatWidget[] }>('chat_widgets', backendId ? { appId: backendId } : null, view);
  const [adding, setAdding] = useState(false);
  const widgets = data?.widgets ?? [];
  const id = view.startsWith('w:') ? view.slice(2) : '';
  const open = widgets.find((w) => w.id === id);

  const turn = async (w: ChatWidget, enabled: boolean) => {
    const set = (on: boolean) => setData((d) => ({ widgets: d.widgets.map((x) => (x.id === w.id ? { ...x, enabled: on } : x)) }));
    set(enabled);
    try {
      await ownerCall('save_chat_widget', { appId: backendId, id: w.id, name: w.name, settings: w.settings, enabled });
    } catch (e) {
      set(!enabled);
      toast.error((e as Error).message);
    }
  };

  const remove = async (w: ChatWidget) => {
    const has = w.chats ? `Its ${num(w.chats)} ${w.chats === 1 ? 'conversation is' : 'conversations are'} deleted too, with the contact details.` : 'It disappears from your site.';
    if (!(await confirmDialog({ title: `Delete “${w.name}”?`, message: `${has} This cannot be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    try {
      await ownerCall('delete_chat_widget', { appId: backendId, id: w.id });
      setData((d) => ({ widgets: d.widgets.filter((x) => x.id !== w.id) }));
      notifyChatsRead();
      go('widgets');
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  if (id && !open && data && !loading) {
    return (
      <Page title="Chat Widgets" back={{ label: 'Chat Widgets', onClick: () => go('widgets') }}>
        <ErrorNote text="This chat no longer exists." />
      </Page>
    );
  }
  if (open)
    return (
      <WidgetSettings
        key={open.id}
        widget={open}
        onTurn={(on) => turn(open, on)}
        onDelete={() => remove(open)}
        onSaved={(name, settings) => setData((d) => ({ widgets: d.widgets.map((x) => (x.id === open.id ? { ...x, name, settings } : x)) }))}
      />
    );

  return (
    <Page
      title="Chat Widgets"
      guide="chat-widgets"
      sub={
        <>
          A chat button in the corner of your site, so visitors can ask a question before they leave. Add one, choose how it looks and what it asks for. Conversations and numbers are in{' '}
          <button type="button" className="underline underline-offset-2 hover:text-[var(--lm-ink)]" onClick={() => go('chat-widgets')}>
            Analytics, Chat Widgets
          </button>
          .
        </>
      }
      actions={
        widgets.length ? (
          <button type="button" className="lm-btn lm-btn-accent" disabled={widgets.length >= MOST} title={widgets.length >= MOST ? `An app can have ${MOST} chats` : undefined} onClick={() => setAdding(true)}>
            <Plus className="w-14 h-14" /> Add a chat widget
          </button>
        ) : undefined
      }
    >
      {!backendId ? (
        <TurnOnCloud what="Chats and the contacts of your visitors are kept in this app’s Studio Cloud." />
      ) : error && !data ? (
        <ErrorNote text={error} onRetry={reload} />
      ) : !data ? (
        <Card>
          <Loading label="Loading chat widgets" />
        </Card>
      ) : !widgets.length ? (
        <section className="lm-card p-24 w-full max-w-[560px] mx-auto">
          <div className="flex items-center gap-12">
            <span className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0" aria-hidden>
              <MessageCircle className="w-18 h-18" />
            </span>
            <h3 className="text-[17px] font-semibold tracking-tight">Add a chat widget</h3>
          </div>
          <p className="mt-10 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">Let visitors reach you from your site. The chat shows on every page, and every conversation arrives under Analytics with the visitor’s contact details.</p>
          <ul className="mt-18 flex flex-col gap-14">
            {(['live', 'message'] as const).map((k) => {
              const K = KINDS[k];
              return (
                <li key={k} className="flex items-start gap-12">
                  <span className="w-40 h-40 rounded-10 border border-[var(--lm-line)] bg-[var(--lm-chip)] flex items-center justify-center shrink-0 text-[var(--lm-ink-2)]" aria-hidden>
                    <K.icon className="w-18 h-18" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[14px] font-medium">{K.label}</span>
                    <span className="block text-[13px] leading-[19px] text-[var(--lm-ink-2)]">{K.text}</span>
                  </span>
                </li>
              );
            })}
          </ul>
          <button type="button" className="lm-btn lm-btn-accent w-full !h-38 mt-20" onClick={() => setAdding(true)}>
            Add a chat widget
          </button>
          <p className="mt-10 text-center text-[12px] text-[var(--lm-ink-3)]">You choose which kind you want, then how it looks.</p>
        </section>
      ) : (
        <>
          {error && <ErrorNote text={error} onRetry={reload} />}
          <ul className="flex flex-col gap-10">
            {widgets.map((w) => {
              const K = KINDS[w.kind];
              return (
                <li key={w.id} className="lm-card flex items-center gap-14 pr-18 min-w-0">
                  <button type="button" className="group flex-1 min-w-0 flex items-center gap-14 p-18 pr-0 text-left rounded-[inherit]" onClick={() => go('widgets', `w:${w.id}`)}>
                    <span className="w-40 h-40 rounded-full flex items-center justify-center shrink-0" style={{ background: w.settings.color || COLORS[0] }} aria-hidden>
                      <K.icon className="w-18 h-18 text-white" />
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-8">
                        <span className="text-[14px] font-semibold truncate">{w.name}</span>
                        {!w.enabled && <Pill>Off</Pill>}
                      </span>
                      <span className="block mt-2 text-[12px] text-[var(--lm-ink-3)] truncate">
                        {K.label} · {num(w.chats ?? 0)} {w.chats === 1 ? 'conversation' : 'conversations'}
                      </span>
                    </span>
                    <ChevronRight className="w-16 h-16 shrink-0 text-[var(--lm-ink-3)] group-hover:text-[var(--lm-ink)]" aria-hidden />
                  </button>
                  <Switch on={w.enabled} onChange={(on) => turn(w, on)} label={`Show ${w.name} on the site`} />
                </li>
              );
            })}
          </ul>
          <Note>What you change here shows on your site right away. If your published site doesn’t have the chat yet, publish it once more.</Note>
        </>
      )}

      {adding && (
        <AddDialog
          taken={widgets.map((w) => w.name)}
          onClose={() => setAdding(false)}
          onAdded={async (newId) => {
            await reload();
            notifyChatsRead();
            setAdding(false);
            go('widgets', `w:${newId}`);
          }}
        />
      )}
    </Page>
  );
}

function AddDialog({ taken, onClose, onAdded }: { taken: string[]; onClose: () => void; onAdded: (id: string) => Promise<void> }) {
  const { backendId } = useMore();
  const [kind, setKind] = useState<Kind>('live');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const suggested = useMemo(() => {
    const base = KINDS[kind].label;
    let n = 1;
    while (taken.includes(n === 1 ? base : `${base} ${n}`)) n++;
    return n === 1 ? base : `${base} ${n}`;
  }, [kind, taken]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { id } = await ownerCall<{ id: string }>('save_chat_widget', { appId: backendId, kind, name: name.trim() || suggested, settings: {} });
      await onAdded(id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={() => !busy && onClose()} title="Add a chat widget" sub="Which kind of chat do you want? You can have both.">
      <form onSubmit={add} className="flex flex-col gap-16">
        <fieldset className="flex flex-col gap-8">
          <legend className="lm-sr-only">Kind of chat</legend>
          {(['live', 'message'] as const).map((k) => {
            const K = KINDS[k];
            return (
              <label key={k} className={`flex items-start gap-12 rounded-12 border px-14 py-12 cursor-pointer ${kind === k ? 'border-[var(--brand-main)]' : 'border-[var(--lm-line)] hover:border-[var(--lm-line-2)]'}`}>
                <input type="radio" name="kind" className="mt-3 accent-[var(--brand-main)]" checked={kind === k} onChange={() => setKind(k)} />
                <span className="flex-1 min-w-0">
                  <span className="text-[14px] font-medium">{K.label}</span>
                  <span className="block mt-2 text-[12px] leading-[18px] text-[var(--lm-ink-2)]">{K.text}</span>
                </span>
                <K.icon className="w-18 h-18 shrink-0 text-[var(--lm-ink-3)]" />
              </label>
            );
          })}
        </fieldset>
        <Field label="Name" hint="Only you see it." error={error}>
          <input className="lm-input" maxLength={60} placeholder={suggested} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-8">
          <button type="button" className="lm-btn lm-btn-outline" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="lm-btn lm-btn-dark" disabled={busy}>
            {busy && <Spinner />} Add chat
          </button>
        </div>
      </form>
    </Modal>
  );
}

const clean = (s: ChatWidgetSettings) => ({
  title: s.title ?? '',
  intro: s.intro ?? '',
  thanks: s.thanks ?? '',
  consent: s.consent ?? '',
  color: s.color || COLORS[0],
  side: s.side ?? 'right',
  askPhone: !!s.askPhone,
});

function WidgetSettings({ widget, onTurn, onDelete, onSaved }: { widget: ChatWidget; onTurn: (on: boolean) => void; onDelete: () => void; onSaved: (name: string, settings: ChatWidgetSettings) => void }) {
  const { backendId, go } = useMore();
  const kind = KINDS[widget.kind];
  const [name, setName] = useState(widget.name);
  const [s, setS] = useState(() => clean(widget.settings));
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof s>(key: K, value: (typeof s)[K]) => setS((old) => ({ ...old, [key]: value }));
  const dirty = name !== widget.name || JSON.stringify(s) !== JSON.stringify(clean(widget.settings));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await ownerCall('save_chat_widget', { appId: backendId, id: widget.id, name: name.trim(), settings: s, enabled: widget.enabled });
      setName(name.trim());
      onSaved(name.trim(), s);
      toast.success('Chat saved', { description: 'It shows on your site right away.' });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const back = async () => {
    if (dirty && !(await confirmDialog({ title: 'Leave without saving?', message: 'Your changes to this chat are not saved yet.', confirmLabel: 'Leave' }))) return;
    go('widgets');
  };

  return (
    <Page
      title={widget.name}
      badge={<Pill tone={widget.enabled ? 'ok' : 'off'}>{widget.enabled ? 'On your site' : 'Off'}</Pill>}
      sub={`${kind.label} · ${num(widget.chats ?? 0)} ${widget.chats === 1 ? 'conversation' : 'conversations'}`}
      back={{ label: 'Chat Widgets', onClick: back }}
      actions={
        <button type="button" className="lm-btn lm-btn-outline" onClick={() => go('chat-widgets')}>
          <MessageCircle className="w-14 h-14" /> Conversations
        </button>
      }
    >
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-16 items-start">
        <form onSubmit={save} className="flex flex-col gap-16 min-w-0">
          <Card title="Look and words" sub="How the chat looks to visitors. The picture shows each change before you save.">
            <div className="mt-14 flex flex-col gap-14">
              <Field label="Title" hint="The heading at the top of the chat window.">
                <input className="lm-input" maxLength={60} placeholder={kind.title} value={s.title} onChange={(e) => set('title', e.target.value)} />
              </Field>
              <Field label="Welcome text" hint="The first thing visitors read when they open the chat. Say how quickly you answer.">
                <textarea className="lm-input !h-[72px] py-8 resize-none" maxLength={300} placeholder={kind.intro} value={s.intro} onChange={(e) => set('intro', e.target.value)} />
              </Field>
              {widget.kind === 'message' && (
                <Field label="After sending" hint="What visitors see once their message is sent.">
                  <textarea
                    className="lm-input !h-[72px] py-8 resize-none"
                    maxLength={300}
                    placeholder="Thank you! We have your message and will get back to you soon."
                    value={s.thanks}
                    onChange={(e) => set('thanks', e.target.value)}
                  />
                </Field>
              )}
              <fieldset>
                <legend className="text-[13px] font-medium">Colour</legend>
                <div className="mt-8 flex flex-wrap items-center gap-8">
                  {COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Colour ${c}`}
                      aria-pressed={s.color === c}
                      onClick={() => set('color', c)}
                      className={`w-28 h-28 rounded-full border border-[var(--lm-line-2)] ${s.color === c ? 'outline outline-2 outline-offset-2 outline-[var(--brand-main)]' : ''}`}
                      style={{ background: c }}
                    />
                  ))}
                  <label className="relative inline-flex items-center gap-8 h-28 pl-4 pr-10 rounded-full border border-[var(--lm-line-2)] text-[12px] text-[var(--lm-ink-2)] cursor-pointer hover:text-[var(--lm-ink)] focus-within:outline focus-within:outline-2 focus-within:outline-[var(--brand-main)]">
                    <span className="w-20 h-20 rounded-full border border-[var(--lm-line-2)]" style={{ background: s.color }} aria-hidden /> Own colour
                    <input type="color" aria-label="Own colour" className="absolute inset-0 opacity-0 cursor-pointer" value={s.color} onChange={(e) => set('color', e.target.value)} />
                  </label>
                </div>
              </fieldset>
              <div className="flex items-center justify-between gap-16">
                <span className="text-[13px] font-medium" id="chat-side">
                  Corner
                </span>
                <div className="lm-seg" role="group" aria-labelledby="chat-side">
                  {(['left', 'right'] as const).map((side) => (
                    <button key={side} type="button" data-active={s.side === side} aria-pressed={s.side === side} onClick={() => set('side', side)}>
                      {side === 'left' ? 'Left' : 'Right'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </Card>

          <Card title="What visitors fill in" sub="Ask only what you need. Fewer fields means more people write to you.">
            <SwitchRow
              title="Ask for a phone number"
              hint={widget.kind === 'message' ? 'Then you can answer by SMS. Visitors leave an email address, a phone number, or both.' : 'Useful to call or text a visitor who has left. They can skip it.'}
              on={s.askPhone}
              onChange={(on) => set('askPhone', on)}
            />
            <Field label="Consent text" optional hint="With a text here, visitors tick a box before they can send. Some countries ask for this.">
              <textarea
                className="lm-input !h-[72px] py-8 resize-none"
                maxLength={300}
                placeholder="I agree that you use my details to answer my message."
                value={s.consent}
                onChange={(e) => set('consent', e.target.value)}
              />
            </Field>
          </Card>

          <Card title={`In ${brand.shortName}`}>
            <div className="mt-12 flex flex-col gap-6">
              <Field label="Name" hint="Only you see it.">
                <input className="lm-input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <SwitchRow title="Show on the site" hint="With this off, visitors don’t see the chat. Conversations you already have stay." on={widget.enabled} onChange={onTurn} />
            </div>
          </Card>

          <div className="flex items-center justify-between gap-10">
            <button type="button" className="lm-btn lm-btn-danger" onClick={onDelete}>
              <Trash2 className="w-14 h-14" /> Delete
            </button>
            <button className="lm-btn lm-btn-dark !h-36 !px-16" disabled={busy || !dirty || !name.trim()}>
              {busy && <Spinner />} Save changes
            </button>
          </div>
        </form>
        <ChatPreview widget={{ id: widget.id, kind: widget.kind, name, settings: s }} />
      </div>
    </Page>
  );
}

/** A pretend page with the real chat on it, drawn by the same script the sites use */
const PRETEND_SITE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Preview</title><style>
body{margin:0;min-height:100vh;background:#f4f5f8;font:14px system-ui}i{display:block;border-radius:8px;background:#e3e6ec}
.a{display:flex;justify-content:space-between;padding:18px 20px;background:#fff}.b{padding:26px 20px;display:grid;gap:12px}.c{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:10px}
</style></head><body><div aria-hidden="true"><div class="a"><i style="width:84px;height:16px"></i><i style="width:120px;height:16px"></i></div><div class="b"><i style="width:72%;height:26px"></i><i style="width:92%;height:12px"></i><i style="width:80%;height:12px"></i><div class="c"><i style="height:110px"></i><i style="height:110px"></i><i style="height:110px"></i><i style="height:110px"></i></div></div></div>`;

function ChatPreview({ widget }: { widget: { id: string; kind: Kind; name: string; settings: ChatWidgetSettings } }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [script, setScript] = useState('');
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // Read here and written into the frame: some browsers refuse a closed-off frame's own requests
    fetch('/studio/site.js')
      .then((r) => (r.ok ? r.text() : ''))
      .then(setScript, () => {});
  }, []);
  useEffect(() => {
    const heard = (e: MessageEvent) => {
      if (e.source === frame.current?.contentWindow && e.data?.studioChatReady) setReady(true);
    };
    window.addEventListener('message', heard);
    return () => window.removeEventListener('message', heard);
  }, []);
  const text = JSON.stringify(widget);
  useEffect(() => {
    // The frame has no address of its own (it is closed off from AI Studio), so any target is right here
    if (ready) frame.current?.contentWindow?.postMessage({ studioChat: JSON.parse(text) }, '*');
  }, [ready, text]);
  return (
    <figure className="lm-card overflow-hidden min-w-0 md:sticky md:top-18">
      <iframe
        ref={frame}
        title="How the chat looks on your site"
        className="block w-full h-[clamp(460px,calc(100dvh-180px),680px)] bg-[#f4f5f8]"
        sandbox="allow-scripts allow-forms"
        srcDoc={`${PRETEND_SITE}<script>${script.replace(/<\/(script)/gi, '<\\/$1')}</script></body></html>`}
      />
      <figcaption className="px-14 py-10 text-[12px] text-[var(--lm-ink-3)] border-t border-[var(--lm-line)]">This is how it looks on your site. Try it: nothing is sent from here.</figcaption>
    </figure>
  );
}
