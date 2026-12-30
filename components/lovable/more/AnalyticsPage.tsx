'use client';

import { useMemo, useState } from 'react';
import { ExternalLink, Rocket } from 'lucide-react';
import { compact, minutes, myTimeZone, num, useOwner, type Analytics, type DayCount, type NameCount } from '@/lib/cloud/more-client';
import { regionName } from '@/lib/cloud/regions';
import { primaryUrl, useSandboxSite } from '@/lib/cloud/sites-client';
import { BarList, ChartCard, COLORS, DayChart, largest, Legend, Ring, share, useColorsFor, type Series } from './charts';
import { TurnOnCloud, useMore } from './context';
import { Card, DateRange, ErrorNote, Loading, niceDay, Page, presetRange, RefreshButton, Table, TD, TH, type Range } from './ui';
import WorldMap, { countryName } from './WorldMap';

type Metric = 'views' | 'optins' | 'rate';

const DEVICE_COLORS: Record<string, string> = { Mobile: COLORS[0], Desktop: COLORS[1], Tablet: COLORS[2] };
const SECONDS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
const short = (s: number) => (s < 60 ? `${s}s` : s % 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s / 60}m`);
const rate = (optins: number, unique: number) => (unique ? Math.round((optins / unique) * 1000) / 10 : 0);
const percent = (n: number) => `${n}%`;

/** More › Analytics › Overview */
export default function AnalyticsPage() {
  const { backendId, sandbox, siteId, publish } = useMore();
  const [range, setRange] = useState<Range>(() => presetRange('30d'));
  const { site } = useSandboxSite(sandbox.id, siteId);
  const url = site ? primaryUrl(site) : '';
  const { data, error, loading, reload } = useOwner<Analytics>('analytics', backendId ? { appId: backendId, from: range.from, to: range.to, tz: myTimeZone() } : null);

  return (
    <Page
      title="Overview"
      sub="See how many people visit your published app, where they come from and how many send a form. Use it to find out which pages and ads work, and what to improve next."
      guide="analytics"
      actions={
        backendId && (
          <>
            <DateRange value={range} onChange={setRange} />
            <RefreshButton loading={loading} onClick={reload} />
          </>
        )
      }
    >
      {!backendId ? (
        <TurnOnCloud what="Visits, opt-ins and chats are counted by your app's own backend, without cookies." />
      ) : error && !data ? (
        <ErrorNote text={error} onRetry={reload} />
      ) : !data ? (
        <Card>
          <Loading label="Loading your visits" rows={6} />
        </Card>
      ) : (
        <>
          {error && <ErrorNote text={error} onRetry={reload} />}
          {!url && !data.views && (
            <div className="lm-card px-18 py-14 flex flex-wrap items-center justify-between gap-12">
              <p className="text-[13px] leading-[20px] text-[var(--lm-ink-2)]">Your app isn&rsquo;t published yet. Counting starts by itself once it is; visits to the preview are left out.</p>
              <button type="button" className="lm-btn lm-btn-dark" onClick={publish}>
                <Rocket className="w-14 h-14" /> Publish
              </button>
            </div>
          )}
          <Numbers data={data} busy={loading} url={url} />
        </>
      )}
    </Page>
  );
}

function Numbers({ data, busy, url }: { data: Analytics; busy: boolean; url: string }) {
  const [metric, setMetric] = useState<Metric>('views');
  const days = data.days.map((d) => d.day);
  const tiles: { id: Metric; label: string; value: string; hint?: string }[] = [
    { id: 'views', label: 'Page views', value: compact(data.views) },
    { id: 'optins', label: 'Opt-ins', value: compact(data.optins), hint: 'Forms sent on your published app' },
    { id: 'rate', label: 'Opt-in rate', value: percent(rate(data.optins, data.unique)), hint: 'Opt-ins for every 100 unique page views' },
  ];
  const series: Series[] =
    metric === 'views'
      ? [
          { name: 'Page views', color: COLORS[0], values: data.days.map((d) => d.views) },
          { name: 'Unique page views', color: COLORS[1], values: data.days.map((d) => d.unique) },
        ]
      : metric === 'optins'
        ? [{ name: 'Opt-ins', color: COLORS[0], values: data.days.map((d) => d.optins) }]
        : [{ name: 'Opt-in rate', color: COLORS[0], values: data.days.map((d) => rate(d.optins, d.unique)) }];
  const title = tiles.find((t) => t.id === metric)!.label;

  return (
    <>
      <div className="grid grid-cols-1 xs:grid-cols-3 gap-12" role="group" aria-label="Choose what the chart shows">
        {tiles.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={metric === t.id}
            title={t.hint}
            onClick={() => setMetric(t.id)}
            className={`lm-card px-16 py-12 text-left transition-colors ${metric === t.id ? '!border-[var(--brand-main)] shadow-[0_0_0_1px_var(--brand-main)]' : 'hover:border-[var(--lm-line-2)]'}`}
          >
            <span className="block text-[13px] text-[var(--lm-ink-2)]">{t.label}</span>
            <span className="block mt-4 text-[24px] leading-[30px] font-semibold tracking-tight">{t.value}</span>
          </button>
        ))}
      </div>

      <ChartCard
        title={title}
        busy={busy}
        table={() => ({ head: ['Day', ...series.map((s) => s.name)], rows: days.map((d, i) => [niceDay(d), ...series.map((s) => (metric === 'rate' ? percent(s.values[i]) : num(s.values[i])))]).reverse() })}
      >
        <DayChart kind="line" days={days} series={series} label={`${title} by day`} format={metric === 'rate' ? percent : num} axis={metric === 'rate' ? percent : compact} />
        {series.length > 1 && <Legend items={series} />}
      </ChartCard>

      <ChartCard
        title="Average time"
        busy={busy}
        above={
          <dl className="grid grid-cols-2 gap-12 mb-14">
            <div>
              <dt className="text-[12px] text-[var(--lm-ink-2)]">Average time</dt>
              <dd className="mt-2 text-[22px] leading-[28px] font-semibold tracking-tight">{minutes(data.avgSeconds)} min</dd>
            </div>
            <div>
              <dt className="text-[12px] text-[var(--lm-ink-2)]">Left within 30 seconds</dt>
              <dd className="mt-2 text-[22px] leading-[28px] font-semibold tracking-tight">{share(data.shortExits, data.sessions)}</dd>
            </div>
          </dl>
        }
        table={() => ({ head: ['Day', 'Average time'], rows: data.days.map((d) => [niceDay(d.day), short(d.seconds)]).reverse() })}
      >
        <DayChart kind="bars" days={days} series={[{ name: 'Average time', color: COLORS[0], values: data.days.map((d) => d.seconds) }]} label="Average time by day" height={190} format={short} axis={short} sizes={SECONDS} />
      </ChartCard>

      <div className="grid md:grid-cols-2 gap-12 items-stretch">
        <PagesCard data={data} busy={busy} url={url} />
        <ChartCard title="Device type" busy={busy} table={() => ({ head: ['Device', 'Page views', 'Share'], rows: data.devices.map((d) => [d.name, num(d.count), share(d.count, data.views)]) })}>
          <Ring label="Device type" parts={data.devices.map((d) => ({ ...d, color: DEVICE_COLORS[d.name] ?? COLORS[3] }))} />
        </ChartCard>
      </div>

      <div className="grid md:grid-cols-2 gap-12 items-stretch">
        <Card title="Top browsers">
          <div className="mt-14">
            <BarList items={data.browsers} />
          </div>
        </Card>
        <Card title="Top client IPs" sub={data.ips.length ? 'The last part is left out, to protect your visitors.' : undefined}>
          <div className="mt-14">
            <BarList items={data.ips} mono />
          </div>
        </Card>
      </div>

      <LocationCard data={data} busy={busy} />
      <AcquisitionCard data={data} days={days} busy={busy} />
    </>
  );
}

function PagesCard({ data, busy, url }: { data: Analytics; busy: boolean; url: string }) {
  const parts = largest(data.pages.map((p) => ({ name: p.path, count: p.views })));
  // The server sends the 100 busiest pages; any others count as "Other" too
  const listed = data.pages.reduce((t, p) => t + p.views, 0);
  if (data.views > listed) {
    const other = parts.find((p) => p.name === 'Other');
    if (other) other.count += data.views - listed;
    else parts.push({ name: 'Other', count: data.views - listed });
  }
  const color = useColorsFor(parts.map((p) => p.name));
  return (
    <ChartCard title="Page views by page" busy={busy} table={() => ({ head: ['Page', 'Views', 'Share'], rows: data.pages.map((p) => [p.path, num(p.views), share(p.views, data.views)]) })}>
      <Ring label="Page views by page" parts={parts.map((p) => ({ ...p, color: color(p.name) }))} />
      {data.pages.length > 0 && (
        <div className="mt-14 max-h-[300px] overflow-y-auto lm-scroll">
          <Table label="Pages">
            <thead>
              <tr>
                <th scope="col" className={`${TH} !pl-0`}>Page</th>
                <th scope="col" className={`${TH} !text-right !px-8`}>Views</th>
                <th scope="col" className={`${TH} !text-right !px-8`}>Sessions</th>
                <th scope="col" className={`${TH} !text-right !px-8`}>Avg. time</th>
                <th scope="col" className={`${TH} !px-0 w-24`}>
                  <span className="lm-sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.pages.map((p) => (
                <tr key={p.path}>
                  <td className={`${TD} !pl-0 max-w-[140px] truncate`} title={p.path}>
                    {p.path}
                  </td>
                  <td className={`${TD} !px-8 text-right tabular-nums`}>{num(p.views)}</td>
                  <td className={`${TD} !px-8 text-right tabular-nums`}>{num(p.sessions)}</td>
                  <td className={`${TD} !px-8 text-right tabular-nums`}>{minutes(p.seconds)}</td>
                  <td className={`${TD} !px-0 text-right`}>
                    {url && (
                      <a href={`${url}${p.path.startsWith('/') ? p.path : `/${p.path}`}`} target="_blank" rel="noopener noreferrer" className="inline-flex p-4 text-[var(--lm-ink-3)] hover:text-[var(--lm-ink)]" aria-label={`Open ${p.path}`} title="Open this page">
                        <ExternalLink className="w-13 h-13" />
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </ChartCard>
  );
}

function Choice<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { id: T; label: string }[]; label: string }) {
  return (
    <div className="lm-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" className="!h-24 !px-10 !text-[12px]" data-active={value === o.id} aria-pressed={value === o.id} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** "Ahmedabad, IN" → "Ahmedabad, India" */
const cityPlace = (name: string) => name.replace(/(^|, )([A-Z]{2})$/, (_, comma, code) => comma + countryName(code));
/** "GJ, IN" → "Gujarat, India". Some regions go by two codes, so the same name is counted together. */
function regionPlaces(list: NameCount[]): NameCount[] {
  const places = new Map<string, number>();
  for (const r of list) {
    const name = r.name.replace(/^([A-Z0-9]{1,3}), ([A-Z]{2})$/, (_, region, code) => `${regionName(region, code)}, ${countryName(code)}`);
    places.set(name, (places.get(name) ?? 0) + r.count);
  }
  return [...places].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

function LocationCard({ data, busy }: { data: Analytics; busy: boolean }) {
  const [by, setBy] = useState<'country' | 'region' | 'city'>('country');
  const list: NameCount[] = by === 'country' ? data.countries.map((c) => ({ ...c, name: countryName(c.name) })) : by === 'region' ? regionPlaces(data.regions) : data.cities.map((c) => ({ ...c, name: cityPlace(c.name) }));
  return (
    <ChartCard
      title="Location"
      busy={busy}
      right={<Choice label="Group by" value={by} onChange={setBy} options={[{ id: 'country', label: 'Country' }, { id: 'region', label: 'Region' }, { id: 'city', label: 'City' }]} />}
      table={() => ({ head: ['Place', 'Page views', 'Share'], rows: list.map((c) => [c.name, num(c.count), share(c.count, data.views)]) })}
    >
      <div className="grid md:grid-cols-[minmax(0,1fr)_210px] gap-20">
        <WorldMap countries={data.countries} />
        <ul className="max-h-[260px] overflow-y-auto lm-scroll flex flex-col pr-4" tabIndex={list.length > 8 ? 0 : undefined} aria-label={`Page views by ${by}`}>
          {list.map((c) => (
            <li key={c.name} className="flex items-center justify-between gap-12 h-28 text-[13px] shrink-0">
              <span className="min-w-0 truncate" title={c.name}>
                {c.name}
              </span>
              <span className="tabular-nums text-[var(--lm-ink-2)]">{num(c.count)}</span>
            </li>
          ))}
          {!list.length && <li className="text-[13px] leading-[19px] text-[var(--lm-ink-3)]">{data.views && by !== 'country' ? `No ${by === 'city' ? 'cities' : 'regions'} known for these visits.` : 'Nothing in this period'}</li>}
        </ul>
      </div>
    </ChartCard>
  );
}

/** Rows of (day, name, count) as one line of values for each name, the largest first and "Other" last */
function byName(rows: DayCount[], days: string[]) {
  const at = new Map(days.map((d, i) => [d, i]));
  const names = new Map<string, number[]>();
  for (const r of rows) {
    const i = at.get(r.day);
    if (i === undefined) continue;
    if (!names.has(r.name)) names.set(r.name, days.map(() => 0));
    names.get(r.name)![i] += r.count;
  }
  const sum = (v: number[]) => v.reduce((t, n) => t + n, 0);
  return [...names].map(([name, values]) => ({ name, values })).sort((a, b) => Number(a.name === 'Other') - Number(b.name === 'Other') || sum(b.values) - sum(a.values));
}

function AcquisitionCard({ data, days, busy }: { data: Analytics; days: string[]; busy: boolean }) {
  const [by, setBy] = useState<'sources' | 'channels'>('sources');
  const rows = useMemo(() => byName(data[by], days), [data, by, days]);
  const color = useColorsFor(rows.map((r) => r.name));
  const series = rows.map((r) => ({ ...r, color: color(r.name) }));
  return (
    <ChartCard
      title="Acquisition"
      busy={busy}
      right={<Choice label="Group by" value={by} onChange={setBy} options={[{ id: 'sources', label: 'Sources' }, { id: 'channels', label: 'Channels' }]} />}
      table={() => ({ head: [by === 'sources' ? 'Source' : 'Channel', 'Sessions', 'Share'], rows: series.map((s) => [s.name, num(s.values.reduce((t, n) => t + n, 0)), share(s.values.reduce((t, n) => t + n, 0), data.sessions)]) })}
    >
      <DayChart kind="bars" days={days} series={series} label={`Visits by ${by === 'sources' ? 'source' : 'channel'} and day`} height={220} axis={compact} />
      {series.length > 0 && <Legend items={series} />}
    </ChartCard>
  );
}
