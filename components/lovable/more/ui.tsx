'use client';

import InfoTip from '@/components/lovable/guide/InfoTip';
import LearnButton from '@/components/lovable/guide/LearnButton';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, CalendarDays, Check, ChevronLeft, ChevronRight, Columns3, Loader2, RefreshCw, Search, X } from 'lucide-react';
import { useDialogFocus } from '@/lib/a11y/useDialogFocus';
import type { GuideId } from '@/lib/guide/guides';

/** The pieces every page of the More area is built from. */

// ---------------------------------------------------------------- page frame

export function Page({
  title,
  sub,
  badge,
  actions,
  back,
  guide,
  children,
}: {
  title: string;
  sub?: React.ReactNode;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  back?: { label: string; onClick: () => void };
  /** The page's "Learn How It Works" */
  guide?: GuideId;
  children: React.ReactNode;
}) {
  return (
    <div className="max-w-[880px] mx-auto px-14 py-18 md:px-24 md:py-28 flex flex-col gap-16">
      <div>
        {back && (
          <button type="button" className="inline-flex items-center gap-6 mb-10 text-[13px] text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)]" onClick={back.onClick}>
            <ArrowLeft className="w-14 h-14" /> {back.label}
          </button>
        )}
        <div className="flex flex-wrap items-start justify-between gap-12">
          <div className="min-w-0 flex-1 basis-[300px]">
            <h2 className="flex items-center gap-10 text-[22px] leading-[28px] font-semibold tracking-tight">
              <span className="truncate">{title}</span>
              {badge}
            </h2>
            {sub && <p className="mt-4 max-w-[600px] text-[13px] leading-[20px] text-[var(--lm-ink-2)]">{sub}</p>}
            {guide && <LearnButton guide={guide} className="mt-10" />}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-8">{actions}</div>}
        </div>
      </div>
      {children}
    </div>
  );
}

/** `right` is a small thing beside the title; `tools` is a row of controls, which moves under the title where there is no room */
export function Card({ title, sub, right, tools, children, className = '', id }: { title?: React.ReactNode; sub?: React.ReactNode; right?: React.ReactNode; tools?: React.ReactNode; children?: React.ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`lm-card p-18 min-w-0 ${className}`}>
      {(title || right || tools) && (
        <div className={`flex justify-between gap-x-12 ${tools ? 'flex-wrap items-center gap-y-10' : 'items-start'}`}>
          <div className="min-w-0">
            {title && <h3 className="text-[14px] font-semibold leading-[20px]">{title}</h3>}
            {sub && <div className="mt-2 text-[13px] leading-[19px] text-[var(--lm-ink-2)]">{sub}</div>}
          </div>
          {right && <div className="shrink-0 flex items-center gap-8">{right}</div>}
          {tools && <div className="min-w-0 md-max:w-full">{tools}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** A card that opens another page: title, one line, and a count with an arrow */
export function LinkCard({ title, sub, right, onClick, children }: { title: string; sub?: string; right?: React.ReactNode; onClick: () => void; children?: React.ReactNode }) {
  return (
    <section className="lm-card p-18 min-w-0">
      <button type="button" className="group w-full flex items-start justify-between gap-12 text-left" onClick={onClick}>
        <span className="min-w-0">
          <span className="block text-[15px] font-semibold leading-[21px]">{title}</span>
          {sub && <span className="block mt-2 text-[13px] leading-[19px] text-[var(--lm-ink-2)]">{sub}</span>}
        </span>
        <span className="shrink-0 inline-flex items-center gap-6 text-[13px] text-[var(--lm-ink-2)] group-hover:text-[var(--lm-ink)]">
          {right}
          <ChevronRight className="w-14 h-14" aria-hidden />
        </span>
      </button>
      {children}
    </section>
  );
}

export function Pill({ tone = 'off', children, title }: { tone?: 'ok' | 'warn' | 'bad' | 'off' | 'brand'; children: React.ReactNode; title?: string }) {
  const cls = {
    ok: 'bg-[var(--lm-ok-bg)] text-[var(--lm-ok)]',
    warn: 'bg-[var(--lm-warn-bg)] text-[var(--lm-warn-ink)]',
    bad: 'bg-[var(--lm-danger-bg)] text-[var(--lm-danger-ink)]',
    off: 'bg-[var(--lm-chip)] text-[var(--lm-ink-2)]',
    brand: 'bg-[var(--lm-brand-ring)] text-[var(--lm-accent-2)]',
  }[tone];
  return (
    <span title={title} className={`inline-flex items-center gap-4 h-22 px-8 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 ${cls}`}>
      {children}
    </span>
  );
}

export function Empty({ icon, title, children, action }: { icon: React.ReactNode; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center text-center px-20 py-40">
      <div className="w-44 h-44 rounded-14 bg-[var(--lm-chip)] text-[var(--lm-ink-2)] flex items-center justify-center" aria-hidden>
        {icon}
      </div>
      <div className="mt-12 text-[14px] font-semibold">{title}</div>
      {children && <div className="mt-4 max-w-[420px] text-[13px] leading-[20px] text-[var(--lm-ink-2)]">{children}</div>}
      {action && <div className="mt-14">{action}</div>}
    </div>
  );
}

export function ErrorNote({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-10 rounded-12 border border-[var(--lm-danger-line)] bg-[var(--lm-danger-bg)] px-14 py-12 text-[13px] text-[var(--lm-danger-ink)]">
      <AlertTriangle className="w-16 h-16 shrink-0 mt-2" aria-hidden />
      <span className="flex-1 min-w-0">{text}</span>
      {onRetry && (
        <button type="button" className="shrink-0 underline underline-offset-2" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Note({ icon, children }: { icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-8 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
      {icon && <span className="shrink-0 mt-2" aria-hidden>{icon}</span>}
      <span>{children}</span>
    </p>
  );
}

export function Loading({ label = 'Loading…', rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div className="flex flex-col gap-10 py-8" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} className="lm-skeleton h-16" style={{ width: `${92 - i * 14}%` }} />
      ))}
    </div>
  );
}

export function Spinner({ className = 'w-14 h-14' }: { className?: string }) {
  return <Loader2 className={`${className} animate-spin`} aria-hidden />;
}

// ---------------------------------------------------------------- controls

export function RefreshButton({ loading, onClick, label = 'Refresh' }: { loading: boolean; onClick: () => void; label?: string }) {
  return (
    <button type="button" className="lm-btn lm-btn-outline lm-icon-btn" onClick={onClick} disabled={loading} aria-label={label} title={label}>
      <RefreshCw className={`w-14 h-14 ${loading ? 'animate-spin' : ''}`} />
    </button>
  );
}

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative w-36 h-20 rounded-full shrink-0 transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${on ? 'bg-[var(--brand-main)]' : 'bg-[var(--lm-line-2)]'}`}
    >
      <span className={`absolute top-2 left-2 w-16 h-16 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-16' : ''}`} />
    </button>
  );
}

/** A row with a title, a hint and a switch */
export function SwitchRow({ title, hint, tip, on, onChange, disabled }: { title: string; hint?: React.ReactNode; tip?: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-16 py-12">
      <div className="min-w-0">
        <div className="text-[14px] font-medium">
          {title} {tip && <InfoTip about={title}>{tip}</InfoTip>}
        </div>
        {hint && <div className="mt-2 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">{hint}</div>}
      </div>
      <Switch on={on} onChange={onChange} label={title} disabled={disabled} />
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder, label, className = '' }: { value: string; onChange: (v: string) => void; placeholder: string; label?: string; className?: string }) {
  return (
    <label className={`relative block ${className}`}>
      <span className="lm-sr-only">{label ?? placeholder}</span>
      <Search className="w-14 h-14 absolute left-12 top-1/2 -translate-y-1/2 text-[var(--lm-ink-3)]" aria-hidden />
      <input className="lm-input !h-34 !pl-34 !text-[13px]" type="search" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** A table's tools. While rows are selected, what can be done with those takes their place, so the table stays where it is. */
export function TableTools({ picked, onClear, actions, children }: { picked: number; onClear: () => void; actions: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-8 min-h-34 md:ml-auto md:justify-end">
      {picked ? (
        <>
          <span className="text-[13px] mr-4" role="status">
            {picked} selected
          </span>
          <button type="button" className="lm-btn lm-btn-ghost" onClick={onClear}>
            Clear
          </button>
          {actions}
        </>
      ) : (
        children
      )}
    </div>
  );
}

export function Select({ value, onChange, label, options, className = '' }: { value: string; onChange: (v: string) => void; label: string; options: { value: string; label: string }[]; className?: string }) {
  return (
    <select className={`lm-input !h-34 !w-auto !text-[13px] !pr-28 ${className}`} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** A button that opens a small panel under it. Closes on Escape or a click outside. */
export function Popover({
  label,
  button,
  buttonClass = 'lm-btn lm-btn-outline',
  align = 'right',
  width = 240,
  disabled,
  children,
}: {
  label: string;
  button: React.ReactNode;
  buttonClass?: string;
  align?: 'left' | 'right';
  width?: number;
  disabled?: boolean;
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [spot, setSpot] = useState<{ left: number; width: number }>();
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const toggle = () => {
    // On a phone the button can be near either edge: the panel then moves sideways to stay inside the page
    const at = box.current!.getBoundingClientRect();
    const page = (box.current!.closest('.lm-scroll') ?? document.documentElement).getBoundingClientRect();
    const w = Math.min(width, page.width - 24);
    const want = align === 'right' ? at.right - w : at.left;
    setSpot({ left: Math.min(Math.max(want, page.left + 12), page.right - 12 - w) - at.left, width: w });
    setOpen((v) => !v);
  };
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      btn.current?.focus();
    };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', key, true);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button ref={btn} type="button" className={buttonClass} disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-label={label} title={label} onClick={toggle}>
        {button}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={label}
          style={spot}
          className="lm-menu lm-pop-in absolute top-full mt-6 z-30 max-h-[360px] overflow-y-auto lm-scroll"
        >
          {children(() => {
            setOpen(false);
            btn.current?.focus();
          })}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- dates

export type Preset = 'today' | '7d' | '30d' | '90d' | 'year' | 'custom';
export interface Range {
  from: string;
  to: string;
  preset: Preset;
}

const PRESETS: { id: Exclude<Preset, 'custom'>; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: '90d', label: 'Last 90 days' },
  { id: 'year', label: 'This year' },
];

export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromIso = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export function presetRange(id: Exclude<Preset, 'custom'>): Range {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (id === 'year') from.setMonth(0, 1);
  else if (id !== 'today') from.setDate(from.getDate() - ({ '7d': 6, '30d': 29, '90d': 89 } as const)[id]);
  return { from: isoDay(from), to: isoDay(now), preset: id };
}

export const niceDay = (s: string, withYear = true) => fromIso(s).toLocaleDateString('en-US', { month: 'short', day: '2-digit', ...(withYear ? { year: 'numeric' } : {}) });

export function DateRange({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  return (
    <Popover
      label="Choose dates"
      width={236}
      button={
        <>
          <CalendarDays className="w-14 h-14" />
          <span className="tabular-nums">{value.from === value.to ? niceDay(value.from) : `${niceDay(value.from)} – ${niceDay(value.to)}`}</span>
        </>
      }
    >
      {(close) => <DateMenu value={value} onChange={onChange} close={close} />}
    </Popover>
  );
}

function DateMenu({ value, onChange, close }: { value: Range; onChange: (r: Range) => void; close: () => void }) {
  const [from, setFrom] = useState(value.from);
  const [to, setTo] = useState(value.to);
  const today = isoDay(new Date());
  const days = (fromIso(to).getTime() - fromIso(from).getTime()) / 86400_000;
  const bad = !from || !to || from > to ? 'The first day comes before the last.' : days > 400 ? 'Choose 400 days at most.' : '';
  return (
    <div>
      {PRESETS.map((p) => (
        <button
          key={p.id}
          type="button"
          className="lm-menu-item justify-between"
          aria-pressed={value.preset === p.id}
          onClick={() => {
            onChange(presetRange(p.id));
            close();
          }}
        >
          {p.label}
          {value.preset === p.id && <Check className="!text-[var(--lm-accent-2)]" />}
        </button>
      ))}
      <div className="lm-menu-sep" />
      <form
        className="px-6 pb-6 pt-2 flex flex-col gap-8"
        onSubmit={(e) => {
          e.preventDefault();
          if (bad) return;
          onChange({ from, to, preset: 'custom' });
          close();
        }}
      >
        <label className="flex items-center justify-between gap-8 text-[12px] text-[var(--lm-ink-2)]">
          From
          <input type="date" className="lm-input !h-30 !w-[150px] !text-[12px] !px-8" value={from} max={to || today} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="flex items-center justify-between gap-8 text-[12px] text-[var(--lm-ink-2)]">
          To
          <input type="date" className="lm-input !h-30 !w-[150px] !text-[12px] !px-8" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} />
        </label>
        {bad && <div className="text-[11px] text-[var(--lm-danger-ink)]">{bad}</div>}
        <button className="lm-btn lm-btn-dark !h-30" disabled={!!bad}>
          Apply
        </button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- tables

export const TH = 'text-left font-medium text-[12px] text-[var(--lm-ink-3)] px-12 h-38 whitespace-nowrap border-b border-[var(--lm-line)]';
export const TD = 'px-12 py-10 text-[13px] align-middle border-b border-[var(--lm-line)]';

export function Table({ label, children, minWidth }: { label: string; children: React.ReactNode; minWidth?: number }) {
  return (
    <div className="relative overflow-x-auto lm-scroll" tabIndex={0} role="region" aria-label={label}>
      <table className="w-full border-collapse" style={minWidth ? { minWidth } : undefined}>
        {children}
      </table>
    </div>
  );
}

export function Pager({ page, size, total, onPage, onSize, noun = 'rows' }: { page: number; size: number; total: number; onPage: (p: number) => void; onSize?: (n: number) => void; noun?: string }) {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="flex flex-wrap items-center justify-between gap-10 pt-12 text-[12px] text-[var(--lm-ink-2)]">
      <div className="flex items-center gap-10">
        {onSize && (
          <label className="inline-flex items-center gap-6">
            Rows per page
            <select className="lm-input !h-28 !w-auto !text-[12px] !px-8" value={size} onChange={(e) => onSize(Number(e.target.value))}>
              {[10, 25, 50, 100].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
        <span>
          {total.toLocaleString()} {noun}
        </span>
      </div>
      <div className="flex items-center gap-6">
        <span>
          Page {page} of {pages.toLocaleString()}
        </span>
        <button type="button" className="lm-btn lm-btn-outline !h-28 !w-28 !px-0" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page">
          <ChevronLeft className="w-14 h-14" />
        </button>
        <button type="button" className="lm-btn lm-btn-outline !h-28 !w-28 !px-0" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page">
          <ChevronRight className="w-14 h-14" />
        </button>
      </div>
    </div>
  );
}

/** Which columns a table shows. The choice is remembered on this computer. */
export function useColumns(storeKey: string, all: { id: string; label: string; always?: boolean; off?: boolean }[]) {
  const ids = all.map((c) => c.id).join(',');
  const [hidden, setHidden] = useState<string[]>(() => all.filter((c) => c.off).map((c) => c.id));
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`lumen.columns.${storeKey}`) || 'null');
      if (Array.isArray(saved)) setHidden(saved.filter((x) => typeof x === 'string'));
    } catch {}
  }, [storeKey, ids]);
  const toggle = (id: string) =>
    setHidden((h) => {
      const next = h.includes(id) ? h.filter((x) => x !== id) : [...h, id];
      try {
        localStorage.setItem(`lumen.columns.${storeKey}`, JSON.stringify(next));
      } catch {}
      return next;
    });
  const shown = useMemo(() => new Set(all.filter((c) => c.always || !hidden.includes(c.id)).map((c) => c.id)), [all, hidden]);
  return { shown, toggle, all };
}

export function ColumnChooser({ columns }: { columns: ReturnType<typeof useColumns> }) {
  const { all, shown, toggle } = columns;
  return (
    <Popover
      label="Choose columns"
      width={210}
      button={
        <>
          <Columns3 className="w-14 h-14" /> Columns {shown.size}/{all.length}
        </>
      }
    >
      {() =>
        all.map((c) => (
          <label key={c.id} className={`lm-menu-item ${c.always ? 'opacity-60' : 'cursor-pointer'}`}>
            <input type="checkbox" className="accent-[var(--brand-main)]" checked={shown.has(c.id)} disabled={c.always} onChange={() => toggle(c.id)} />
            <span className="truncate">{c.label}</span>
          </label>
        ))
      }
    </Popover>
  );
}

// ---------------------------------------------------------------- windows

export function Modal({ open, onClose, title, sub, guide, children, width = 480, footer }: { open: boolean; onClose: () => void; title: string; sub?: React.ReactNode; guide?: GuideId; children: React.ReactNode; width?: number; footer?: React.ReactNode }) {
  const ref = useDialogFocus(open, onClose);
  const id = useId();
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-16">
      <div className="absolute inset-0 bg-[var(--lm-scrim)] backdrop-blur-[2px] lm-fade-in" onClick={onClose} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        style={{ maxWidth: width }}
        className="lm-card relative w-full max-h-[calc(100dvh-32px)] overflow-y-auto lm-scroll !rounded-16 p-22 lm-pop-in"
      >
        <div className="flex items-start justify-between gap-12">
          <div className="min-w-0">
            <h2 id={id} className="text-[17px] font-semibold tracking-tight">
              {title}
            </h2>
            {sub && <div className="mt-4 text-[13px] leading-[19px] text-[var(--lm-ink-2)]">{sub}</div>}
            {guide && <LearnButton guide={guide} className="mt-10" />}
          </div>
          <button type="button" className="lm-btn lm-btn-ghost lm-icon-btn -mr-8 -mt-6" onClick={onClose} aria-label={`Close ${title}`}>
            <X className="w-16 h-16" />
          </button>
        </div>
        <div className="mt-16">{children}</div>
        {footer && <div className="mt-20 flex flex-wrap justify-end gap-8">{footer}</div>}
      </div>
    </div>
  );
}

/** `tip` explains a technical term. Its ⓘ is beside the label, not in it, so the label keeps naming the field. */
export function Field({ label, hint, error, children, optional, tip }: { label: string; hint?: React.ReactNode; error?: string; children: React.ReactNode; optional?: boolean; tip?: string }) {
  const field = (
    <label className="block">
      <span className="text-[13px] font-medium">
        {label} {optional && <span className="font-normal text-[var(--lm-ink-3)]">(optional)</span>}
      </span>
      <span className="block mt-6">{children}</span>
      {error ? (
        <span className="block mt-4 text-[12px] text-[var(--lm-danger-ink)]">{error}</span>
      ) : hint ? (
        <span className="block mt-4 text-[12px] leading-[17px] text-[var(--lm-ink-3)]">{hint}</span>
      ) : null}
    </label>
  );
  if (!tip) return field;
  return (
    <div className="relative [&>label>span:first-child]:pr-24">
      {field}
      <InfoTip about={label} className="!absolute right-0 top-0">
        {tip}
      </InfoTip>
    </div>
  );
}
