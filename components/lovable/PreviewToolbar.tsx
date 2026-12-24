'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Contrast,
  Ellipsis,
  EyeOff,
  MessageCircle,
  Minimize2,
  Moon,
  Pencil,
  Send,
  SquareMousePointer,
  Sun,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

/**
 * The floating edit toolbar over the preview: pick a part of the app and change it, type over text, draw
 * on the page, or leave a comment, plus the preview's theme. It talks to the helper inside the preview
 * (lib/sandbox/studio-bridge.ts) with messages marked "ai-studio". Changes become a precise request to
 * the AI, except plain text edits, which are written straight into the code when the text is found.
 */

type Mode = 'select' | 'text' | 'draw' | 'comment' | null;
type Theme = 'auto' | 'light' | 'dark';

export interface PickedElement {
  name: string;
  tag: string;
  selector: string;
  className: string;
  text: string;
  ownText: string;
  textOnly: boolean;
  src: string | null;
  html: string;
  rect: { x: number; y: number; width: number; height: number };
  style: Record<string, string>;
}

const TAG = 'ai-studio';
const SAVED = 'ai-studio.preview-toolbar';

function loadPrefs(): { theme: Theme; shortcuts: boolean; minimized: boolean } {
  try {
    const p = JSON.parse(localStorage.getItem(SAVED) || '{}');
    return { theme: ['auto', 'light', 'dark'].includes(p.theme) ? p.theme : 'auto', shortcuts: !!p.shortcuts, minimized: !!p.minimized };
  } catch {
    return { theme: 'auto', shortcuts: false, minimized: false };
  }
}

/** "rgb(12, 34, 56)" → "#0c2238"; transparent colours give null */
function toHex(color: string | undefined): string | null {
  const m = color?.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/);
  if (!m) return null;
  if (m[4] !== undefined && Number(m[4]) === 0) return null;
  return '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('');
}

/** A short description of the element for the AI */
function describe(el: PickedElement): string {
  const bits = [`the ${el.name.toLowerCase()} (<${el.tag}>`];
  if (el.className) bits.push(` with classes "${el.className.slice(0, 160)}"`);
  bits.push(')');
  if (el.text) bits.push(` that says "${el.text.slice(0, 160)}"`);
  else if (el.src) bits.push(` showing ${el.src.slice(0, 160)}`);
  return bits.join('');
}

export default function PreviewToolbar({
  frame,
  onAsk,
  onTextEdit,
  disabled = false,
  selectOn,
  onSelectChange,
  onPickedChange,
}: {
  frame: RefObject<HTMLIFrameElement | null>;
  /** Sends a request to the AI in the chat */
  onAsk: (text: string) => void;
  /** Writes a text change straight into the code; false when the text couldn't be found */
  onTextEdit: (before: string, after: string) => Promise<boolean>;
  disabled?: boolean;
  /** The chat's Visual edits button turns the Select tool on and off */
  selectOn?: boolean;
  onSelectChange?: (on: boolean) => void;
  /** The names of the parts picked with the Select tool, for the Visual edits panel */
  onPickedChange?: (names: string[]) => void;
}) {
  const [mode, setMode] = useState<Mode>(null);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [hidden, setHidden] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [picked, setPicked] = useState<PickedElement[]>([]);
  // "Select more": every click adds a part (for touch screens, which have no Ctrl or Shift)
  const [several, setSeveral] = useState(false);
  const [comment, setComment] = useState<{ el: PickedElement; x: number; y: number } | null>(null);
  const modeRef = useRef<Mode>(null);
  modeRef.current = mode;

  // Visual edits in the chat and the Select tool here stay in step
  useEffect(() => {
    if (selectOn === undefined) return;
    if (selectOn && modeRef.current !== 'select') setMode('select');
    if (!selectOn && modeRef.current === 'select') setMode(null);
  }, [selectOn]);
  const selectChange = useRef(onSelectChange);
  selectChange.current = onSelectChange;
  // Only real changes are reported, so opening the toolbar never switches Visual edits off
  const lastSelect = useRef<boolean | null>(null);
  useEffect(() => {
    const on = mode === 'select';
    if (lastSelect.current !== null && lastSelect.current !== on) selectChange.current?.(on);
    lastSelect.current = on;
  }, [mode]);
  const pickedChange = useRef(onPickedChange);
  pickedChange.current = onPickedChange;
  useEffect(() => pickedChange.current?.(picked.map((p) => p.name)), [picked]);

  const post = useCallback(
    (msg: Record<string, unknown>) => {
      try {
        frame.current?.contentWindow?.postMessage({ ...msg, source: TAG }, '*');
      } catch {
        // the preview is reloading
      }
    },
    [frame]
  );

  const savePrefs = (next: Partial<typeof prefs>) =>
    setPrefs((p) => {
      const merged = { ...p, ...next };
      try {
        localStorage.setItem(SAVED, JSON.stringify(merged));
      } catch {}
      return merged;
    });

  const choose = useCallback(
    (next: Mode) => {
      setMode((m) => (m === next ? null : next));
      setMenuOpen(false);
    },
    []
  );

  // The helper in the preview follows the chosen tool, theme and shortcuts (again after each reload)
  const sync = useCallback(() => {
    post({ type: 'mode', mode: mode === 'select' || mode === 'text' || mode === 'comment' ? mode : 'off' });
    post({ type: 'theme', theme: prefs.theme });
    post({ type: 'shortcuts', on: prefs.shortcuts });
    post({ type: 'several', on: mode === 'select' && several });
  }, [post, mode, prefs.theme, prefs.shortcuts, several]);
  useEffect(sync, [sync]);
  useEffect(() => {
    if (mode !== 'select') {
      setPicked([]);
      setSeveral(false);
    }
    if (mode !== 'comment') setComment(null);
    if (mode !== 'select' && mode !== 'comment') post({ type: 'clear' });
  }, [mode, post]);
  useEffect(() => {
    if (disabled) setMode(null);
  }, [disabled]);

  const pending = useRef(new Map<string, (els: PickedElement[]) => void>());

  // Messages from the helper in the preview
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const d = e.data;
      if (!d || d.source !== TAG || e.source !== frame.current?.contentWindow) return;
      if (d.type === 'ready') sync();
      else if (d.type === 'selection' && modeRef.current === 'select') setPicked(Array.isArray(d.items) ? d.items : []);
      // an older helper in the preview picks one part at a time
      else if (d.type === 'selected' && modeRef.current === 'select') setPicked(d.info ? [d.info] : []);
      else if (d.type === 'comment-target' && modeRef.current === 'comment') setComment({ el: d.info, x: d.x, y: d.y });
      else if (d.type === 'elements') pending.current.get(d.id)?.(d.elements || []);
      else if (d.type === 'text-edited' && typeof d.before === 'string' && typeof d.after === 'string') {
        const before = d.before.trim();
        const after = d.after.trim();
        onTextEdit(before, after).then((done) => {
          if (done) toast.success('Text updated');
          else onAsk(`Change the text "${before}" to "${after}" in ${describe(d.info)}. Change nothing else.`);
        });
      } else if (d.type === 'key') shortcut(d.key);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame, sync, onAsk, onTextEdit]);

  const shortcut = (key: string) => {
    if (key === 'Escape') return setMode(null);
    if (!prefs.shortcuts || disabled) return;
    const map: Record<string, Mode> = { v: 'select', t: 'text', p: 'draw', c: 'comment' };
    if (map[key]) choose(map[key]);
  };
  const shortcutRef = useRef(shortcut);
  shortcutRef.current = shortcut;

  // Keyboard: the tool keys when shortcuts are on, Escape to stop, Ctrl+. to show or hide the toolbar
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '.') {
        e.preventDefault();
        setHidden((h) => !h);
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape' || /^[vtpc]$/i.test(e.key)) shortcutRef.current(e.key === 'Escape' ? 'Escape' : e.key.toLowerCase());
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /** Asks the helper which parts of the app are in an area of the preview */
  const elementsIn = (rect: { x: number; y: number; width: number; height: number }) =>
    new Promise<PickedElement[]>((resolve) => {
      const id = Math.random().toString(36).slice(2);
      const done = (els: PickedElement[]) => {
        pending.current.delete(id);
        resolve(els);
      };
      pending.current.set(id, done);
      post({ type: 'elements-in-rect', id, rect });
      setTimeout(() => pending.current.has(id) && done([]), 1500);
    });

  if (hidden) return null;

  const tools: { id: Exclude<Mode, null>; label: string; key: string; Icon: typeof Type }[] = [
    { id: 'select', label: 'Select and edit', key: 'V', Icon: SquareMousePointer },
    { id: 'text', label: 'Edit text', key: 'T', Icon: Type },
    { id: 'draw', label: 'Draw on the page', key: 'P', Icon: Pencil },
    { id: 'comment', label: 'Comment', key: 'C', Icon: MessageCircle },
  ];
  const ActiveIcon = tools.find((t) => t.id === mode)?.Icon ?? SquareMousePointer;

  return (
    <>
      {mode === 'draw' && (
        <DrawLayer
          onCancel={() => setMode(null)}
          onSend={async (note, rect) => {
            const els = rect ? await elementsIn(rect) : [];
            const where = els.length ? `In the area I marked on the page, which shows ${els.slice(0, 5).map(describe).join('; ')}: ` : 'On the page: ';
            onAsk(`${where}${note}`);
            setMode(null);
          }}
        />
      )}

      {picked.length > 0 && mode === 'select' && (
        <EditPanel
          els={picked}
          post={post}
          several={several}
          onSeveral={setSeveral}
          onRemove={(i) => post({ type: 'unpick', index: i })}
          onClose={() => {
            setPicked([]);
            setSeveral(false);
            post({ type: 'clear' });
          }}
          onApply={async (changes, textChange) => {
            setPicked([]);
            setSeveral(false);
            post({ type: 'clear' });
            if (!changes.length && textChange) {
              if (await onTextEdit(textChange.before, textChange.after)) {
                toast.success('Text updated');
                return;
              }
            }
            const all = textChange ? [`Text: "${textChange.before}" becomes "${textChange.after}"`, ...changes] : changes;
            if (!all.length) return;
            const what =
              picked.length === 1
                ? `Change only ${describe(picked[0])}`
                : `Change only these ${picked.length} parts, each of them the same way:\n${picked.map((p, i) => `${i + 1}. ${describe(p)}`).join('\n')}\nThe changes`;
            onAsk(`${what}:\n${all.map((c) => `- ${c}`).join('\n')}\nKeep everything else as it is.`);
          }}
        />
      )}

      {comment && mode === 'comment' && (
        <CommentBubble
          at={comment}
          onClose={() => {
            setComment(null);
            post({ type: 'clear' });
          }}
          onSend={(text) => {
            onAsk(`About ${describe(comment.el)}: ${text}`);
            setComment(null);
            post({ type: 'clear' });
          }}
        />
      )}

      <div className="absolute left-1/2 -translate-x-1/2 bottom-16 z-30 flex flex-col items-center" data-preview-toolbar>
        {menuOpen && !prefs.minimized && (
          <div role="menu" aria-label="Edit tools" className="lm-ptb-menu mb-8 w-[240px]">
            <button role="menuitem" className="lm-ptb-item" onClick={() => (savePrefs({ minimized: true }), setMenuOpen(false))}>
              <Minimize2 className="w-16 h-16" /> Minimize
            </button>
            <button
              role="menuitem"
              className="lm-ptb-item"
              onClick={() => {
                setMenuOpen(false);
                setMode(null);
                setHidden(true);
                toast('Edit tools hidden', { description: 'Press Ctrl + . to show them again.' });
              }}
            >
              <EyeOff className="w-16 h-16" /> Hide
            </button>
            <div className="lm-ptb-sep" />
            <div className="px-12 pt-4 pb-2 text-[11px] font-semibold tracking-[0.08em] text-[var(--lm-ink-3)]">THEME</div>
            {(
              [
                ['auto', 'Auto', Contrast],
                ['light', 'Light', Sun],
                ['dark', 'Dark', Moon],
              ] as const
            ).map(([id, label, Icon]) => (
              <button key={id} role="menuitemradio" aria-checked={prefs.theme === id} className="lm-ptb-item" onClick={() => savePrefs({ theme: id })}>
                <Icon className="w-16 h-16" /> <span className="flex-1 text-left">{label}</span>
                {prefs.theme === id && <Check className="w-16 h-16" />}
              </button>
            ))}
            <div className="lm-ptb-sep" />
            <label className="lm-ptb-item cursor-pointer">
              <span className="flex-1 text-left">Keyboard shortcuts</span>
              <input
                type="checkbox"
                role="switch"
                className="lm-switch"
                checked={prefs.shortcuts}
                onChange={(e) => savePrefs({ shortcuts: e.target.checked })}
                aria-label="Keyboard shortcuts: V select, T text, P draw, C comment"
              />
            </label>
            {prefs.shortcuts && <p className="px-12 pb-6 text-[11px] text-[var(--lm-ink-3)]">V select · T text · P draw · C comment · Esc stop</p>}
          </div>
        )}

        {prefs.minimized ? (
          <button
            className="lm-ptb-bar !p-4"
            onClick={() => savePrefs({ minimized: false })}
            title="Show edit tools"
            aria-label="Show edit tools"
            disabled={disabled}
          >
            <span className="lm-ptb-btn" data-active={!!mode}>
              <ActiveIcon className="w-18 h-18" />
            </span>
          </button>
        ) : (
          <div className="lm-ptb-bar" role="toolbar" aria-label="Edit the preview">
            {tools.map(({ id, label, key, Icon }) => (
              <button
                key={id}
                className="lm-ptb-btn"
                data-active={mode === id}
                aria-pressed={mode === id}
                disabled={disabled}
                onClick={() => choose(id)}
                title={prefs.shortcuts ? `${label} (${key})` : label}
                aria-label={label}
              >
                <Icon className="w-18 h-18" />
              </button>
            ))}
            <span className="w-px h-24 bg-[var(--lm-line-2)] mx-4" aria-hidden />
            <button className="lm-ptb-btn lm-ptb-round" data-active={menuOpen} onClick={() => setMenuOpen((o) => !o)} aria-expanded={menuOpen} title="More" aria-label="More">
              <Ellipsis className="w-18 h-18" />
            </button>
            <button
              className="lm-ptb-btn !w-28"
              onClick={() => {
                setMenuOpen(false);
                savePrefs({ minimized: true });
              }}
              title="Minimize"
              aria-label="Minimize edit tools"
            >
              <ChevronRight className="w-16 h-16" />
            </button>
          </div>
        )}
      </div>
    </>
  );
}

/** Changing the picked parts: text, colours, size, weight, alignment, corners, or a description */
function EditPanel({
  els,
  post,
  several,
  onSeveral,
  onRemove,
  onClose,
  onApply,
}: {
  els: PickedElement[];
  post: (m: Record<string, unknown>) => void;
  several: boolean;
  onSeveral: (on: boolean) => void;
  onRemove: (index: number) => void;
  onClose: () => void;
  onApply: (changes: string[], text: { before: string; after: string } | null) => void;
}) {
  // With several parts the panel starts from the first one's look, and only what's changed is applied to all
  const el = els[0];
  const single = els.length === 1;
  const textOnly = single && el.textOnly;
  const key = els.map((p) => p.selector).join('|');
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const start = {
    text: textOnly ? el.ownText : '',
    color: toHex(el.style.color) || '#000000',
    background: toHex(el.style.backgroundColor) || '',
    size: parseFloat(el.style.fontSize) || 16,
    bold: Number(el.style.fontWeight) >= 600,
    align: (['left', 'center', 'right'].includes(el.style.textAlign) ? el.style.textAlign : 'left') as 'left' | 'center' | 'right',
    radius: parseFloat(el.style.borderRadius) || 0,
  };
  const [v, setV] = useState(start);
  const [note, setNote] = useState('');
  useEffect(() => {
    setV(start);
    setNote('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, el.html]);

  // The change shows in the preview straight away; the code changes when it's applied
  useEffect(() => {
    post({
      type: 'preview-style',
      style: {
        color: v.color !== start.color ? v.color : '',
        backgroundColor: v.background && v.background !== start.background ? v.background : '',
        fontSize: v.size !== start.size ? `${v.size}px` : '',
        fontWeight: v.bold !== start.bold ? (v.bold ? '700' : '400') : '',
        textAlign: v.align !== start.align ? v.align : '',
        borderRadius: v.radius !== start.radius ? `${v.radius}px` : '',
      },
      text: textOnly && v.text !== start.text ? v.text : undefined,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v]);

  const changes: string[] = [];
  if (v.color !== start.color) changes.push(`Text colour: ${v.color}`);
  if (v.background && v.background !== start.background) changes.push(`Background colour: ${v.background}`);
  if (v.size !== start.size) changes.push(`Text size: ${v.size}px`);
  if (v.bold !== start.bold) changes.push(v.bold ? 'Make the text bold' : 'Make the text regular weight');
  if (v.align !== start.align) changes.push(`Align the text ${v.align}`);
  if (v.radius !== start.radius) changes.push(`Corner radius: ${v.radius}px`);
  if (note.trim()) changes.push(note.trim());
  const textChange = textOnly && v.text.trim() && v.text.trim() !== start.text ? { before: start.text, after: v.text.trim() } : null;
  const anything = changes.length > 0 || !!textChange;

  const row = 'flex items-center justify-between gap-8 text-[12px] text-[var(--lm-ink-2)]';
  return (
    <div className="absolute right-12 top-12 z-30 w-[290px] max-w-[calc(100%-24px)] max-h-[calc(100%-96px)] overflow-y-auto lm-ptb-menu !p-12 flex flex-col gap-10" role="dialog" aria-label={single ? `Edit ${el.name}` : `Edit ${els.length} parts`}>
      <div className="flex items-center gap-8">
        <span className="px-6 h-20 rounded-6 bg-[var(--brand-main)] text-white text-[11px] font-semibold leading-[20px] shrink-0">{single ? el.name : `${els.length} parts`}</span>
        <span className="flex-1 min-w-0 truncate text-[12px] text-[var(--lm-ink-3)]">{single ? el.text || el.src || `<${el.tag}>` : 'Changes apply to all of them'}</span>
        <button className="lm-ptb-btn !w-26 !h-26" onClick={onClose} aria-label="Close">
          <X className="w-14 h-14" />
        </button>
      </div>
      {!single && (
        <ul className="flex flex-wrap gap-4" aria-label="Selected parts">
          {els.map((p, i) => (
            <li key={`${p.selector}-${i}`} className="lm-ptb-pick" title={p.text || p.src || `<${p.tag}>`}>
              <span className="lm-ptb-pick-n">{i + 1}</span>
              <span className="truncate max-w-[120px]">{p.name}</span>
              <button type="button" onClick={() => onRemove(i)} aria-label={`Remove ${p.name} from the selection`}>
                <X className="w-11 h-11" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center justify-between gap-8 text-[11px] text-[var(--lm-ink-3)]">
        <span>
          Hold <kbd className="lm-kbd">{mac ? '⌘' : 'Ctrl'}</kbd> or <kbd className="lm-kbd">Shift</kbd> and click to {single ? 'select more' : 'add or remove'}
        </span>
        <button type="button" className="lm-ptb-chip shrink-0" data-active={several} aria-pressed={several} onClick={() => onSeveral(!several)} title="Every click adds a part, without holding a key">
          Select more
        </button>
      </div>
      {textOnly && (
        <label className="flex flex-col gap-4 text-[12px] text-[var(--lm-ink-2)]">
          Text
          <textarea className="lm-input !h-auto min-h-[56px] py-6 !text-[13px]" value={v.text} onChange={(e) => setV({ ...v, text: e.target.value })} />
        </label>
      )}
      <div className={row}>
        Text colour
        <input type="color" className="lm-ptb-color" value={v.color} onChange={(e) => setV({ ...v, color: e.target.value })} aria-label="Text colour" />
      </div>
      <div className={row}>
        Background
        <input type="color" className="lm-ptb-color" value={v.background || '#ffffff'} onChange={(e) => setV({ ...v, background: e.target.value })} aria-label="Background colour" />
      </div>
      <div className={row}>
        Text size
        <span className="flex items-center gap-6">
          <input type="range" min={10} max={96} value={v.size} onChange={(e) => setV({ ...v, size: Number(e.target.value) })} aria-label="Text size" />
          <span className="w-36 text-right tabular-nums">{v.size}px</span>
        </span>
      </div>
      <div className={row}>
        Style
        <span className="flex items-center gap-4">
          <button className="lm-ptb-chip" data-active={v.bold} onClick={() => setV({ ...v, bold: !v.bold })} aria-pressed={v.bold}>
            Bold
          </button>
          {(['left', 'center', 'right'] as const).map((a) => (
            <button key={a} className="lm-ptb-chip capitalize" data-active={v.align === a} onClick={() => setV({ ...v, align: a })} aria-pressed={v.align === a}>
              {a}
            </button>
          ))}
        </span>
      </div>
      <div className={row}>
        Corners
        <span className="flex items-center gap-6">
          <input type="range" min={0} max={48} value={v.radius} onChange={(e) => setV({ ...v, radius: Number(e.target.value) })} aria-label="Corner radius" />
          <span className="w-36 text-right tabular-nums">{v.radius}px</span>
        </span>
      </div>
      <label className="flex flex-col gap-4 text-[12px] text-[var(--lm-ink-2)]">
        Or describe a change
        <textarea
          className="lm-input !h-auto min-h-[56px] py-6 !text-[13px]"
          placeholder="Make it a gradient button with an arrow"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <div className="flex justify-end gap-8">
        <button className="lm-btn lm-btn-ghost !h-32" onClick={onClose}>
          Cancel
        </button>
        <button className="lm-btn lm-btn-accent !h-32" disabled={!anything} onClick={() => onApply(changes, textChange)}>
          Apply
        </button>
      </div>
    </div>
  );
}

function CommentBubble({ at, onClose, onSend }: { at: { el: PickedElement; x: number; y: number }; onClose: () => void; onSend: (text: string) => void }) {
  const [text, setText] = useState('');
  return (
    <form
      className="absolute z-30 w-[260px] lm-ptb-menu !p-8 flex flex-col gap-6"
      style={{ left: `clamp(8px, ${at.x}px, calc(100% - 268px))`, top: `clamp(8px, ${at.y + 12}px, calc(100% - 180px))` }}
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onSend(text.trim());
      }}
    >
      <div className="flex items-center gap-6 text-[12px] text-[var(--lm-ink-3)]">
        <MessageCircle className="w-14 h-14" /> <span className="flex-1 truncate">{at.el.name}: {at.el.text || `<${at.el.tag}>`}</span>
        <button type="button" className="lm-ptb-btn !w-24 !h-24" onClick={onClose} aria-label="Close comment">
          <X className="w-12 h-12" />
        </button>
      </div>
      <textarea
        autoFocus
        className="lm-input !h-auto min-h-[64px] py-6 !text-[13px]"
        placeholder="What should change here?"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (text.trim()) onSend(text.trim());
          }
        }}
      />
      <button type="submit" className="lm-btn lm-btn-accent !h-30 self-end" disabled={!text.trim()}>
        <Send className="w-13 h-13" /> Add to message
      </button>
    </form>
  );
}

/** Drawing on top of the preview: mark an area, say what to change there */
function DrawLayer({ onCancel, onSend }: { onCancel: () => void; onSend: (note: string, rect: { x: number; y: number; width: number; height: number } | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const bounds = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [marked, setMarked] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const fit = () => {
      const r = c.getBoundingClientRect();
      c.width = r.width * devicePixelRatio;
      c.height = r.height * devicePixelRatio;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.scale(devicePixelRatio, devicePixelRatio);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#ff4d6d';
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    return () => ro.disconnect();
  }, []);

  const point = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const clear = () => {
    const c = canvas.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    bounds.current = null;
    setMarked(false);
  };

  return (
    <div className="absolute inset-0 z-20">
      <canvas
        ref={canvas}
        className="absolute inset-0 w-full h-full cursor-crosshair touch-none"
        aria-label="Draw on the page to mark what to change"
        onPointerDown={(e) => {
          drawing.current = true;
          (e.target as Element).setPointerCapture(e.pointerId);
          const p = point(e);
          const ctx = canvas.current?.getContext('2d');
          ctx?.beginPath();
          ctx?.moveTo(p.x, p.y);
          const b = bounds.current;
          bounds.current = b ? { x0: Math.min(b.x0, p.x), y0: Math.min(b.y0, p.y), x1: Math.max(b.x1, p.x), y1: Math.max(b.y1, p.y) } : { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const p = point(e);
          const ctx = canvas.current?.getContext('2d');
          ctx?.lineTo(p.x, p.y);
          ctx?.stroke();
          const b = bounds.current!;
          bounds.current = { x0: Math.min(b.x0, p.x), y0: Math.min(b.y0, p.y), x1: Math.max(b.x1, p.x), y1: Math.max(b.y1, p.y) };
          if (!marked) setMarked(true);
        }}
        onPointerUp={() => (drawing.current = false)}
      />
      <form
        className="absolute left-1/2 -translate-x-1/2 bottom-72 w-[360px] max-w-[calc(100%-24px)] lm-ptb-menu !p-8 flex items-center gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          const b = bounds.current;
          if (note.trim()) onSend(note.trim(), b ? { x: b.x0, y: b.y0, width: Math.max(1, b.x1 - b.x0), height: Math.max(1, b.y1 - b.y0) } : null);
        }}
      >
        <button type="button" className="lm-ptb-btn !w-30 !h-30" onClick={onCancel} aria-label="Stop drawing">
          <ChevronLeft className="w-14 h-14" />
        </button>
        <input
          className="lm-input flex-1 !h-32 !text-[13px]"
          placeholder={marked ? 'What should change in the marked area?' : 'Draw on the page, then say what to change'}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          autoFocus
        />
        {marked && (
          <button type="button" className="lm-ptb-btn !w-30 !h-30" onClick={clear} aria-label="Clear drawing" title="Clear drawing">
            <Trash2 className="w-14 h-14" />
          </button>
        )}
        <button type="submit" className="lm-btn lm-btn-accent !h-32 !px-10" disabled={!note.trim()} aria-label="Add to message" title="Add to your message (you send it with Send)">
          <Send className="w-14 h-14" />
        </button>
      </form>
    </div>
  );
}
