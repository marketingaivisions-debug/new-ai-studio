'use client';

import LearnButton from '@/components/lovable/guide/LearnButton';
import { brand } from '@/config/brand';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  Check,
  CheckCircle2,
  Clock3,
  Cloud,
  Copy,
  ExternalLink,
  History,
  ListPlus,
  MessageCircleQuestion,
  MoreVertical,
  MousePointerClick,
  Pencil,
  Plug,
  RotateCw,
  Send,
  ThumbsDown,
  ThumbsUp,
  Undo2,
  X,
} from 'lucide-react';
import type { ChatConnect, ChatQuestion } from '@/lib/ai/chat-extras';
import { connectorById } from '@/lib/cloud/connectors';
import { imageDataUrl, type PromptImage } from '@/lib/ai/prompt-images';
import { Menu, MenuItem } from './publish/parts';

const ICON_BTN =
  'inline-flex items-center justify-center w-28 h-28 rounded-8 text-[var(--lm-ink-3)] hover:text-[var(--lm-ink)] hover:bg-[var(--lm-chip)] disabled:opacity-40 disabled:pointer-events-none transition-colors';

/** Copies text: the clipboard API, or the older way where a browser blocks that */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // blocked: fall back below
  }
  const box = document.createElement('textarea');
  box.value = text;
  box.setAttribute('readonly', '');
  box.style.position = 'fixed';
  box.style.opacity = '0';
  document.body.appendChild(box);
  box.select();
  const ok = document.execCommand('copy');
  box.remove();
  if (!ok) throw new Error('copy failed');
}

// ---------- the buttons under the person's own prompt ----------

/**
 * Under each prompt the person sent: Copy, Edit (back into the message box, sent only when they click Send), Retry
 * (sends the same prompt again, on this click) and Rewind (the app as it was before this prompt).
 */
export function PromptActions({
  text,
  onEdit,
  onRetry,
  onRewind,
  busy,
}: {
  text: string;
  onEdit: () => void;
  onRetry: () => void;
  /** Leave out when there is no earlier version to go back to */
  onRewind?: () => void;
  /** A build is running: Retry and Rewind wait for it */
  busy?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await copyText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Couldn’t copy. Select the text and copy it instead.');
    }
  };
  return (
    <div className="flex items-center gap-2 -mr-6" role="group" aria-label="Prompt actions">
      <button type="button" className={ICON_BTN} onClick={copy} aria-label="Copy prompt" title={copied ? 'Copied' : 'Copy'}>
        {copied ? <Check className="w-15 h-15 text-[var(--lm-ok)]" /> : <Copy className="w-15 h-15" />}
      </button>
      <button type="button" className={ICON_BTN} onClick={onEdit} aria-label="Edit prompt" title="Edit: puts it back in the message box">
        <Pencil className="w-15 h-15" />
      </button>
      <button
        type="button"
        className={ICON_BTN}
        onClick={onRetry}
        disabled={busy}
        aria-label="Retry prompt"
        title={busy ? 'Wait for the current build to finish' : 'Retry: send this prompt again'}
      >
        <RotateCw className="w-15 h-15" />
      </button>
      {onRewind && (
        <button
          type="button"
          className={ICON_BTN}
          onClick={onRewind}
          disabled={busy}
          aria-label="Rewind to before this prompt"
          title={busy ? 'Wait for the current build to finish' : 'Rewind: the app as it was before this prompt'}
        >
          <Undo2 className="w-15 h-15" />
        </button>
      )}
    </div>
  );
}

// ---------- the buttons under an AI reply ----------

const FEEDBACK = 'ai-studio.chat-feedback';
type Vote = 'up' | 'down';

function loadVote(id: string): Vote | null {
  try {
    const v = JSON.parse(localStorage.getItem(FEEDBACK) || '{}')[id];
    return v === 'up' || v === 'down' ? v : null;
  } catch {
    return null;
  }
}

function saveVote(id: string, vote: Vote | null) {
  try {
    const all = JSON.parse(localStorage.getItem(FEEDBACK) || '{}');
    if (vote) all[id] = vote;
    else delete all[id];
    // keep the newest 300 only
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 300))) delete all[k];
    localStorage.setItem(FEEDBACK, JSON.stringify(all));
  } catch {}
}

/** Undo, copy, thumbs up and down, and a menu with Try again and History */
export function MessageActions({
  id,
  text,
  onUndo,
  onRetry,
  onHistory,
}: {
  /** Stable id for this reply (the project and the time it was written) */
  id: string;
  text: string;
  /** Goes back to the version before this change; leave out when there is nothing to undo */
  onUndo?: () => void;
  onRetry?: () => void;
  onHistory?: () => void;
}) {
  const [vote, setVote] = useState<Vote | null>(() => (typeof window === 'undefined' ? null : loadVote(id)));
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await copyText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Couldn’t copy. Select the text and copy it instead.');
    }
  };
  const give = (v: Vote) => {
    const next = vote === v ? null : v;
    setVote(next);
    saveVote(id, next);
    if (next) toast.success(next === 'up' ? 'Thanks! Glad that worked.' : `Thanks for telling us. Tell ${brand.shortName} what to fix and it will try again.`);
  };

  return (
    <div className="mt-8 flex items-center gap-2 -ml-6" role="group" aria-label="Reply actions">
      {onUndo && (
        <button type="button" className={ICON_BTN} onClick={onUndo} aria-label="Undo this change" title="Undo this change">
          <Undo2 className="w-15 h-15" />
        </button>
      )}
      <button type="button" className={ICON_BTN} onClick={copy} aria-label="Copy" title={copied ? 'Copied' : 'Copy'}>
        {copied ? <Check className="w-15 h-15 text-[var(--lm-ok)]" /> : <Copy className="w-15 h-15" />}
      </button>
      <span className="w-px h-14 bg-[var(--lm-line)] mx-4" aria-hidden />
      <button type="button" className={`${ICON_BTN} ${vote === 'up' ? '!text-[var(--lm-ink)]' : ''}`} onClick={() => give('up')} aria-pressed={vote === 'up'} aria-label="Good reply" title="Good reply">
        <ThumbsUp className={`w-15 h-15 ${vote === 'up' ? 'fill-current' : ''}`} />
      </button>
      <button type="button" className={`${ICON_BTN} ${vote === 'down' ? '!text-[var(--lm-ink)]' : ''}`} onClick={() => give('down')} aria-pressed={vote === 'down'} aria-label="Bad reply" title="Bad reply">
        <ThumbsDown className={`w-15 h-15 ${vote === 'down' ? 'fill-current' : ''}`} />
      </button>
      {(onRetry || onHistory) && (
        <Menu label="More" className={ICON_BTN} align="left" button={<MoreVertical className="w-15 h-15" />}>
          {(close) => (
            <>
              {onRetry && (
                <MenuItem
                  icon={<RotateCw />}
                  onClick={() => {
                    close();
                    onRetry();
                  }}
                >
                  Try again
                </MenuItem>
              )}
              {onHistory && (
                <MenuItem
                  icon={<History />}
                  onClick={() => {
                    close();
                    onHistory();
                  }}
                >
                  Version history
                </MenuItem>
              )}
            </>
          )}
        </Menu>
      )}
    </div>
  );
}

// ---------- the AI asks before it builds ----------

export function QuestionCard({ question, answered, onAnswer }: { question: ChatQuestion; answered?: string; onAnswer: (answer: string) => void }) {
  const [other, setOther] = useState('');
  const [typing, setTyping] = useState(false);
  const done = answered !== undefined;
  return (
    <div className="mt-10 lm-card !rounded-16 p-14">
      <div className="flex items-start gap-8">
        <MessageCircleQuestion className="w-16 h-16 mt-2 shrink-0 text-[var(--lm-brand)]" aria-hidden />
        <div className="text-[14px] leading-[21px] font-medium">{question.text}</div>
      </div>
      {done ? (
        <div className="mt-10 ml-24 inline-flex items-center gap-6 text-[13px] text-[var(--lm-ink-2)]">
          <Check className="w-14 h-14 text-[var(--lm-ok)]" /> {answered}
        </div>
      ) : (
        <div className="mt-12 flex flex-col gap-6">
          {question.options.map((o) => (
            <button
              key={o}
              type="button"
              onClick={() => onAnswer(o)}
              className="w-full text-left px-12 py-9 rounded-10 border-1 border-solid border-[var(--lm-line)] bg-[var(--lm-surface)] text-[13px] leading-[18px] hover:border-[var(--lm-brand)] hover:bg-[var(--lm-chip)] transition-colors cursor-pointer"
            >
              {o}
            </button>
          ))}
          {typing ? (
            <form
              className="flex gap-6"
              onSubmit={(e) => {
                e.preventDefault();
                if (other.trim()) onAnswer(other.trim());
              }}
            >
              <input
                autoFocus
                value={other}
                onChange={(e) => setOther(e.target.value)}
                placeholder="Type your answer"
                className="lm-input flex-1 min-w-0 !h-36 text-[13px]"
                aria-label="Your answer"
              />
              <button type="submit" className="lm-btn lm-btn-accent !h-36 !w-36 !px-0 justify-center" disabled={!other.trim()} aria-label="Put the answer in the message box" title="Put the answer in the message box (you send it with Send)">
                <Send className="w-14 h-14" />
              </button>
            </form>
          ) : (
            <button type="button" onClick={() => setTyping(true)} className="self-start inline-flex items-center gap-6 px-4 py-4 text-[13px] text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)] cursor-pointer">
              <Pencil className="w-13 h-13" /> Something else…
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ---------- a service the app needs ----------

export function ConnectCard({ connect, connected, onConnect }: { connect: ChatConnect; connected: boolean; onConnect: () => void }) {
  const cloud = connect.service === 'cloud' || connect.service === 'supabase';
  const def = cloud ? null : connectorById(connect.service);
  const name = cloud ? `${brand.shortName} Cloud` : def?.name ?? connect.service;
  return (
    <div className="mt-10 lm-card !rounded-16 p-12 flex items-center gap-12">
      <span className="w-36 h-36 rounded-10 shrink-0 flex items-center justify-center bg-[var(--lm-chip)] text-[var(--lm-ink-2)]" aria-hidden>
        {cloud ? <Cloud className="w-18 h-18" /> : <Plug className="w-18 h-18" />}
      </span>
      <div className="flex-1 min-w-0">
        <div className="text-[13px] font-semibold">{cloud ? 'Connect to the cloud' : `Connect ${name}`}</div>
        <div className="text-[12px] leading-[17px] text-[var(--lm-ink-3)] line-clamp-2">
          {connect.reason || (cloud ? 'A database, sign-in and file storage for your app, in one click.' : def?.description)}
        </div>
      </div>
      {connected ? (
        <span className="inline-flex items-center gap-4 text-[12px] font-medium text-[var(--lm-ok)] shrink-0">
          <CheckCircle2 className="w-14 h-14" /> Connected
        </span>
      ) : (
        <button type="button" className="lm-btn lm-btn-accent !h-32 !px-12 shrink-0" onClick={onConnect}>
          Connect
        </button>
      )}
    </div>
  );
}

// ---------- the website went live ----------

export function PublishedCard({ url }: { url: string }) {
  const host = url.replace(/^https?:\/\//, '').replace(/\/$/, '');
  return (
    <div className="mt-2 lm-card !rounded-16 p-14 w-full max-w-[320px]">
      <div className="text-[14px] font-semibold">Site published</div>
      <div className="mt-8 flex items-center gap-8 min-w-0">
        <CheckCircle2 className="w-16 h-16 shrink-0 text-[var(--lm-ok)]" aria-hidden />
        <span className="text-[13px] text-[var(--lm-ink-2)] truncate" title={host}>
          {host}
        </span>
      </div>
      <a href={url} target="_blank" rel="noopener noreferrer" className="mt-12 lm-btn lm-btn-outline w-full justify-center !h-36">
        View site <ExternalLink className="w-13 h-13" />
      </a>
    </div>
  );
}

// ---------- next steps, one click to send ----------

export function SuggestionChips({ items, onPick, disabled }: { items: string[]; onPick: (text: string) => void; disabled?: boolean }) {
  if (!items.length) return null;
  return (
    <div className="lm-suggest-row mb-8" role="list" aria-label="Suggested next steps">
      {items.map((s) => (
        <button key={s} role="listitem" type="button" disabled={disabled} className="lm-suggest" onClick={() => onPick(s)} title={s}>
          {s}
        </button>
      ))}
    </div>
  );
}

// ---------- messages waiting for the AI ----------

export interface QueuedPrompt {
  id: string;
  text: string;
  images: PromptImage[];
}

export function QueueList({ items, onRemove, onEdit, onSendNow, canSendNow }: { items: QueuedPrompt[]; onRemove: (id: string) => void; onEdit: (id: string) => void; onSendNow: (id: string) => void; canSendNow: boolean }) {
  if (!items.length) return null;
  return (
    <div className="mb-8 rounded-14 border-1 border-solid border-[var(--lm-line)] bg-[var(--lm-surface)] overflow-hidden" aria-label="Queued messages">
      <div className="flex items-center gap-6 px-12 h-30 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--lm-ink-3)] border-b border-[var(--lm-line)]">
        <ListPlus className="w-12 h-12" /> Kept for later · nothing is sent until you click Send
      </div>
      <ol className="max-h-[132px] overflow-y-auto lm-scroll">
        {items.map((q, i) => (
          <li key={q.id} className="group flex items-center gap-8 pl-12 pr-6 py-6 border-b border-[var(--lm-line)] last:border-b-0">
            <span className="w-18 h-18 rounded-full bg-[var(--lm-chip)] text-[10px] font-semibold flex items-center justify-center shrink-0 text-[var(--lm-ink-2)]">{i + 1}</span>
            {q.images.length > 0 && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={imageDataUrl(q.images[0])} alt="" className="w-20 h-20 rounded-4 object-cover shrink-0" />
            )}
            <span className="flex-1 min-w-0 text-[13px] truncate" title={q.text}>
              {q.text}
            </span>
            {!canSendNow && <Clock3 className="w-13 h-13 text-[var(--lm-ink-3)] shrink-0" aria-label="Waiting" />}
            <span className="flex shrink-0 opacity-70 group-hover:opacity-100">
              {canSendNow && (
                <button type="button" className={ICON_BTN} onClick={() => onSendNow(q.id)} aria-label="Send" title="Send">
                  <Send className="w-13 h-13" />
                </button>
              )}
              <button type="button" className={ICON_BTN} onClick={() => onEdit(q.id)} aria-label="Edit" title="Move back to the box to edit">
                <Pencil className="w-13 h-13" />
              </button>
              <button type="button" className={ICON_BTN} onClick={() => onRemove(q.id)} aria-label="Remove from the queue" title="Remove">
                <X className="w-14 h-14" />
              </button>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ---------- Visual edits, in place of the chat ----------

export function VisualEditsPanel({ onClose, picked }: { onClose: () => void; picked: string[] }) {
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex items-center justify-between px-16 h-48 shrink-0">
        <h2 className="text-[15px] font-semibold">Visual edits</h2>
        <button type="button" className="lm-btn lm-btn-outline !h-30 !px-12" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="flex-1 flex flex-col items-center justify-center text-center px-24 gap-8">
        <span className="w-44 h-44 rounded-14 bg-[var(--lm-chip)] flex items-center justify-center mb-4" aria-hidden>
          <MousePointerClick className="w-20 h-20 text-[var(--lm-ink-2)]" />
        </span>
        {picked.length === 1 ? (
          <>
            <div className="text-[15px] font-semibold">Editing the {picked[0].toLowerCase()}</div>
            <div className="text-[13px] leading-[19px] text-[var(--lm-ink-3)] max-w-[260px]">
              Change its text, colours, size and spacing in the panel next to it on the page, or describe the change below. Hold <kbd className="lm-kbd">{mac ? '⌘' : 'Ctrl'}</kbd> and click to select more.
            </div>
          </>
        ) : picked.length > 1 ? (
          <>
            <div className="text-[15px] font-semibold">Editing {picked.length} parts together</div>
            <div className="flex flex-wrap justify-center gap-4 max-w-[280px]">
              {picked.map((name, i) => (
                <span key={i} className="lm-suggest !h-24 !px-8 !text-[12px] pointer-events-none">
                  {i + 1}. {name}
                </span>
              ))}
            </div>
            <div className="text-[13px] leading-[19px] text-[var(--lm-ink-3)] max-w-[260px]">
              Changes in the panel on the page apply to all of them. Hold <kbd className="lm-kbd">{mac ? '⌘' : 'Ctrl'}</kbd> and click a part to add or remove it.
            </div>
          </>
        ) : (
          <>
            <div className="text-[15px] font-semibold">Select elements to edit and style visually</div>
            <div className="text-[13px] leading-[19px] text-[var(--lm-ink-3)] max-w-[260px]">
              Click anything on the page to change it. Hold <kbd className="lm-kbd">{mac ? '⌘' : 'Ctrl'}</kbd> and click to select several. Use the Text tool on the page to type over words. Press <kbd className="lm-kbd">{mac ? '⌘' : 'Ctrl'}</kbd> <kbd className="lm-kbd">.</kbd> to hide the tools.
            </div>
          </>
        )}
        <LearnButton guide="visual-edits" className="mt-8" />
      </div>
    </div>
  );
}


