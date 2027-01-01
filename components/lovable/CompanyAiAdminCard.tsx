'use client';

import LearnButton from '@/components/lovable/guide/LearnButton';
import { brand } from '@/config/brand';
import { Fragment, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Calculator, Check, Download, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { COMPANY_AI_NAME, formatTokens } from '@/lib/ai/company-ai';
import { downloadCsv as saveCsv } from '@/lib/cloud/more-client';

type Prices = { input: number; output: number; cacheHit?: number };

/** The model as the admin sees it, with the prices (dollars per million tokens) */
type Tier = {
  key: 'core';
  name: string;
  context: string;
  maxOutput: string;
  note: string;
  peak: Prices;
  offPeak: Prices;
  backup: { input: number; output: number } | null;
};

type Person = {
  id: string;
  email: string;
  full_name: string | null;
  role: string;
  /** Whether they can use it now, or what stops them; left out by a database without the newest migration */
  access?: 'ok' | 'not_approved' | 'ai_paused' | 'plan_needed' | 'trial_ended';
  tokens_window: number;
  tokens_month: number;
  payg_tokens_month: number;
  payg_month: number;
  cost_month?: number;
  owed: number;
  builds_month: number;
  last_used_at: string | null;
  window_tokens: number | null;
  monthly_tokens: number | null;
  custom: boolean;
  payg_allowed: boolean;
  payg_cap_usd?: number | null;
  window_hours?: number;
};

type TierUse = { tier: 'core' | 'pro' | 'unknown'; requests: number; input: number; output: number; cost: number };

/** What GET /api/admin/company-ai returns. No key itself ever comes back. */
type Status = {
  primary_connected: boolean;
  primary_hint: string | null;
  primary_readable: boolean | null;
  backup_connected: boolean;
  backup_hint: string | null;
  backup_readable: boolean | null;
  enabled: boolean;
  window_tokens: number | null;
  monthly_tokens: number | null;
  team_window_tokens?: number | null;
  team_monthly_tokens?: number | null;
  monthly_budget_usd?: number | null;
  team_block?: 'budget' | 'team_window' | 'team_month' | null;
  payg_enabled: boolean;
  payg_price_per_million: number;
  payg_price_pro?: number | null;
  tokens_window: number;
  cost_window: number;
  cost_today: number;
  cost_month: number;
  tokens_month: number;
  tokens_month_all?: number;
  input_month?: number;
  output_month?: number;
  payg_tokens_month?: number;
  payg_month: number;
  cost_payg_month?: number;
  paid_month?: number;
  by_tier?: TierUse[];
  owed_total: number;
  builds_month: number;
  people_month: number;
  backup_requests_today: number;
  encryption: 'ready' | 'missing' | 'too_short';
  encryptionEnv: string;
  peak_now?: boolean;
  people: Person[];
  /** The list of people could not be read */
  people_error?: string | null;
  tiers: Tier[];
};

type Detail = {
  hours: { hour: string; requests: number; tokens?: number; cached_tokens?: number; input_tokens: number; output_tokens: number; cost_usd: number; payg_usd: number; backup: number }[];
  days: { day: string; builds: number; tokens: number; payg_tokens: number; cached_tokens?: number; input_tokens: number; output_tokens: number; cost_usd: number; payg_usd: number }[];
  payments: { at: string; amount_usd: number; note: string | null }[];
  owed: number;
};

async function call(method: 'GET' | 'POST' | 'DELETE', body?: Record<string, unknown>, query = '') {
  try {
    const res = await fetch(`/api/admin/company-ai${query}`, {
      method,
      cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => null);
    const status = data && Array.isArray(data.tiers) ? (data as Status) : null;
    return { status, data, error: res.ok && data?.success ? null : String(data?.error || 'Something went wrong. Try again.') };
  } catch {
    return { status: null, data: null, error: `Couldn't reach ${brand.shortName}. Check your connection and try again.` };
  }
}

const n = (v: unknown) => Number(v) || 0;

/** "$0", "<$0.01", "$1.23", "$1,234.56" */
const money = (v: number | null | undefined) => {
  const x = n(v);
  return x === 0 ? '$0' : x < 0.01 ? '<$0.01' : `$${x.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/** Dollars per million tokens: "$0.30", "$0.006" */
const perM = (v: number) => `$${v >= 0.1 ? v.toFixed(2) : String(Number(v.toFixed(4)))}`;

/** Dollars for an estimate: "$0.0123", "$1.20", "$1,234" */
const est = (v: number) =>
  v === 0 ? '$0' : Math.abs(v) < 0.1 ? `$${v.toFixed(4)}` : Math.abs(v) < 1000 ? `$${v.toFixed(2)}` : `$${Math.round(v).toLocaleString()}`;

const hourLabel = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: 'numeric' });
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const ago = (iso: string | null) => {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

/** "30k", "2M", "1,000" -> a number of tokens; null when it isn't a number. Empty means no limit (handled by the caller). */
function amount(v: string): number | null {
  const s = v.replace(/[,\s_]/g, '').toLowerCase();
  const m = s.match(/^(\d+(?:\.\d+)?)([kmb])?$/);
  if (!m) return null;
  return Math.round(Number(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : m[2] === 'b' ? 1e9 : 1));
}

/** 1000000 -> "1M", 500000 -> "500K" */
function toInput(v: number | null | undefined): string {
  if (v == null) return '';
  const x = Number(v);
  if (x >= 1e9 && x % 1e9 === 0) return `${x / 1e9}B`;
  if (x >= 1e6 && x % 1e6 === 0) return `${x / 1e6}M`;
  if (x >= 1e3 && x % 1e3 === 0) return `${x / 1e3}K`;
  return String(x);
}

/** Dollars typed in a box: a number, null when empty, NaN when it isn't one */
const dollarsIn = (v: string) => (v.trim() === '' ? null : Number(v.replace(/[$\s,]/g, '')));
const toDollarsInput = (v: number | null | undefined) => (v == null ? '' : String(Number(v)));

/** What a limit box will save, under the box: "= 5,000,000 tokens", "No limit", or what's wrong */
function LimitHint({ value, saved }: { value: string; saved: number | null | undefined }) {
  const t = value.trim();
  const v = t ? amount(t) : null;
  const changed = saved !== undefined && (t ? v : null) !== (saved === null ? null : Number(saved));
  return (
    <div className="text-[11px] text-[var(--lm-ink-3)]">
      {t && v === null ? (
        <span className="text-[var(--lm-danger-ink,#b91c1c)]">Type a number like 500K or 2M</span>
      ) : t ? (
        `= ${v!.toLocaleString()} tokens`
      ) : (
        'No limit'
      )}
      {changed && !(t && v === null) && <span className="ml-6 text-[var(--lm-warn-ink,#b45309)]">· not saved yet</span>}
    </div>
  );
}

/** A thin bar for "used of limit" */
function Meter({ used, limit }: { used: number; limit: number | null | undefined }) {
  if (limit == null || Number(limit) <= 0) return null;
  const share = Math.min(1, used / Number(limit));
  const color = share >= 1 ? 'var(--lm-danger,#dc2626)' : share >= 0.8 ? 'var(--lm-warn-ink,#d97706)' : 'var(--lm-ink-2)';
  return (
    <div className="mt-4 h-4 rounded-full bg-[var(--lm-chip)] overflow-hidden" role="meter" aria-valuemin={0} aria-valuemax={Number(limit)} aria-valuenow={used}>
      <div className="h-full rounded-full" style={{ width: `${Math.max(share * 100, used > 0 ? 2 : 0)}%`, background: color }} />
    </div>
  );
}

const DAY_PRESETS: [label: string, value: string][] = [
  ['100K', '100K'],
  ['500K', '500K'],
  ['1M', '1M'],
  ['1.5M', '1.5M'],
  ['3M', '3M'],
  ['5M', '5M'],
  ['No limit', ''],
];
const MONTH_PRESETS: [label: string, value: string][] = [
  ['1M', '1M'],
  ['5M', '5M'],
  ['10M', '10M'],
  ['50M', '50M'],
  ['100M', '100M'],
  ['No limit', ''],
];
const TEAM_WINDOW_PRESETS: [label: string, value: string][] = [
  ['5M', '5M'],
  ['10M', '10M'],
  ['25M', '25M'],
  ['50M', '50M'],
  ['No limit', ''],
];
const TEAM_MONTH_PRESETS: [label: string, value: string][] = [
  ['50M', '50M'],
  ['100M', '100M'],
  ['500M', '500M'],
  ['1B', '1B'],
  ['No limit', ''],
];

/** Round numbers the 5-hour suggestion is picked from */
const NICE_TOKENS = [1e4, 2e4, 2.5e4, 5e4, 1e5, 2e5, 2.5e5, 5e5, 1e6, 1.5e6, 2e6, 2.5e6, 5e6, 1e7, 2e7, 2.5e7, 5e7, 1e8, 2e8, 2.5e8, 5e8, 1e9, 2e9, 5e9];

/** A sensible 5-hour limit for a monthly one: about a fifth of the month, as a round number */
function suggestWindow(month: number): number {
  let best = NICE_TOKENS[0];
  for (const x of NICE_TOKENS) if (x <= month * 0.2) best = x;
  return best;
}

/**
 * Under a 5-hour box: what the monthly limit means per day, a suggested 5-hour limit with a button to use it, and a
 * warning when the 5-hour limit is as big as the month (then it does nothing).
 */
function WindowAdvice({ windowValue, monthValue, onUse, disabled, every = '5-hour' }: { every?: '5-hour' | 'daily'; windowValue: string; monthValue: string; onUse: (v: string) => void; disabled?: boolean }) {
  const m = monthValue.trim() ? amount(monthValue) : null;
  if (!m) return null;
  const w = windowValue.trim() ? amount(windowValue) : null;
  const suggested = suggestWindow(m);
  const even = Math.round(m / 30);
  return (
    <div className="rounded-[8px] border border-[var(--lm-line)] px-10 py-8 text-[11px] leading-[16px] text-[var(--lm-ink-3)] space-y-4">
      <div>
        A month has about 30 days, so {toInput(m)} a month is about {formatTokens(even)} a day if used evenly. Suggested {every} limit: <span className="font-semibold text-[var(--lm-ink)]">{toInput(suggested)}</span> (about
        a fifth of the month), so nobody uses the whole month at once.
      </div>
      {w !== null && w >= m ? (
        <div className="text-[var(--lm-danger-ink,#b91c1c)]">
          {w > m ? `The ${every} limit is bigger than the month, which isn’t allowed.` : `The ${every} limit equals the month, so it does nothing.`}
        </div>
      ) : w === null ? (
        <div>With no {every} limit, a person can use the whole month at once.</div>
      ) : null}
      {w !== suggested && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onUse(toInput(suggested))}
          className="h-22 px-8 rounded-full text-[11px] font-medium border border-[var(--lm-line)] text-[var(--lm-ink)] hover:bg-[var(--lm-chip)] disabled:opacity-50"
        >
          Use {toInput(suggested)}
        </button>
      )}
    </div>
  );
}

function Presets({ presets, value, onPick, disabled }: { presets: [string, string][]; value: string; onPick: (v: string) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap gap-4" role="group">
      {presets.map(([label, v]) => {
        // "No limit" is on when the box is empty; a number is on when the box holds that many tokens
        const on = v === '' ? value.trim() === '' : value.trim() !== '' && amount(value) === amount(v);
        return (
          <button
            key={label}
            type="button"
            disabled={disabled}
            aria-pressed={on}
            onClick={() => onPick(v)}
            className={`h-22 px-8 rounded-full text-[11px] font-medium border transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
              on
                ? 'bg-[var(--lm-ink)] text-[var(--lm-bg)] border-[var(--lm-ink)]'
                : 'border-[var(--lm-line)] text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)]'
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

const field =
  'h-36 rounded-[8px] border border-[var(--lm-line)] bg-transparent px-10 text-[13px] text-[var(--lm-ink)] outline-none focus:border-[var(--lm-ink-3)]';
const button =
  'h-36 px-14 rounded-[8px] text-[13px] font-medium border border-[var(--lm-line)] text-[var(--lm-ink)] hover:bg-[var(--lm-chip)] disabled:opacity-50';
const primaryButton =
  'h-36 px-14 rounded-[8px] text-[13px] font-medium bg-[var(--lm-ink)] text-[var(--lm-bg)] disabled:opacity-50';
const card = 'rounded-[12px] border border-[var(--lm-line)] p-18 space-y-18';
const h3 = 'text-[15px] font-semibold text-[var(--lm-ink)]';
const note = 'text-[12px] leading-[18px] text-[var(--lm-ink-3)]';

/** What the People table says about each person */
const ACCESS: Record<NonNullable<Person['access']>, string> = {
  ok: 'Can use it',
  not_approved: 'Account not approved',
  ai_paused: 'AI is paused',
  plan_needed: 'Needs a plan',
  trial_ended: 'Free trial ended',
};

/**
 * Admin → AI setup: company AI. AI STUDIO CORE runs on the company's main key. A backup
 * key takes over when the main one can't answer. Each person has a limit for each day and for each month,
 * everyone together can have limits too, and a monthly spend stop protects the bill. People can go past their limits on
 * pay-per-use when an admin allows it, up to their credit limit (app/api/admin/company-ai).
 */
export default function CompanyAiAdminCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const [primaryKey, setPrimaryKey] = useState('');
  const [backupKey, setBackupKey] = useState('');

  const [windowInput, setWindowInput] = useState('');
  const [monthInput, setMonthInput] = useState('');
  const [teamWindowInput, setTeamWindowInput] = useState('');
  const [teamMonthInput, setTeamMonthInput] = useState('');
  const [budgetInput, setBudgetInput] = useState('');
  const [paygInput, setPaygInput] = useState('');

  const [calcTokens, setCalcTokens] = useState('1M');

  const [editing, setEditing] = useState<string | null>(null);
  const [editWindow, setEditWindow] = useState('');
  const [editMonth, setEditMonth] = useState('');
  const [editCustom, setEditCustom] = useState(false);
  const [editCap, setEditCap] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [payNote, setPayNote] = useState('');
  const [detail, setDetail] = useState<{ id: string; data: Detail } | null>(null);

  const apply = (s: Status) => {
    setStatus(s);
    setUpdatedAt(new Date());
    setWindowInput(toInput(s.window_tokens));
    setMonthInput(toInput(s.monthly_tokens));
    setTeamWindowInput(toInput(s.team_window_tokens));
    setTeamMonthInput(toInput(s.team_monthly_tokens));
    setBudgetInput(toDollarsInput(s.monthly_budget_usd));
    setPaygInput(String(n(s.payg_price_per_million)));
  };

  const load = async () => {
    const r = await call('GET');
    if (r.status) {
      apply(r.status);
      setLoadError('');
    } else setLoadError(r.error || "Couldn't read company AI.");
  };

  /** New numbers from the server. What is typed in the boxes above and not saved yet stays. */
  const refresh = async () => {
    setBusy('refresh');
    const r = await call('GET');
    setBusy(null);
    if (!r.status || r.error) return toast.error(r.error || "Couldn't read company AI.");
    setStatus(r.status);
    setDetail(null);
    if (r.status.people_error) return toast.error(`Couldn't read the list of people: ${r.status.people_error}`);
    setUpdatedAt(new Date());
    toast.success('Up to date.');
  };

  useEffect(() => {
    load();
    // Runs once, when the card opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Runs an action, then shows the saved state from the server */
  const run = async (name: string, method: 'POST' | 'DELETE', body?: Record<string, unknown>, query = '', success = 'Saved.') => {
    setBusy(name);
    const r = await call(method, body, query);
    setBusy(null);
    if (r.error) {
      toast.error(r.error);
      return false;
    }
    if (r.status) apply(r.status);
    toast.success(success);
    return true;
  };

  const saveKey = async (which: 'primary' | 'backup') => {
    const key = (which === 'primary' ? primaryKey : backupKey).trim();
    if (!key) {
      document.getElementById(`${which}-key`)?.focus();
      return toast.error('Paste the key in the box first, then click this button.');
    }
    const ok = await run(`save-${which}`, 'POST', { action: which === 'primary' ? 'save_primary' : 'save_backup', key }, '', 'Key saved and checked.');
    if (ok) (which === 'primary' ? setPrimaryKey : setBackupKey)('');
  };

  const testKey = (which: 'primary' | 'backup') => run(`test-${which}`, 'POST', { action: 'test', which }, '', 'The key works.');

  const removeKey = (which: 'primary' | 'backup') => {
    if (!window.confirm(`Remove the ${which === 'primary' ? 'main' : 'backup'} key? Company AI can't be used without a key.`)) return;
    run(`remove-${which}`, 'DELETE', undefined, `?which=${which}`, 'Key removed.');
  };

  /** Reads two limit boxes; false (after a message) when one isn't a number */
  const readLimits = (a: string, b: string): [number | null, number | null] | false => {
    const w = a.trim() ? amount(a) : null;
    const m = b.trim() ? amount(b) : null;
    if ((a.trim() && w === null) || (b.trim() && m === null)) {
      toast.error('Limits are numbers of tokens, like 500K or 2M. Leave a box empty for no limit.');
      return false;
    }
    if (w !== null && m !== null && w > m) {
      toast.error(`The 5-hour limit (${toInput(w)}) can't be bigger than the monthly limit (${toInput(m)}). Try ${toInput(suggestWindow(m))}.`);
      return false;
    }
    return [w, m];
  };

  /** Turns company AI on or off for everyone, keeping the limits that are saved */
  const toggleEnabled = () => {
    if (!status) return;
    if (status.enabled && !window.confirm('Turn off company AI for everyone? Nobody can build with AI STUDIO CORE until you turn it on again.')) return;
    run('settings', 'POST', { action: 'settings', enabled: !status.enabled, windowTokens: status.window_tokens, monthlyTokens: status.monthly_tokens }, '',
      status.enabled ? 'Company AI is off for everyone.' : 'Company AI is on for everyone.');
  };

  /** Turns company AI on or off, and saves each person's limits */
  const saveSettings = (enabled: boolean) => {
    const l = readLimits(windowInput, monthInput);
    if (!l) return;
    run('settings', 'POST', { action: 'settings', enabled, windowTokens: l[0], monthlyTokens: l[1] }, '',
      enabled === status?.enabled ? 'Limits saved.' : enabled ? 'Company AI is on for everyone.' : 'Company AI is off.');
  };

  const saveTeam = () => {
    const l = readLimits(teamWindowInput, teamMonthInput);
    if (!l) return;
    const budget = dollarsIn(budgetInput);
    if (budget !== null && !(budget >= 1)) return toast.error('The spend stop is a number of dollars, at least 1. Leave it empty for none.');
    run('team', 'POST', { action: 'team', windowTokens: l[0], monthlyTokens: l[1], budgetUsd: budget }, '', 'Company limits saved.');
  };

  const savePayg = (enabled: boolean) => {
    const price = dollarsIn(paygInput) ?? 0;
    if (!Number.isFinite(price) || price < 0) return toast.error('Enter the price in dollars per million tokens, like 2.');
    if (enabled && price <= 0) return toast.error('Set a price above $0 before turning pay-per-use on.');
    run('payg', 'POST', { action: 'payg', enabled, pricePerMillion: price, pricePro: null }, '',
      enabled === status?.payg_enabled ? 'Price saved.' : enabled ? 'Pay-per-use is on.' : 'Pay-per-use is off.');
  };

  const openPerson = (p: Person) => {
    if (editing === p.email) return setEditing(null);
    setEditing(p.email);
    setEditWindow(toInput(p.window_tokens));
    setEditMonth(toInput(p.monthly_tokens));
    setEditCustom(p.custom);
    setEditCap(toDollarsInput(p.payg_cap_usd));
    setPayAmount('');
    setPayNote('');
    setDetail(null);
  };

  const savePerson = async (p: Person) => {
    if (!editCustom) {
      // Back to the limits for each person
      await run('person', 'POST', { action: 'person', email: p.email, custom: false, windowTokens: null, monthlyTokens: null }, '', `${p.email} now uses the limits for each person.`);
      return;
    }
    const l = readLimits(editWindow, editMonth);
    if (!l) return;
    await run('person', 'POST', { action: 'person', email: p.email, custom: true, windowTokens: l[0], monthlyTokens: l[1] }, '', `Own limits saved for ${p.email}.`);
  };

  const togglePayg = (p: Person) =>
    run('person-payg', 'POST', { action: 'person_payg', email: p.email, allowed: !p.payg_allowed, capUsd: p.payg_cap_usd ?? null }, '',
      p.payg_allowed ? `${p.email} can no longer use pay-per-use.` : `${p.email} may now use pay-per-use.`);

  const saveCap = (p: Person) => {
    const cap = dollarsIn(editCap);
    if (cap !== null && !(cap >= 1)) return toast.error('The credit limit is a number of dollars, at least 1. Leave it empty for none.');
    run('person-cap', 'POST', { action: 'person_payg', email: p.email, allowed: true, capUsd: cap }, '', `Credit limit saved for ${p.email}.`);
  };

  const recordPayment = async (p: Person) => {
    const amt = Number(payAmount.replace(/[$\s,]/g, ''));
    if (!Number.isFinite(amt) || amt <= 0) return toast.error('Enter the amount received, in dollars.');
    const ok = await run('payment', 'POST', { action: 'payment', email: p.email, amount: amt, note: payNote.trim() }, '', `Payment of ${money(amt)} recorded.`);
    if (ok) {
      setPayAmount('');
      setPayNote('');
      openDetail(p.id, true);
    }
  };

  const openDetail = async (id: string, force = false) => {
    if (!force && detail?.id === id) return setDetail(null);
    const r = await call('GET', undefined, `?person=${encodeURIComponent(id)}`);
    if (r.error || !r.data) return toast.error(r.error || 'Could not read usage.');
    setDetail({ id, data: r.data as Detail });
  };

  const downloadCsv = () => {
    if (!status) return;
    const header = [
      'Email', 'Name', 'Role', 'Access', 'Tokens in the current window', 'Tokens this month (included)', 'Pay-per-use tokens this month',
      'Billed this month ($)', 'Cost to company this month ($)', 'Owes ($)', 'Builds this month', '5-hour limit', 'Monthly limit',
      'Own limits', 'Pay-per-use allowed', 'Credit limit ($)', 'Last used',
    ];
    const rows = status.people.map((p) => [
      p.email, p.full_name ?? '', p.role, p.access ? ACCESS[p.access] : '', n(p.tokens_window), n(p.tokens_month), n(p.payg_tokens_month),
      n(p.payg_month).toFixed(2), n(p.cost_month).toFixed(4), n(p.owed).toFixed(2), n(p.builds_month), p.window_tokens ?? 'none', p.monthly_tokens ?? 'none',
      p.custom ? 'yes' : 'no', p.payg_allowed ? 'yes' : 'no', p.payg_cap_usd ?? 'none', p.last_used_at ?? '',
    ]);
    const name = `ai-studio-usage-${new Date().toISOString().slice(0, 10)}`;
    saveCsv(name, header, rows);
    // A page can't tell whether the browser kept the file (some block downloads without a word), so there is another way
    toast.success(`${name}.csv should be in your Downloads folder.`, {
      description: "Can't find it? Copy the list and paste it into Excel or Google Sheets.",
      duration: 12_000,
      action: {
        label: 'Copy list',
        onClick: () => {
          // Tabs and new lines are what a spreadsheet splits a paste on; a leading ' keeps text from running as a formula
          const cell = (v: unknown) => String(v).replace(/[\t\r\n]+/g, ' ').replace(/^(?=[=+\-@])/, "'");
          const text = [header, ...rows].map((r) => r.map(cell).join('\t')).join('\n');
          Promise.resolve(navigator.clipboard?.writeText(text) ?? Promise.reject()).then(
            () => toast.success('List copied.'),
            () => toast.error("Your browser didn't allow copying."),
          );
        },
      },
    });
  };

  if (!status) {
    return (
      <div className="py-30 text-[13px] text-[var(--lm-ink-3)]">
        {loadError || (
          <span className="inline-flex items-center gap-8">
            <Loader2 className="w-14 h-14 animate-spin" /> Loading company AI…
          </span>
        )}
      </div>
    );
  }

  const tiers = status.tiers.filter(Boolean);
  const people = status.people;
  const canUse = status.enabled ? people.filter((p) => !p.access || p.access === 'ok').length : 0;
  /** Pay-per-use is hidden while it is off and nobody has it or owes anything: "Not allowed" there read as "can't use the AI" */
  const showPayg = status.payg_enabled || people.some((p) => p.payg_allowed || n(p.owed) > 0);
  const anyKey = status.primary_connected || status.backup_connected;
  const keyUnreadable = (status.primary_connected && status.primary_readable === false) || (status.backup_connected && status.backup_readable === false);

  // ---------- What a million tokens costs ----------
  const inMonth = n(status.input_month);
  const outMonth = n(status.output_month);
  /** Share of tokens that are read (the rest are written): from this month, else a typical build (80% read) */
  const readShare = inMonth + outMonth >= 10_000 ? inMonth / (inMonth + outMonth) : 0.8;
  const blended = (p: Prices) => readShare * p.input + (1 - readShare) * p.output;
  const byTier = Object.fromEntries((status.by_tier || []).map((t) => [t.tier, t])) as Record<string, TierUse | undefined>;
  /** What one million tokens really cost this month for this model, or null with too little use to tell */
  const actualPerM = (key: string) => {
    const t = byTier[key];
    const tok = t ? n(t.input) + n(t.output) : 0;
    return tok >= 10_000 ? (n(t!.cost) / tok) * 1e6 : null;
  };
  const allTokens = n(status.tokens_month_all ?? status.tokens_month);
  const overallPerM = allTokens >= 10_000 ? (n(status.cost_month) / allTokens) * 1e6 : null;
  const price = n(status.payg_price_per_million);
  /** Cost to compare prices against: the real cost this month, else the peak price at the usual mix */
  const costBasis = (t: Tier) => actualPerM(t.key) ?? blended(t.peak);
  const calcN = amount(calcTokens) ?? 0;
  const paygPriceTyped = dollarsIn(paygInput) ?? 0;
  const teamBlockText =
    status.team_block === 'budget'
      ? 'Stopped for everyone: the monthly spend stop is reached.'
      : status.team_block === 'team_window'
        ? 'The company daily pool is used up: only people on pay-per-use can build right now.'
        : status.team_block === 'team_month'
          ? "The company's monthly pool is used up: only people on pay-per-use can build until the 1st."
          : null;

  return (
    <div className="space-y-44">
      <header>
        <h2 className="text-[22px] font-semibold text-[var(--lm-ink)]">{COMPANY_AI_NAME}</h2>
        <p className="mt-8 text-[13px] leading-[20px] text-[var(--lm-ink-2)] max-w-[680px]">
          Your company&apos;s AI, for everyone in {brand.shortName}. Everyone whose account is approved can use it right
          away: nobody has to be added, and it needs no account or key of their own. Each
          person has a limit for each day and one for each month, and you can also limit everyone together and stop
          spending at a set amount each month. With plans on, customers follow their plan&apos;s limits instead (Plans &amp;
          payments); the limits here are for everyone else. People who reach a limit can go on only on pay-per-use, if you allow it.
        </p>
        <LearnButton guide="admin-company-ai" className="mt-12" />
        <div className="mt-16 grid gap-10 grid-cols-2 sm:grid-cols-4 text-[13px]">
          {[
            ['Status', status.enabled ? 'On for everyone' : 'Off'],
            ['Spent this month', money(status.cost_month)],
            ['Cost per 1M tokens', overallPerM != null ? perM(overallPerM) : 'Not enough use yet'],
            ['Owed to you', money(status.owed_total)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-[10px] border border-[var(--lm-line)] px-12 py-10">
              <div className="text-[11px] text-[var(--lm-ink-3)]">{label}</div>
              <div className="mt-2 text-[15px] font-semibold text-[var(--lm-ink)]">{value}</div>
            </div>
          ))}
        </div>
      </header>

      {status.encryption !== 'ready' && (
        <p className="text-[13px] text-[var(--lm-warn-ink,#b45309)]">
          {status.encryption === 'too_short'
            ? `${status.encryptionEnv} on this server is too short. Use at least 32 characters.`
            : `Add ${status.encryptionEnv} to this server's settings before saving a key.`}
        </p>
      )}
      {keyUnreadable && (
        <p className="text-[13px] text-[var(--lm-warn-ink,#b45309)]">A saved key can&apos;t be read by this server. Save the key again below.</p>
      )}
      {teamBlockText && (
        <p role="status" className="rounded-[10px] border border-[var(--lm-warn-line,#f59e0b)] bg-[var(--lm-warn-bg,#fffbeb)] px-14 py-10 text-[13px] text-[var(--lm-warn-ink,#b45309)]">
          {teamBlockText} Change it under &quot;Limits for the whole company&quot;.
        </p>
      )}

      {/* Keys */}
      <section className={card}>
        <div className="flex items-center justify-between">
          <h3 className={h3}>Company keys</h3>
          <div className="flex items-center gap-10">
            <span className={`text-[12px] ${status.enabled ? 'text-[var(--lm-ok-ink,#15803d)]' : 'text-[var(--lm-ink-3)]'}`}>{status.enabled ? 'On for everyone' : 'Off for everyone'}</span>
            {status.enabled ? (
              <button type="button" className={button} disabled={busy !== null} onClick={toggleEnabled}>
                {busy === 'settings' ? 'Saving…' : 'Turn off for everyone'}
              </button>
            ) : (
              <button
                type="button"
                className={primaryButton}
                disabled={busy !== null || !anyKey || status.encryption !== 'ready'}
                title={anyKey ? undefined : 'Save a key first'}
                onClick={toggleEnabled}
              >
                {busy === 'settings' ? 'Saving…' : 'Turn on for everyone'}
              </button>
            )}
          </div>
        </div>

        {(['primary', 'backup'] as const).map((which) => {
          const connected = which === 'primary' ? status.primary_connected : status.backup_connected;
          const hint = which === 'primary' ? status.primary_hint : status.backup_hint;
          const value = which === 'primary' ? primaryKey : backupKey;
          const set = which === 'primary' ? setPrimaryKey : setBackupKey;
          return (
            <div key={which} className="space-y-8">
              <div className="text-[13px] font-medium text-[var(--lm-ink)]">
                {which === 'primary' ? 'Main key' : 'Backup key (used when the main key can’t answer)'}
              </div>
              <div className="text-[12px] text-[var(--lm-ink-3)]">
                {connected ? `Saved, ends in …${hint ?? ''}. To replace it, paste the new key in the box and click Replace.` : 'Not saved'}
                {which === 'backup' && !connected ? '. Optional: paste a key and click Save.' : ''}
              </div>
              <div className="flex flex-wrap gap-8 items-center">
                <input
                  id={`${which}-key`}
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={value}
                  onChange={(e) => set(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && value.trim() && saveKey(which)}
                  placeholder={connected ? 'Paste a new key to replace it' : 'Paste the key'}
                  aria-label={which === 'primary' ? 'Main key' : 'Backup key'}
                  className={`${field} min-w-[260px] flex-1`}
                />
                <button type="button" className={primaryButton} disabled={busy !== null || status.encryption !== 'ready'} onClick={() => saveKey(which)}>
                  {busy === `save-${which}` ? 'Checking…' : connected ? 'Replace' : 'Save'}
                </button>
                {connected && (
                  <>
                    <button type="button" className={button} disabled={busy !== null} onClick={() => testKey(which)}>
                      {busy === `test-${which}` ? <Loader2 className="inline w-12 h-12 mr-6 animate-spin" /> : <RefreshCw className="inline w-12 h-12 mr-6" />}
                      Test
                    </button>
                    <button type="button" className={button} disabled={busy !== null} onClick={() => removeKey(which)} aria-label="Remove key" title="Remove key">
                      <Trash2 className="w-14 h-14" />
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
        {!anyKey && <p className={note}>Save the main key first. Company AI stays off until a key is saved.</p>}
      </section>

      {/* Limits for each person, and on/off */}
      <section className={card}>
        <h3 className={h3}>Limits for each person</h3>
        <p className={note}>
          Every person gets these, unless you give them their own under People. Tokens are the pieces of text the AI reads
          and writes; 1 million is roughly a long book, and a typical request uses 15K–40K. What the AI had read
          just before counts for a tenth. The 5-hour limit starts with a person’s first build and starts again when the hours are over. People on a plan have the limits of that plan instead. The monthly limit resets on the 1st (UTC). Super Admins have
          no limit. A build that starts within the limit is allowed to finish.
        </p>
        <div className="grid gap-18 md:grid-cols-2">
          <div className="space-y-8">
            <label className="text-[13px] font-medium text-[var(--lm-ink)]" htmlFor="window-limit">Every 5 hours, per person</label>
            <input id="window-limit" value={windowInput} onChange={(e) => setWindowInput(e.target.value)} placeholder="No limit" className={`${field} w-full`} />
            <LimitHint value={windowInput} saved={status.window_tokens} />
            <Presets presets={DAY_PRESETS} value={windowInput} onPick={setWindowInput} />
            <WindowAdvice windowValue={windowInput} monthValue={monthInput} onUse={setWindowInput} />
          </div>
          <div className="space-y-8">
            <label className="text-[13px] font-medium text-[var(--lm-ink)]" htmlFor="month-limit">Each month, per person</label>
            <input id="month-limit" value={monthInput} onChange={(e) => setMonthInput(e.target.value)} placeholder="No limit" className={`${field} w-full`} />
            <LimitHint value={monthInput} saved={status.monthly_tokens} />
            <Presets presets={MONTH_PRESETS} value={monthInput} onPick={setMonthInput} />
          </div>
        </div>
        <div className="flex flex-wrap gap-8 items-center">
          <button type="button" className={primaryButton} disabled={busy !== null} onClick={() => saveSettings(status.enabled)}>
            {busy === 'settings' ? 'Saving…' : 'Save limits'}
          </button>
          {status.enabled ? (
            <button type="button" className={button} disabled={busy !== null} onClick={() => saveSettings(false)}>
              Turn off for everyone
            </button>
          ) : (
            <button type="button" className={primaryButton} disabled={busy !== null || !anyKey || status.encryption !== 'ready'} onClick={() => saveSettings(true)}>
              Turn on for everyone
            </button>
          )}
        </div>
      </section>

      {/* Limits for everyone together */}
      <section className={card}>
        <h3 className={h3}>Limits for the whole company</h3>
        <p className={note}>
          Caps for all people added together, on top of each person&apos;s own limit. When a shared pool is used up, only
          people on pay-per-use can go on. The spend stop counts everything company AI cost this month, pay-per-use
          included: when it is reached, company AI stops for everyone except Super Admins until the 1st (UTC). Empty means no cap.
        </p>
        <div className="grid gap-18 md:grid-cols-3">
          <div className="space-y-8">
            <label className="text-[13px] font-medium text-[var(--lm-ink)]" htmlFor="team-window">Each day, everyone together</label>
            <input id="team-window" value={teamWindowInput} onChange={(e) => setTeamWindowInput(e.target.value)} placeholder="No limit" className={`${field} w-full`} />
            <LimitHint value={teamWindowInput} saved={status.team_window_tokens ?? null} />
            <Presets presets={TEAM_WINDOW_PRESETS} value={teamWindowInput} onPick={setTeamWindowInput} />
            <WindowAdvice every="daily" windowValue={teamWindowInput} monthValue={teamMonthInput} onUse={setTeamWindowInput} />
            <Meter used={n(status.tokens_window)} limit={status.team_window_tokens} />
            <div className="text-[11px] text-[var(--lm-ink-3)]">
              Used now: {formatTokens(n(status.tokens_window))}
              {status.team_window_tokens != null ? ` of ${formatTokens(n(status.team_window_tokens))}` : ''}
            </div>
          </div>
          <div className="space-y-8">
            <label className="text-[13px] font-medium text-[var(--lm-ink)]" htmlFor="team-month">Each month, everyone together</label>
            <input id="team-month" value={teamMonthInput} onChange={(e) => setTeamMonthInput(e.target.value)} placeholder="No limit" className={`${field} w-full`} />
            <LimitHint value={teamMonthInput} saved={status.team_monthly_tokens ?? null} />
            <Presets presets={TEAM_MONTH_PRESETS} value={teamMonthInput} onPick={setTeamMonthInput} />
            <Meter used={n(status.tokens_month)} limit={status.team_monthly_tokens} />
            <div className="text-[11px] text-[var(--lm-ink-3)]">
              Used this month: {formatTokens(n(status.tokens_month))}
              {status.team_monthly_tokens != null ? ` of ${formatTokens(n(status.team_monthly_tokens))}` : ''}
            </div>
          </div>
          <div className="space-y-8">
            <label className="text-[13px] font-medium text-[var(--lm-ink)]" htmlFor="budget">Monthly spend stop</label>
            <div className="flex items-center gap-6">
              <span className="text-[13px] text-[var(--lm-ink-2)]">$</span>
              <input id="budget" inputMode="decimal" value={budgetInput} onChange={(e) => setBudgetInput(e.target.value)} placeholder="No stop" className={`${field} w-full`} />
            </div>
            <div className="text-[11px] text-[var(--lm-ink-3)]">
              {budgetInput.trim() ? `Stops at ${money(dollarsIn(budgetInput))} of API cost a month` : 'No spend stop'}
              {toDollarsInput(status.monthly_budget_usd) !== budgetInput.trim() && <span className="ml-6 text-[var(--lm-warn-ink,#b45309)]">· not saved yet</span>}
            </div>
            <Meter used={n(status.cost_month)} limit={status.monthly_budget_usd} />
            <div className="text-[11px] text-[var(--lm-ink-3)]">
              Spent this month: {money(status.cost_month)}
              {status.monthly_budget_usd != null ? ` of ${money(status.monthly_budget_usd)}` : ''}
            </div>
          </div>
        </div>
        <button type="button" className={primaryButton} disabled={busy !== null} onClick={saveTeam}>
          {busy === 'team' ? 'Saving…' : 'Save company limits'}
        </button>
      </section>

      {/* Pay per use */}
      <section className={card}>
        <div className="flex items-center justify-between">
          <h3 className={h3}>Pay-per-use</h3>
          <span className={`text-[12px] ${status.payg_enabled ? 'text-[var(--lm-ok-ink,#15803d)]' : 'text-[var(--lm-ink-3)]'}`}>{status.payg_enabled ? 'On' : 'Off'}</span>
        </div>
        <p className={note}>
          Off means nobody pays and everyone stops at their limit. When it is on, a Pay-per-use column under People lets you
          choose who may keep building after they reach a limit. Their extra tokens are billed at this
          price and added to what they owe. With a credit limit they stop when they owe that much, until you record their
          payment. Taking the money is done outside {brand.shortName}.
        </p>
        <div className="grid gap-12 md:grid-cols-2">
          {tiers.map((t) => {
            const charge = paygPriceTyped;
            const cost = costBasis(t);
            const keep = charge - cost;
            return (
              <div key={t.key} className="space-y-6">
                <label className="text-[13px] font-medium text-[var(--lm-ink)]" htmlFor={`payg-${t.key}`}>{t.name}</label>
                <div className="flex items-center gap-6">
                  <span className="text-[13px] text-[var(--lm-ink-2)]">$</span>
                  <input
                    id={`payg-${t.key}`}
                    inputMode="decimal"
                    value={paygInput}
                    onChange={(e) => setPaygInput(e.target.value)}
                    placeholder="0"
                    className={`${field} w-[120px]`}
                  />
                  <span className="text-[12px] text-[var(--lm-ink-2)]">per million extra tokens</span>
                </div>
                <div className="text-[11px] leading-[16px] text-[var(--lm-ink-3)]">
                  Costs you about {perM(cost)} per million.{' '}
                  {charge > 0 ? (
                    keep >= 0 ? (
                      <span>You keep {perM(keep)} per million ({Math.round((keep / charge) * 100)}%).</span>
                    ) : (
                      <span className="text-[var(--lm-danger-ink,#b91c1c)]">You lose {perM(-keep)} per million at this price.</span>
                    )
                  ) : null}{' '}
                  To keep 60%, charge at least {perM(cost / 0.4)}.
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-8 items-center">
          <button type="button" className={primaryButton} disabled={busy !== null} onClick={() => savePayg(status.payg_enabled)}>
            {busy === 'payg' ? 'Saving…' : 'Save price'}
          </button>
          {status.payg_enabled ? (
            <button type="button" className={button} disabled={busy !== null} onClick={() => savePayg(false)}>
              Turn off
            </button>
          ) : (
            <button
              type="button"
              className={primaryButton}
              disabled={busy !== null || !(paygPriceTyped > 0)}
              title={paygPriceTyped > 0 ? undefined : 'Set a price above $0 first'}
              onClick={() => savePayg(true)}
            >
              Turn on
            </button>
          )}
          {!status.payg_enabled && !(paygPriceTyped > 0) && <span className={note}>Set a price above $0 to turn it on.</span>}
        </div>

        <div className="grid gap-8 sm:grid-cols-3 text-[12px] text-[var(--lm-ink-2)] pt-8">
          <div>Billed this month: {money(status.payg_month)} for {formatTokens(n(status.payg_tokens_month))} tokens</div>
          <div>Those tokens cost you: {money(status.cost_payg_month)}</div>
          <div>Received this month: {money(status.paid_month)} · owed now: {money(status.owed_total)}</div>
        </div>
      </section>

      {/* What a million tokens costs */}
      <section className={card}>
        <div className="flex items-center gap-8">
          <Calculator className="w-16 h-16 text-[var(--lm-ink-3)]" />
          <h3 className={h3}>What 1 million tokens costs you</h3>
        </div>
        <p className={note}>
          What the company pays the AI provider. Reading tokens is cheaper than writing them; this month{' '}
          {inMonth + outMonth >= 10_000 ? `${Math.round(readShare * 100)}% of tokens were read` : 'there is too little use to tell, so a usual 80% read is assumed'}.
          Prices are higher at peak times (01:00–04:00 and 06:00–10:00 UTC, Monday to Friday) and half at other times;
          it is {status.peak_now ? 'peak time' : 'off-peak'} now. Every request is recorded at the price in effect when it ran.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] text-left">
            <thead className="text-[11px] uppercase tracking-[0.04em] text-[var(--lm-ink-3)]">
              <tr>
                <th className="py-8 pr-12 font-medium">Per 1M tokens</th>
                <th className="py-8 pr-12 font-medium">Paid this month</th>
                <th className="py-8 pr-12 font-medium">Peak price</th>
                <th className="py-8 pr-12 font-medium">Off-peak price</th>
                <th className="py-8 pr-12 font-medium">You charge</th>
                <th className="py-8 font-medium">You keep</th>
              </tr>
            </thead>
            <tbody>
              {tiers.map((t) => {
                const actual = actualPerM(t.key);
                const charge = price;
                const keep = charge - costBasis(t);
                const use = byTier[t.key];
                return (
                  <tr key={t.key} className="border-t border-[var(--lm-line)]">
                    <td className="py-10 pr-12 font-medium text-[var(--lm-ink)]">{t.name}</td>
                    <td className="py-10 pr-12">
                      {actual != null ? perM(actual) : '—'}
                      <div className="text-[11px] text-[var(--lm-ink-3)]">{use ? `${formatTokens(n(use.input) + n(use.output))} tokens, ${money(use.cost)}` : 'not used yet'}</div>
                    </td>
                    <td className="py-10 pr-12">
                      {perM(blended(t.peak))}
                      <div className="text-[11px] text-[var(--lm-ink-3)]">{perM(t.peak.input)} read · {perM(t.peak.output)} written</div>
                    </td>
                    <td className="py-10 pr-12">
                      {perM(blended(t.offPeak))}
                      <div className="text-[11px] text-[var(--lm-ink-3)]">{perM(t.offPeak.input)} read · {perM(t.offPeak.output)} written</div>
                    </td>
                    <td className="py-10 pr-12">{charge > 0 ? perM(charge) : '—'}</td>
                    <td className={`py-10 ${charge > 0 && keep < 0 ? 'text-[var(--lm-danger-ink,#b91c1c)]' : ''}`}>
                      {charge > 0 ? `${keep >= 0 ? '' : '−'}${perM(Math.abs(keep))} (${Math.round((keep / charge) * 100)}%)` : '—'}
                    </td>
                  </tr>
                );
              })}
              <tr className="border-t border-[var(--lm-line)]">
                <td className="py-10 pr-12 font-medium text-[var(--lm-ink)]">In total</td>
                <td className="py-10 pr-12" colSpan={5}>
                  {overallPerM != null ? `${perM(overallPerM)} per million: ${money(status.cost_month)} for ${formatTokens(allTokens)} tokens this month` : 'Not enough use yet'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        {byTier.pro && (
          <p className={note}>
            The total also counts {formatTokens(n(byTier.pro.input) + n(byTier.pro.output))} tokens ({money(byTier.pro.cost)}) built with AI STUDIO PRO this month, before it was removed.
          </p>
        )}
        {byTier.unknown && (
          <p className={note}>
            {formatTokens(n(byTier.unknown.input) + n(byTier.unknown.output))} tokens ({money(byTier.unknown.cost)}) this month were recorded before
            {' '}{brand.shortName} kept track of which model answered; they count in the total only.
          </p>
        )}
        {tiers.some((t) => t.backup) && (
          <p className={note}>
            When the backup key answers, it costs {tiers.filter((t) => t.backup).map((t) => `${t.name} ${perM(t.backup!.input)} read · ${perM(t.backup!.output)} written`).join('; ')} per
            million. Backup answers today: {status.backup_requests_today}.
          </p>
        )}
        <div className="flex flex-wrap gap-12 items-end text-[13px] pt-8 border-t border-[var(--lm-line)]">
          <label className="space-y-6">
            <div className="text-[12px] text-[var(--lm-ink-3)]">If a customer uses</div>
            <input value={calcTokens} onChange={(e) => setCalcTokens(e.target.value)} className={`${field} w-[140px]`} aria-label="Tokens a customer uses" />
          </label>
          <div className="text-[12px] text-[var(--lm-ink-3)] pb-8">{calcN > 0 ? `${calcN.toLocaleString()} tokens` : 'Type a number like 1M or 250K'}</div>
        </div>
        {calcN > 0 && (
          <div className="grid gap-12 md:grid-cols-2 text-[13px] text-[var(--lm-ink-2)]">
            {tiers.map((t) => {
              const actual = actualPerM(t.key);
              const charge = price;
              return (
                <div key={t.key} className="rounded-[10px] border border-[var(--lm-line)] p-14 space-y-4">
                  <div className="font-medium text-[var(--lm-ink)]">{t.name}</div>
                  <div>
                    You pay about <span className="font-semibold text-[var(--lm-ink)]">{est((blended(t.peak) * calcN) / 1e6)}</span> at peak times,{' '}
                    {est((blended(t.offPeak) * calcN) / 1e6)} off-peak
                  </div>
                  {actual != null && <div>At this month&apos;s real cost: {est((actual * calcN) / 1e6)}</div>}
                  {charge > 0 && (
                    <div>
                      On pay-per-use you bill {est((charge * calcN) / 1e6)}, and keep about {est(((charge - costBasis(t)) * calcN) / 1e6)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Usage now */}
      <section className="rounded-[12px] border border-[var(--lm-line)] p-18">
        <h3 className={`${h3} mb-10`}>Usage</h3>
        <div className="grid gap-12 sm:grid-cols-2 text-[13px] text-[var(--lm-ink-2)]">
          <div>Today, everyone: {formatTokens(n(status.tokens_window))} tokens ({money(status.cost_window)})</div>
          <div>Today: {money(status.cost_today)} to the company</div>
          <div>This month: {formatTokens(allTokens)} tokens ({money(status.cost_month)}) for {status.people_month} people, {n(status.builds_month)} builds</div>
          <div>Pay-per-use billed this month: {money(status.payg_month)}</div>
        </div>
      </section>

      {/* People */}
      <section className="rounded-[12px] border border-[var(--lm-line)] p-18">
        <div className="flex items-center justify-between mb-10 gap-8 flex-wrap">
          <div>
            <h3 className={h3}>People</h3>
            <p className={`${note} mt-2`}>
              {people.length} {people.length === 1 ? 'person' : 'people'}, {canUse} can use {COMPANY_AI_NAME} now. Approved accounts are here by themselves.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-8">
            {updatedAt && <span className="text-[11px] text-[var(--lm-ink-3)]">Updated {updatedAt.toLocaleTimeString()}</span>}
            <button type="button" className={button} onClick={downloadCsv} disabled={people.length === 0}>
              <Download className="inline w-12 h-12 mr-6" />
              Download CSV
            </button>
            <button type="button" className={button} onClick={refresh} disabled={busy !== null}>
              <RefreshCw className={`inline w-12 h-12 mr-6 ${busy === 'refresh' ? 'animate-spin' : ''}`} />
              {busy === 'refresh' ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </div>
        {people.length === 0 ? (
          <p className="text-[13px] text-[var(--lm-ink-3)]">{status.people_error ? `Couldn’t read the list of people: ${status.people_error}` : 'No approved accounts yet.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] text-left">
              <thead className="text-[11px] uppercase tracking-[0.04em] text-[var(--lm-ink-3)]">
                <tr>
                  <th className="py-8 pr-12 font-medium">Person</th>
                  <th className="py-8 pr-12 font-medium">{COMPANY_AI_NAME}</th>
                  <th className="py-8 pr-12 font-medium">Now (5 hours)</th>
                  <th className="py-8 pr-12 font-medium">This month</th>
                  <th className="py-8 pr-12 font-medium">Cost to you</th>
                  {showPayg && <th className="py-8 pr-12 font-medium">Pay-per-use</th>}
                  {showPayg && <th className="py-8 pr-12 font-medium">Owes</th>}
                  <th className="py-8 font-medium" />
                </tr>
              </thead>
              <tbody>
                {people.map((p) => (
                  <Fragment key={p.id}>
                    <tr className="border-t border-[var(--lm-line)]">
                      <td className="py-10 pr-12">
                        <div className="text-[var(--lm-ink)]">{p.email}</div>
                        <div className="text-[11px] text-[var(--lm-ink-3)]">{p.role === 'super_admin' ? 'Super Admin, no limit' : p.custom ? 'Own limits' : 'Everyone’s limits'} · {p.last_used_at ? `used ${ago(p.last_used_at)}` : 'not used yet'}</div>
                      </td>
                      <td className="py-10 pr-12">
                        {!status.enabled ? (
                          <span className="text-[var(--lm-ink-3)]">Off for everyone</span>
                        ) : !p.access || p.access === 'ok' ? (
                          <span className="inline-flex items-center gap-6 whitespace-nowrap text-[var(--lm-ok-ink,#15803d)]"><Check className="w-12 h-12" /> {ACCESS.ok}</span>
                        ) : (
                          <span className="whitespace-nowrap text-[var(--lm-warn-ink,#b45309)]">{ACCESS[p.access]}</span>
                        )}
                      </td>
                      <td className="py-10 pr-12 min-w-[110px]">
                        {formatTokens(n(p.tokens_window))}
                        {p.window_tokens != null && <span className="text-[var(--lm-ink-3)]"> of {formatTokens(Number(p.window_tokens))}</span>}
                        <Meter used={n(p.tokens_window)} limit={p.window_tokens} />
                      </td>
                      <td className="py-10 pr-12 min-w-[110px]">
                        {formatTokens(n(p.tokens_month))}
                        {p.monthly_tokens != null && <span className="text-[var(--lm-ink-3)]"> of {formatTokens(Number(p.monthly_tokens))}</span>}
                        <Meter used={n(p.tokens_month)} limit={p.monthly_tokens} />
                        {n(p.payg_tokens_month) > 0 && <div className="text-[11px] text-[var(--lm-ink-3)]">+{formatTokens(n(p.payg_tokens_month))} pay-per-use</div>}
                      </td>
                      <td className="py-10 pr-12">{money(p.cost_month)}</td>
                      {showPayg && <td className="py-10 pr-12">
                        <button type="button" className={button} onClick={() => togglePayg(p)} disabled={busy !== null} aria-pressed={p.payg_allowed}>
                          {p.payg_allowed ? (
                            <span className="inline-flex items-center gap-6"><Check className="w-12 h-12" /> Allowed</span>
                          ) : (
                            'Not allowed'
                          )}
                        </button>
                        {p.payg_allowed && p.payg_cap_usd != null && <div className="text-[11px] text-[var(--lm-ink-3)] mt-2">Credit limit {money(p.payg_cap_usd)}</div>}
                      </td>}
                      {showPayg && <td className="py-10 pr-12">{money(p.owed)}</td>}
                      <td className="py-10">
                        <button type="button" className={button} onClick={() => openPerson(p)}>
                          {editing === p.email ? 'Close' : 'Manage'}
                        </button>
                      </td>
                    </tr>
                    {editing === p.email && (
                      <tr>
                        <td colSpan={showPayg ? 8 : 6} className="pb-18">
                          <div className="rounded-[10px] bg-[var(--lm-chip)] p-16 space-y-16">
                            <label className="flex items-center gap-8 text-[13px] text-[var(--lm-ink)]">
                              <input type="checkbox" checked={editCustom} onChange={(e) => setEditCustom(e.target.checked)} />
                              Give this person their own limits (otherwise the limits for each person apply)
                            </label>
                            {p.role === 'super_admin' && (
                              <div className="rounded-[8px] border border-[var(--lm-line)] px-12 py-8 text-[12px] text-[var(--lm-ink-2)]">
                                This person is a Super Admin. Super Admins are never limited, so limits saved here only apply if their role changes.
                              </div>
                            )}
                            {!editCustom && (
                              <div className="text-[12px] text-[var(--lm-ink-3)]">
                                Uses the limits for each person. Pick a number or type one below to give this person their own, in place of their plan’s 5-hour, weekly and monthly limits. To set a weekly limit as well, open their account.
                              </div>
                            )}
                            <div className="grid gap-12 md:grid-cols-2">
                              <div className="space-y-6">
                                <div className="text-[12px] text-[var(--lm-ink-3)]">Every {p.window_hours ?? 5} hours (empty = no limit)</div>
                                <input value={editWindow} onChange={(e) => { setEditWindow(e.target.value); setEditCustom(true); }} className={`${field} w-full`} aria-label="Limit for one usage window" />
                                {editCustom && <LimitHint value={editWindow} saved={p.custom ? p.window_tokens : undefined} />}
                                <Presets presets={DAY_PRESETS} value={editWindow} onPick={(v) => { setEditWindow(v); setEditCustom(true); }} />
                                {editCustom && <WindowAdvice windowValue={editWindow} monthValue={editMonth} onUse={(v) => { setEditWindow(v); setEditCustom(true); }} />}
                              </div>
                              <div className="space-y-6">
                                <div className="text-[12px] text-[var(--lm-ink-3)]">Each month (empty = no limit)</div>
                                <input value={editMonth} onChange={(e) => { setEditMonth(e.target.value); setEditCustom(true); }} className={`${field} w-full`} aria-label="Monthly limit" />
                                {editCustom && <LimitHint value={editMonth} saved={p.custom ? p.monthly_tokens : undefined} />}
                                <Presets presets={MONTH_PRESETS} value={editMonth} onPick={(v) => { setEditMonth(v); setEditCustom(true); }} />
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-8">
                              <button type="button" className={primaryButton} disabled={busy !== null} onClick={() => savePerson(p)}>
                                Save limits
                              </button>
                              <button type="button" className={button} disabled={busy !== null} onClick={() => openDetail(p.id)}>
                                {detail?.id === p.id ? 'Hide usage' : 'Show usage'}
                              </button>
                            </div>

                            {showPayg && p.payg_allowed && (
                              <div className="space-y-8 pt-8 border-t border-[var(--lm-line)]">
                                <div className="text-[13px] font-medium text-[var(--lm-ink)]">Credit limit</div>
                                <div className="text-[12px] text-[var(--lm-ink-3)]">They stop when they owe this much, until you record a payment. Empty: no limit.</div>
                                <div className="flex flex-wrap gap-8 items-center">
                                  <span className="text-[13px] text-[var(--lm-ink-2)]">$</span>
                                  <input value={editCap} onChange={(e) => setEditCap(e.target.value)} inputMode="decimal" placeholder="No limit" aria-label="Credit limit in dollars" className={`${field} w-[140px]`} />
                                  <button type="button" className={primaryButton} disabled={busy !== null} onClick={() => saveCap(p)}>
                                    Save credit limit
                                  </button>
                                </div>
                              </div>
                            )}

                            {showPayg && <div className="space-y-8 pt-8 border-t border-[var(--lm-line)]">
                              <div className="text-[13px] font-medium text-[var(--lm-ink)]">Record a payment</div>
                              <div className="text-[12px] text-[var(--lm-ink-3)]">Owes {money(p.owed)} for pay-per-use. Enter what you received.</div>
                              <div className="flex flex-wrap gap-8">
                                <input value={payAmount} onChange={(e) => setPayAmount(e.target.value)} placeholder="Amount, $" aria-label="Amount received" className={`${field} w-[140px]`} />
                                <input value={payNote} onChange={(e) => setPayNote(e.target.value)} placeholder="Note (optional)" aria-label="Payment note" className={`${field} min-w-[200px] flex-1`} />
                                <button type="button" className={primaryButton} disabled={busy !== null} onClick={() => recordPayment(p)}>
                                  Record payment
                                </button>
                                {n(p.owed) > 0 && (
                                  <button type="button" className={button} disabled={busy !== null} onClick={() => setPayAmount(n(p.owed).toFixed(2))}>
                                    Fill in {money(p.owed)}
                                  </button>
                                )}
                              </div>
                            </div>}

                            {detail?.id === p.id && (
                              <div className="space-y-12 pt-8 border-t border-[var(--lm-line)] text-[12px] text-[var(--lm-ink-2)]">
                                <div>
                                  <div className="font-medium text-[var(--lm-ink)] mb-4">Last 24 hours, by hour</div>
                                  {detail.data.hours.length === 0 ? (
                                    <div className="text-[var(--lm-ink-3)]">No builds.</div>
                                  ) : (
                                    <ul className="space-y-2">
                                      {detail.data.hours.map((h) => (
                                        <li key={h.hour}>
                                          {hourLabel(h.hour)}: {h.requests} {Number(h.requests) === 1 ? 'request' : 'requests'} · {formatTokens(n(h.tokens ?? n(h.input_tokens) + n(h.output_tokens)))} tokens (read {formatTokens(n(h.input_tokens))}, of which {formatTokens(n(h.cached_tokens))} cached, wrote {formatTokens(n(h.output_tokens))}) · {est(n(h.cost_usd))}
                                          {n(h.payg_usd) > 0 ? ` · billed ${money(n(h.payg_usd))}` : ''}
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                                <div>
                                  <div className="font-medium text-[var(--lm-ink)] mb-4">Last 31 days, by day</div>
                                  {detail.data.days.length === 0 ? (
                                    <div className="text-[var(--lm-ink-3)]">No builds.</div>
                                  ) : (
                                    <ul className="space-y-2">
                                      {detail.data.days.map((d) => (
                                        <li key={d.day}>
                                          {dayLabel(d.day)}: {d.builds} {Number(d.builds) === 1 ? 'build' : 'builds'} · {formatTokens(n(d.tokens))} tokens
                                          {n(d.payg_tokens) > 0 ? ` (${formatTokens(n(d.payg_tokens))} pay-per-use, ${money(n(d.payg_usd))})` : ''} · {est(n(d.cost_usd))} to the company
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                                <div>
                                  <div className="font-medium text-[var(--lm-ink)] mb-4">Payments</div>
                                  {detail.data.payments.length === 0 ? (
                                    <div className="text-[var(--lm-ink-3)]">None recorded.</div>
                                  ) : (
                                    <ul className="space-y-2">
                                      {detail.data.payments.map((x) => (
                                        <li key={x.at}>
                                          {new Date(x.at).toLocaleDateString()}: {money(x.amount_usd)}
                                          {x.note ? ` · ${x.note}` : ''}
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
