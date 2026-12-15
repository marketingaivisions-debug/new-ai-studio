'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, MoreHorizontal } from 'lucide-react';

export interface MoreItem {
  key: string;
  label: string;
  hint: string;
  icon: ReactNode;
}

/**
 * The top bar's "More" button: the workspace views beyond Preview and Code (Cloud, Connectors, AI) in a
 * vertical menu. It sits inside the .lm-seg bar, whose button styles would also reach the menu's rows,
 * so the rows set their own size and layout with important classes.
 */
export default function MoreMenu({ items, active, onPick }: { items: MoreItem[]; active: string | null; onPick: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const current = items.find((i) => i.key === active) ?? null;

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Arrow keys move between the rows
  const onMenuKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? (at + 1) % rows.length : (at - 1 + rows.length) % rows.length;
    rows[next]?.focus();
  };

  return (
    <div className="relative flex" ref={ref}>
      <button
        ref={triggerRef}
        data-active={!!current}
        aria-pressed={!!current}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        title={current ? `More: ${current.label}` : 'More'}
        aria-label={current ? `More, showing ${current.label}` : 'More'}
      >
        {current ? current.icon : <MoreHorizontal className="w-14 h-14" />}
        <span className="hidden lg:inline">{current ? current.label : 'More'}</span>
        <ChevronDown className={`w-12 h-12 opacity-60 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="More views"
          onKeyDown={onMenuKey}
          className="absolute right-0 top-[calc(100%+8px)] z-50 w-[240px] flex flex-col gap-2 p-6 rounded-12 bg-[var(--lm-raised)] border border-[var(--lm-line-2)] shadow-[0_12px_32px_rgba(0,0,0,0.35)]"
        >
          {items.map((item, i) => {
            const on = item.key === active;
            return (
              <button
                key={item.key}
                role="menuitem"
                autoFocus={i === 0}
                onClick={() => {
                  onPick(item.key);
                  setOpen(false);
                }}
                className={`!flex !flex-none !w-full !h-auto !min-h-0 !items-start !justify-start !gap-10 !px-10 !py-8 !rounded-8 text-left ${
                  on ? '!bg-[var(--lm-chip)] !text-[var(--lm-ink)]' : '!text-[var(--lm-ink-2)] hover:!bg-[var(--lm-chip)] hover:!text-[var(--lm-ink)]'
                }`}
              >
                <span className="mt-2 shrink-0">{item.icon}</span>
                <span className="flex flex-col min-w-0 flex-1">
                  <span className="text-[13px] font-medium">{item.label}</span>
                  <span className="text-[12px] font-normal text-[var(--lm-ink-3)] whitespace-normal">{item.hint}</span>
                </span>
                {on && <Check className="w-14 h-14 mt-2 shrink-0" aria-hidden />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
