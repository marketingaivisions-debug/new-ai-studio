'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Table2 } from 'lucide-react';
import { num } from '@/lib/cloud/more-client';
import { Card, niceDay, TD, TH } from './ui';

/**
 * Charts of the More area, drawn as SVG: lines and bars by day, a ring, and lists with bars.
 * Values can be read with the pointer or the arrow keys, and each chart has its numbers as a table
 * behind the button in its corner.
 */

// Checked on the card colour for contrast and colour blindness. The order is fixed, and a colour
// belongs to a thing (a page, a source): it keeps it when the dates change.
export const COLORS = ['#3b82f6', '#0ea5b7', '#d97706', '#db2777', '#4d7c0f', '#8b5cf6'];
export const OTHER = '#6b7080';

/** Gives every name a colour it keeps while the page is open. "Other" is always grey. */
export function useColorsFor(names: string[]) {
  const kept = useRef(new Map<string, number>());
  const key = names.join('\n');
  return useMemo(() => {
    const taken = new Set<number>();
    const waiting: string[] = [];
    for (const n of key.split('\n')) {
      if (!n || n === 'Other') continue;
      const c = kept.current.get(n);
      if (c !== undefined && !taken.has(c)) taken.add(c);
      else waiting.push(n);
    }
    for (const n of waiting) {
      let c = 0;
      while (taken.has(c)) c++;
      taken.add(c);
      kept.current.set(n, c);
    }
    const colors = new Map(key.split('\n').map((n) => [n, n === 'Other' ? OTHER : COLORS[kept.current.get(n) ?? 0] ?? OTHER]));
    return (name: string) => colors.get(name) ?? OTHER;
  }, [key]);
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

// ---------------------------------------------------------------- card, legend, table

export interface TableData {
  head: string[];
  rows: (string | number)[][];
}

/** A card with a chart and, behind the button in its corner, the same numbers as a table */
export function ChartCard({ title, right, busy, table, above, children, className = '' }: { title: string; right?: React.ReactNode; busy?: boolean; table: () => TableData; above?: React.ReactNode; children: React.ReactNode; className?: string }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card
      title={title}
      className={className}
      right={
        // As high as the title's line, so buttons of any size sit level with it
        <div className="h-20 flex items-center gap-8">
          {right}
          <button type="button" className="lm-btn lm-btn-ghost !h-28 !w-28 !px-0 -mr-6" aria-pressed={asTable} aria-label={asTable ? `Show ${title} as a chart` : `Show ${title} as a table`} title={asTable ? 'Show as a chart' : 'Show as a table'} onClick={() => setAsTable((v) => !v)}>
            {asTable ? <BarChart3 className="w-14 h-14" /> : <Table2 className="w-14 h-14" />}
          </button>
        </div>
      }
    >
      <div className={`mt-14 transition-opacity ${busy ? 'opacity-50' : ''}`} aria-busy={busy}>
        {above}
        {asTable ? <Numbers label={title} data={table()} /> : children}
      </div>
    </Card>
  );
}

function Numbers({ label, data }: { label: string; data: TableData }) {
  return (
    <div className="max-h-[280px] overflow-auto lm-scroll" tabIndex={0} role="region" aria-label={`${label}, as a table`}>
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {data.head.map((h, i) => (
              <th key={h} scope="col" className={`${TH} sticky top-0 bg-[var(--lm-surface)] ${i ? '!text-right' : ''}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className={`${TD} !py-7 ${j ? 'text-right tabular-nums' : ''}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
          {!data.rows.length && (
            <tr>
              <td className={TD} colSpan={data.head.length}>
                Nothing in this period.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function Legend({ items }: { items: { name: string; color: string }[] }) {
  return (
    <ul className="mt-8 flex flex-wrap items-center justify-center gap-x-16 gap-y-4 text-[12px] text-[var(--lm-ink-2)]">
      {items.map((i) => (
        <li key={i.name} className="inline-flex items-center gap-6">
          <span className="w-8 h-8 rounded-2 shrink-0" style={{ background: i.color }} aria-hidden /> {i.name}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- by day

export interface Series {
  name: string;
  color: string;
  values: number[];
}

/** Round steps for the axis, from 0 to the first one at or above the highest value */
function ticksFor(max: number, sizes: number[] = []) {
  if (max <= 0) return [0, 1, 2, 3, 4];
  let step = sizes.find((s) => s * 5 >= max);
  if (!step) {
    const rough = max / 5;
    const p = 10 ** Math.floor(Math.log10(rough));
    step = Math.max(1, ((p <= 1 ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10]).find((m) => m * p >= rough) ?? 10) * p);
  }
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step!);
}

/** A curve through every point that never dips below or rises above its neighbours */
function curve(pts: [number, number][]) {
  if (pts.length < 2) return '';
  const n = pts.length;
  const slope = Array.from({ length: n - 1 }, (_, i) => (pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0]));
  const m = pts.map((_, i) => (i === 0 ? slope[0] : i === n - 1 ? slope[n - 2] : slope[i - 1] * slope[i] <= 0 ? 0 : (2 * slope[i - 1] * slope[i]) / (slope[i - 1] + slope[i])));
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const h = (pts[i + 1][0] - pts[i][0]) / 3;
    d += `C${(pts[i][0] + h).toFixed(1)},${(pts[i][1] + m[i] * h).toFixed(1)} ${(pts[i + 1][0] - h).toFixed(1)},${(pts[i + 1][1] - m[i + 1] * h).toFixed(1)} ${pts[i + 1][0].toFixed(1)},${pts[i + 1][1].toFixed(1)}`;
  }
  return d;
}

const bar = (x: number, y: number, w: number, h: number, round: boolean) => {
  const r = round ? Math.min(4, w / 2, h) : 0;
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
};

const TOP = 10;
const RIGHT = 12;
const BOTTOM = 28;

/** Values by day, as smooth lines or as bars (stacked when there is more than one series) */
export function DayChart({
  kind,
  days,
  series,
  label,
  height = 236,
  format = num,
  axis = format,
  sizes,
}: {
  kind: 'line' | 'bars';
  days: string[];
  series: Series[];
  label: string;
  height?: number;
  format?: (n: number) => string;
  axis?: (n: number) => string;
  sizes?: number[];
}) {
  const [box, width] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const n = days.length;
  const stacked = kind === 'bars' && series.length > 1;
  const sum = (i: number) => series.reduce((t, s) => t + (s.values[i] ?? 0), 0);
  const max = Math.max(0, ...(stacked ? days.map((_, i) => sum(i)) : series.flatMap((s) => s.values)));
  const ticks = ticksFor(max, sizes);
  const top = ticks[ticks.length - 1];
  const left = Math.max(28, ...ticks.map((t) => axis(t).length * 6.4 + 12));
  const plotW = Math.max(0, width - left - RIGHT);
  const plotH = height - TOP - BOTTOM;
  const band = plotW / Math.max(1, n);
  const x = (i: number) => (kind === 'bars' ? left + band * (i + 0.5) : left + (n < 2 ? plotW / 2 : (plotW * i) / (n - 1)));
  const y = (v: number) => TOP + plotH * (1 - v / top);
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / 68))));
  const now = at !== null && at < n ? at : null;

  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left - left;
    const i = kind === 'bars' ? Math.floor(px / band) : Math.round(px / (plotW / Math.max(1, n - 1)));
    setAt(Math.min(n - 1, Math.max(0, n < 2 ? 0 : i)));
  };
  const keys = (e: React.KeyboardEvent) => {
    const to = { ArrowLeft: (now ?? n) - 1, ArrowRight: (now ?? -1) + 1, Home: 0, End: n - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setAt(Math.min(n - 1, Math.max(0, to)));
  };
  const shown = now === null ? [] : stacked ? series.filter((s) => s.values[now] > 0) : series;

  return (
    <div
      ref={box}
      className="relative rounded-8 outline-none focus-visible:ring-2 focus-visible:ring-[var(--lm-brand)]"
      style={{ height, touchAction: 'pan-y' }}
      tabIndex={0}
      role="group"
      aria-label={`${label}. Use the arrow keys to read each day.`}
      onPointerMove={move}
      onPointerLeave={() => setAt(null)}
      onBlur={() => setAt(null)}
      onKeyDown={keys}
    >
      {width > 0 && (
        <svg width={width} height={height} className="block" aria-hidden>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={left} x2={width - RIGHT} y1={y(t)} y2={y(t)} stroke="var(--lm-line)" strokeWidth={1} shapeRendering="crispEdges" />
              <text x={left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--lm-ink-3)">
                {axis(t)}
              </text>
            </g>
          ))}
          {days.map((d, i) =>
            i % every === 0 ? (
              <text key={d} x={x(i)} y={height - 8} textAnchor={x(i) > width - 26 ? 'end' : 'middle'} fontSize={11} fill="var(--lm-ink-3)">
                {niceDay(d, false)}
              </text>
            ) : null
          )}
          {kind === 'line' ? (
            <>
              {now !== null && <line x1={x(now)} x2={x(now)} y1={TOP} y2={TOP + plotH} stroke="var(--lm-line-2)" strokeWidth={1} shapeRendering="crispEdges" />}
              {series.map((s, k) => {
                const pts = s.values.map((v, i): [number, number] => [x(i), y(v)]);
                return (
                  <g key={s.name}>
                    {k === 0 && n > 1 && <path d={`${curve(pts)}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill={s.color} opacity={0.1} />}
                    <path d={curve(pts)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                    {(n < 2 ? [0] : now !== null ? [now] : []).map((i) => (
                      <circle key={i} cx={x(i)} cy={y(s.values[i])} r={5} fill={s.color} stroke="var(--lm-surface)" strokeWidth={2} />
                    ))}
                  </g>
                );
              })}
            </>
          ) : (
            days.map((d, i) => {
              const w = Math.max(2, Math.min(24, band * 0.64));
              let base = 0;
              const parts = series.filter((s) => s.values[i] > 0);
              return (
                <g key={d} opacity={now === null || now === i ? 1 : 0.55}>
                  {parts.map((s, k) => {
                    const y1 = y(base);
                    base += s.values[i];
                    const last = k === parts.length - 1;
                    // Parts are kept apart by a thin gap
                    const h = Math.max(1.5, y1 - y(base) - (last ? 0 : 2));
                    return <path key={s.name} d={bar(x(i) - w / 2, y1 - h, w, h, last)} fill={s.color} />;
                  })}
                </g>
              );
            })
          )}
        </svg>
      )}
      {max <= 0 && width > 0 && <div className="absolute inset-x-0 top-[38%] text-center text-[13px] text-[var(--lm-ink-3)] pointer-events-none">Nothing in this period</div>}
      {now !== null && max > 0 && (
        <div className={TIP} style={{ top: 4, left: x(now), transform: x(now) > width / 2 ? 'translateX(calc(-100% - 12px))' : 'translateX(12px)' }}>
          <div className="text-[11px] text-[var(--lm-ink-3)]">{niceDay(days[now])}</div>
          {shown.map((s) => (
            <div key={s.name} className="mt-4 flex items-center gap-8">
              <span className="w-10 h-2 rounded-2 shrink-0" style={{ background: s.color }} />
              <strong className="font-semibold tabular-nums">{format(s.values[now])}</strong>
              <span className="text-[var(--lm-ink-2)]">{s.name}</span>
            </div>
          ))}
          {!shown.length && <div className="mt-4 text-[var(--lm-ink-2)]">None</div>}
        </div>
      )}
      <span className="lm-sr-only" aria-live="polite">
        {now !== null ? `${niceDay(days[now])}: ${series.map((s) => `${format(s.values[now])} ${s.name}`).join(', ')}` : ''}
      </span>
    </div>
  );
}

const TIP = 'absolute z-10 pointer-events-none rounded-8 border border-[var(--lm-line-2)] bg-[var(--lm-raised)] px-10 py-8 text-[12px] leading-[16px] whitespace-nowrap shadow-lg';

// ---------------------------------------------------------------- parts of a whole

export interface Part {
  name: string;
  count: number;
  color: string;
}

export const share = (count: number, total: number) => (total ? `${Math.round((count / total) * 1000) / 10}%` : '0%');

/** The largest few, and the rest together as "Other" */
export function largest<T extends { name: string; count: number }>(items: T[], most = 5): { name: string; count: number }[] {
  if (items.length <= most + 1) return items;
  return [...items.slice(0, most), { name: 'Other', count: items.slice(most).reduce((t, i) => t + i.count, 0) }];
}

/** A ring with its total in the middle and a legend that also says how many and what share */
export function Ring({ parts, label, size = 168 }: { parts: Part[]; label: string; size?: number }) {
  const [on, setOn] = useState<string | null>(null);
  const total = parts.reduce((t, p) => t + p.count, 0);
  const thick = 24;
  const r = (size - thick) / 2;
  const around = 2 * Math.PI * r;
  const gap = parts.length > 1 ? 2 : 0;
  let from = 0;
  return (
    <div className="flex flex-wrap items-center gap-x-18 gap-y-14">
      <div className="relative shrink-0 mx-auto" style={{ width: size, height: size }}>
        <svg width={size} height={size} role="img" aria-label={`${label}: ${parts.map((p) => `${p.name} ${share(p.count, total)}`).join(', ') || 'nothing yet'}`}>
          <g transform={`rotate(-90 ${size / 2} ${size / 2})`} fill="none" strokeWidth={thick}>
            {!total && <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--lm-chip)" />}
            {parts.map((p) => {
              const len = (p.count / Math.max(1, total)) * around;
              const start = from;
              from += len;
              if (!p.count) return null;
              return (
                <circle
                  key={p.name}
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  stroke={p.color}
                  strokeDasharray={`${Math.max(1.5, len - gap)} ${around}`}
                  strokeDashoffset={-start}
                  opacity={on && on !== p.name ? 0.45 : 1}
                  className="transition-opacity"
                  onPointerEnter={() => setOn(p.name)}
                  onPointerLeave={() => setOn(null)}
                />
              );
            })}
          </g>
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center px-30">
          {on ? (
            <>
              <span className="text-[16px] font-semibold">{num(parts.find((p) => p.name === on)?.count ?? 0)}</span>
              <span className="max-w-full truncate text-[11px] text-[var(--lm-ink-2)]">{on}</span>
            </>
          ) : (
            <span className="text-[18px] font-semibold text-[var(--lm-ink-2)]">{num(total)}</span>
          )}
        </div>
      </div>
      <ul className="flex-1 min-w-[150px] flex flex-col">
        {parts.map((p) => (
          <li key={p.name} className="flex items-center gap-8 h-26 text-[13px]" onPointerEnter={() => setOn(p.name)} onPointerLeave={() => setOn(null)}>
            <span className="w-8 h-8 rounded-2 shrink-0" style={{ background: p.color }} aria-hidden />
            <span className="flex-1 min-w-0 truncate" title={p.name}>
              {p.name}
            </span>
            <span className="tabular-nums text-[var(--lm-ink-2)]">{num(p.count)}</span>
            <span className="w-44 text-right tabular-nums text-[var(--lm-ink-3)]">{share(p.count, total)}</span>
          </li>
        ))}
        {!parts.length && <li className="text-[13px] text-[var(--lm-ink-3)]">Nothing in this period</li>}
      </ul>
    </div>
  );
}

/** Names with their counts and a bar that compares them */
export function BarList({ items, mono }: { items: { name: string; count: number }[]; mono?: boolean }) {
  const most = Math.max(1, ...items.map((i) => i.count));
  if (!items.length) return <p className="text-[13px] text-[var(--lm-ink-3)]">Nothing in this period</p>;
  return (
    <ul className="flex flex-col gap-12">
      {items.map((i) => (
        <li key={i.name} title={`${i.name}: ${num(i.count)}`}>
          <div className="flex items-center justify-between gap-12 text-[13px]">
            <span className={`min-w-0 truncate ${mono ? 'font-mono text-[12px]' : ''}`}>{i.name}</span>
            <span className="tabular-nums text-[var(--lm-ink-2)]">{num(i.count)}</span>
          </div>
          <div className="mt-6 h-4 rounded-2" style={{ width: `${Math.max(1, (i.count / most) * 100)}%`, background: COLORS[0] }} aria-hidden />
        </li>
      ))}
    </ul>
  );
}
