'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ArrowLeft, Check, Copy } from 'lucide-react';

/** Small pieces of the Publish panel */

/** The app's own icon, or the first letter of its name while it has none that loads */
export function AppIcon({ icon, base, name, size = 28 }: { icon?: string; /** Where the app runs, for icons in its own files */ base?: string | null; name: string; size?: number }) {
  const [broken, setBroken] = useState('');
  let src = '';
  try {
    if (icon) src = /^(https?:|data:image\/)/i.test(icon) ? icon : base ? new URL(icon, base).href : '';
  } catch {}
  return (
    <span
      className="rounded-8 overflow-hidden flex items-center justify-center shrink-0 bg-[var(--lm-chip)] border border-[var(--lm-line)] text-[12px] font-semibold uppercase text-[var(--lm-ink-2)]"
      style={{ width: size, height: size }}
      aria-hidden
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src && broken !== src ? <img src={src} alt="" className="w-full h-full object-contain" onError={() => setBroken(src)} /> : name.trim().slice(0, 1) || 'A'}
    </span>
  );
}

/** The older way to copy, for browsers (often those inside other apps) that refuse the clipboard */
function copyBySelecting(text: string) {
  const focused = document.activeElement as HTMLElement | null;
  const box = document.createElement('textarea');
  box.value = text;
  box.readOnly = true;
  box.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(box);
  try {
    box.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    box.remove();
    focused?.focus({ preventScroll: true });
  }
}

export async function copyText(text: string, said: string) {
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    ok = copyBySelecting(text);
  }
  if (ok) toast.success(said);
  else toast.error('Your browser did not allow copying.');
  return ok;
}

export function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" className="lm-btn lm-btn-ghost !h-28 !w-28 !px-0 justify-center shrink-0" title={label} aria-label={label} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  );
}

export function CopyIcon({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1400);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <IconButton label={label} onClick={async () => setDone(await copyText(text, 'Copied'))}>
      {done ? <Check className="w-14 h-14 text-[var(--lm-ok)]" /> : <Copy className="w-14 h-14" />}
    </IconButton>
  );
}

/** A button with a menu under it, inside the panel. Escape and a click elsewhere close the menu, not the panel. */
export function Menu({ label, className, button, align = 'right', children }: { label: string; className: string; button: React.ReactNode; align?: 'left' | 'right'; children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const items = () => [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    items()[0]?.focus({ preventScroll: true });
    const down = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const list = items();
        const at = list.indexOf(document.activeElement as HTMLElement);
        list[(at + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
      } else if (e.key === 'Tab') setOpen(false);
    };
    document.addEventListener('mousedown', down);
    window.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);

  return (
    <div className="relative" ref={root}>
      <button ref={trigger} type="button" className={className} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen((o) => !o)}>
        {button}
      </button>
      {open && (
        <div role="menu" aria-label={label} className={`lm-menu lm-pop-in absolute top-full mt-6 z-30 w-[230px] ${align === 'right' ? 'right-0' : 'left-0'}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function MenuItem({ icon, children, onClick, href, danger }: { icon: React.ReactNode; children: React.ReactNode; onClick?: () => void; href?: string; danger?: boolean }) {
  const look = `lm-menu-item ${danger ? '!text-[var(--lm-danger-ink)] [&_svg]:!text-[var(--lm-danger-ink)]' : ''}`;
  return href ? (
    <a role="menuitem" className={look} href={href} target="_blank" rel="noopener noreferrer" onClick={onClick}>
      {icon} {children}
    </a>
  ) : (
    <button role="menuitem" type="button" className={look} onClick={onClick}>
      {icon} {children}
    </button>
  );
}

/** The top of a screen inside the panel, with the way back */
export function ViewHeader({ title, onBack, right }: { title: string; onBack: () => void; right?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-8">
      <button type="button" autoFocus className="lm-btn lm-btn-ghost !h-28 !w-28 !px-0 justify-center shrink-0 -ml-6" onClick={onBack} aria-label="Back" title="Back">
        <ArrowLeft className="w-16 h-16" />
      </button>
      <h2 className="flex-1 min-w-0 text-[16px] font-semibold">{title}</h2>
      {right}
    </div>
  );
}
