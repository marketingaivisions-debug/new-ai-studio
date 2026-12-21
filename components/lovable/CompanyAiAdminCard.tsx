'use client';

import { Fragment, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Calculator, Check, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { COMPANY_AI_TITLE, formatTokens } from '@/lib/ai/company-ai';

/** One model as the admin sees it: AI STUDIO CORE or AI STUDIO PRO, with the prices (dollars per million tokens) */
type Tier = {
  key: 'core' | 'pro';
  name: string;
  context: string;
  maxOutput: string;
  note: string;
  peak: { input: number; output: number };
  offPeak: { input: number; output: number };
  backup: { input: number; output: number } | null;
};

type Person = {
  id: string;
  email: string;
  full_name: string | null;
  role: string;
  tokens_window: number;
  tokens_month: number;
  payg_tokens_month: number;
  payg_month: number;
  owed: number;
  builds_month: number;
  last_used_at: string | null;
  window_tokens: number | null;
  monthly_tokens: number | null;
  custom: boolean;
  payg_allowed: boolean;
};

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
  payg_enabled: boolean;
  payg_price_per_million: number;
  tokens_window: number;
  cost_window: number;
  cost_today: number;
  cost_month: number;
  tokens_month: number;
  payg_month: number;
  owed_total: number;
  builds_month: number;
  people_month: number;
  backup_requests_today: number;
  encryption: 'ready' | 'missing' | 'too_short';
  encryptionEnv: string;
  people: Person[];
  tiers: Tier[];
};

type Detail = {
  hours: { hour: string; requests: number; input_tokens: number; output_tokens: number; cost_usd: number; payg_usd: number; backup: number }[];
  days: { day: string; builds: number; tokens: number; payg_tokens: number; input_tokens: number; output_tokens: number; cost_usd: number; payg_usd: number }[];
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
    return { status: null, data: null, error: "Couldn't reach AI Studio. Check your connection and try again." };
  }
}

/** "$0", "<$0.01", "$1.23" */
const money = (n: number | null | undefined) => {
  const v = Number(n) || 0;
  return v === 0 ? '$0' : v < 0.01 ? '<$0.01' : `$${v.toFixed(2)}`;
};

/** Dollars per million tokens: "$0.30", "$0.006" */
const perM = (n: number) => `$${n >= 0.1 ? n.toFixed(2) : String(Number(n.toFixed(4)))}`;

/** Dollars for an estimate: "$0.0123", "$1.20", "$1,234" */
const est = (n: number) =>
  n === 0 ? '$0' : n < 0.1 ? `$${n.toFixed(4)}` : n < 1000 ? `$${n.toFixed(2)}` : `$${Math.round(n).toLocaleString()}`;

const hourLabel = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: 'numeric' });
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const ago = (iso: string | null) => {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

/** "30k", "2m", "1,000" -> a number of tokens; null when it isn't a number. Empty means no limit (handled by the caller). */
function amount(v: string): number | null {
  const s = v.replace(/[,\s_]/g, '').toLowerCase();
  const m = s.match(/^(\d+(?:\.\d+)?)([kmb])?$/);
  if (!m) return null;
  return Math.round(Number(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : m[2] === 'b' ? 1e9 : 1));
}

/** 1000000 -> "1m", 500000 -> "500k" */
function toInput(n: number | null | undefined): string {
  if (n == null) return '';
  const v = Number(n);
  if (v >= 1e9 && v % 1e9 === 0) return `${v / 1e9}b`;
  if (v >= 1e6 && v % 1e6 === 0) return `${v / 1e6}m`;
  if (v >= 1e3 && v % 1e3 === 0) return `${v / 1e3}k`;
  return String(v);
}

const EIGHT_HOUR_PRESETS: [label: string, value: string][] = [
  ['100K', '100k'],
  ['500K', '500k'],
  ['1M', '1m'],
  ['2M', '2m'],
  ['5M', '5m'],
  ['No limit', ''],
];
const MONTH_PRESETS: [label: string, value: string][] = [
  ['1M', '1m'],
  ['5M', '5m'],
  ['10M', '10m'],
  ['50M', '50m'],
  ['100M', '100m'],
  ['No limit', ''],
];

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
            className={`h-22 px-8 rounded-full text-[11px] font-medium border transition-colors ${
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

/**
 * Admin → Settings: company AI. Two models, AI STUDIO CORE and AI STUDIO PRO, run on the company's main key. A backup
 * key takes over when the main one can't answer. Everyone has a limit for any rolling 8 hours and for each month, and
 * can go past it on pay-per-use when an admin allows it and it is turned on (app/api/admin/company-ai).
 */
export default function CompanyAiAdminCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const [primaryKey, setPrimaryKey] = useState('');
  const [backupKey, setBackupKey] = useState('');

  const [windowInput, setWindowInput] = useState('');
  const [monthInput, setMonthInput] = useState('');
  const [paygInput, setPaygInput] = useState('');

  const [calc, setCalc] = useState({ read: '30k', written: '8k' });

  const [editing, setEditing] = useState<string | null>(null);
  const [editWindow, setEditWindow] = useState('');
  const [editMonth, setEditMonth] = useState('');
  const [editCustom, setEditCustom] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payNote, setPayNote] = useState('');
  const [detail, setDetail] = useState<{ id: string; data: Detail } | null>(null);

  const apply = (s: Status) => {
    setStatus(s);
    setWindowInput(toInput(s.window_tokens));
    setMonthInput(toInput(s.monthly_tokens));
    setPaygInput(String(Number(s.payg_price_per_million) || 0));
  };

  const load = async () => {
    const r = await call('GET');
    if (r.status) {
      apply(r.status);
      setLoadError('');
    } else setLoadError(r.error || "Couldn't read company AI.");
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
    if (!key) return toast.error('Paste the key first.');
    const ok = await run(`save-${which}`, 'POST', { action: which === 'primary' ? 'save_primary' : 'save_backup', key }, '', 'Key saved and checked.');
    if (ok) (which === 'primary' ? setPrimaryKey : setBackupKey)('');
  };

  const testKey = (which: 'primary' | 'backup') => run(`test-${which}`, 'POST', { action: 'test', which }, '', 'The key works.');

  const removeKey = (which: 'primary' | 'backup') => {
    if (!window.confirm(`Remove the ${which === 'primary' ? 'main' : 'backup'} key? Company AI can't be used without a key.`)) return;
    run(`remove-${which}`, 'DELETE', undefined, `?which=${which}`, 'Key removed.');
  };

  /** Turns company AI on or off, and saves everyone's limits */
  const saveSettings = (enabled: boolean) => {
    const w = windowInput.trim() ? amount(windowInput) : null;
    const m = monthInput.trim() ? amount(monthInput) : null;
    if ((windowInput.trim() && w === null) || (monthInput.trim() && m === null)) {
      return toast.error('Limits are numbers of tokens, like 500k or 2m. Leave a box empty for no limit.');
    }
    run('settings', 'POST', { action: 'settings', enabled, windowTokens: w, monthlyTokens: m }, '', enabled ? 'Company AI is on for everyone.' : 'Company AI is off.');
  };

  const savePayg = (enabled: boolean) => {
    const price = Number(paygInput.replace(/[$\s,]/g, ''));
    if (!Number.isFinite(price) || price < 0) return toast.error('Enter the price in dollars per million tokens, like 2.');
    run('payg', 'POST', { action: 'payg', enabled, pricePerMillion: price }, '', enabled ? 'Pay-per-use is on.' : 'Pay-per-use is off.');
  };

  const openPerson = (p: Person) => {
    if (editing === p.email) return setEditing(null);
    setEditing(p.email);
    setEditWindow(toInput(p.window_tokens));
    setEditMonth(toInput(p.monthly_tokens));
    setEditCustom(p.custom);
    setPayAmount('');
    setPayNote('');
    setDetail(null);
  };

  const savePerson = async (p: Person) => {
    const w = editWindow.trim() ? amount(editWindow) : null;
    const m = editMonth.trim() ? amount(editMonth) : null;
    if ((editWindow.trim() && w === null) || (editMonth.trim() && m === null)) {
      return toast.error('Limits are numbers of tokens, like 500k or 2m. Leave a box empty for no limit.');
    }
    await run('person', 'POST', { action: 'person', email: p.email, custom: editCustom, windowTokens: w, monthlyTokens: m }, '', `Limits saved for ${p.email}.`);
  };

  const togglePayg = (p: Person) =>
    run('person-payg', 'POST', { action: 'person_payg', email: p.email, allowed: !p.payg_allowed }, '',
      p.payg_allowed ? `${p.email} can no longer use pay-per-use.` : `${p.email} may now use pay-per-use.`);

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

  const [core, pro] = status.tiers;
  const anyKey = status.primary_connected || status.backup_connected;
  const keyUnreadable = (status.primary_connected && status.primary_readable === false) || (status.backup_connected && status.backup_readable === false);
  const calcRead = amount(calc.read) ?? 0;
  const calcWritten = amount(calc.written) ?? 0;
  const priceFor = (t: Tier) => (calcRead * t.peak.input + calcWritten * t.peak.output) / 1_000_000;

  return (
    <div className="space-y-44">
      <header>
        <h2 className="text-[22px] font-semibold text-[var(--lm-ink)]">{COMPANY_AI_TITLE}</h2>
        <p className="mt-8 text-[13px] leading-[20px] text-[var(--lm-ink-2)] max-w-[680px]">
          Your company&apos;s AI, for everyone in AI Studio. People choose one of the two models in the model menu. Each
          person has a limit for any 8 hours and one for each month. When a person reaches a limit they can go on only if
          pay-per-use is on and they are allowed it.
        </p>
      </header>

      {status.encryption !== 'ready' && (
        <p className="text-[13px] text-[var(--lm-serious,#b45309)]">
          {status.encryption === 'too_short'
            ? `${status.encryptionEnv} on this server is too short. Use at least 32 characters.`
            : `Add ${status.encryptionEnv} to this server's settings before saving a key.`}
        </p>
      )}
      {keyUnreadable && (
        <p className="text-[13px] text-[var(--lm-serious,#b45309)]">
          A saved key can&apos;t be read by this server. Save the key again below.
        </p>
      )}

      {/* Keys */}
      <section className="rounded-[12px] border border-[var(--lm-line)] p-18 space-y-18">
        <div className="flex items-center justify-between">
          <h3 className="text-[15px] font-semibold text-[var(--lm-ink)]">Company keys</h3>
          <span className="text-[12px] text-[var(--lm-ink-3)]">{status.enabled ? 'On for everyone' : 'Off'}</span>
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
                {connected ? `Saved, ends in …${hint ?? ''}` : 'Not saved'}
                {which === 'backup' && !connected ? '. Optional.' : ''}
              </div>
              <div className="flex flex-wrap gap-8 items-center">
                <input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={value}
                  onChange={(e) => set(e.target.value)}
                  placeholder={connected ? 'Paste a new key to replace it' : 'Paste the key'}
                  aria-label={which === 'primary' ? 'Main key' : 'Backup key'}
                  className={`${field} min-w-[260px] flex-1`}
                />
                <button type="button" className={primaryButton} disabled={!value.trim() || busy !== null || status.encryption !== 'ready'} onClick={() => saveKey(which)}>
                  {busy === `save-${which}` ? 'Checking…' : connected ? 'Replace' : 'Save'}
                </button>
                {connected && (
                  <>
                    <button type="button" className={button} disabled={busy !== null} onClick={() => testKey(which)}>
                      <RefreshCw className="inline w-12 h-12 mr-6" />
                      Test
                    </button>
                    <button type="button" className={button} disabled={busy !== null} onClick={() => removeKey(which)} aria-label="Remove key">
                      <Trash2 className="w-14 h-14" />
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
        {!anyKey && <p className="text-[12px] text-[var(--lm-ink-3)]">Save the main key first. Company AI stays off until a key is saved.</p>}
      </section>

      {/* Limits and on/off */}
      <section className="rounded-[12px] border border-[var(--lm-line)] p-18 space-y-18">
        <h3 className="text-[15px] font-semibold text-[var(--lm-ink)]">Limits for everyone</h3>
        <p className="text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
          Tokens are the pieces of text the AI reads and writes. About 1 million is roughly a long book. A person&apos;s 8-hour
          limit counts only the last 8 hours, so it frees up again as time passes. The monthly limit resets on the 1st (UTC).
          Super Admins have no limit. Changing these changes the limit for everyone who doesn&apos;t have their own.
        </p>
        <div className="grid gap-18 md:grid-cols-2">
          <div className="space-y-8">
            <label className="text-[13px] font-medium text-[var(--lm-ink)]" htmlFor="window-limit">Any 8 hours</label>
            <input id="window-limit" inputMode="text" value={windowInput} onChange={(e) => setWindowInput(e.target.value)} placeholder="No limit" className={`${field} w-full`} />
            <Presets presets={EIGHT_HOUR_PRESETS} value={windowInput} onPick={setWindowInput} />
          </div>
          <div className="space-y-8">
            <label className="text-[13px] font-medium text-[var(--lm-ink)]" htmlFor="month-limit">Each month</label>
            <input id="month-limit" inputMode="text" value={monthInput} onChange={(e) => setMonthInput(e.target.value)} placeholder="No limit" className={`${field} w-full`} />
            <Presets presets={MONTH_PRESETS} value={monthInput} onPick={setMonthInput} />
          </div>
        </div>
        <div className="flex flex-wrap gap-8 items-center">
          <button type="button" className={primaryButton} disabled={busy !== null} onClick={() => saveSettings(status.enabled)}>
            Save limits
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

      {/* Pay per use */}
      <section className="rounded-[12px] border border-[var(--lm-line)] p-18 space-y-18">
        <div className="flex items-center justify-between">
          <h3 className="text-[15px] font-semibold text-[var(--lm-ink)]">Pay-per-use</h3>
          <span className="text-[12px] text-[var(--lm-ink-3)]">{status.payg_enabled ? 'On' : 'Off'}</span>
        </div>
        <p className="text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
          Lets people who are allowed it (set per person below) keep building after they reach a limit. Their extra tokens are
          billed at the price here, and the amount they owe is listed per person. You record payments as you receive them. Taking
          the money is done outside AI Studio.
        </p>
        <div className="flex flex-wrap gap-8 items-center">
          <span className="text-[13px] text-[var(--lm-ink-2)]">$</span>
          <input
            inputMode="decimal"
            value={paygInput}
            onChange={(e) => setPaygInput(e.target.value)}
            aria-label="Price per million extra tokens"
            className={`${field} w-[120px]`}
          />
          <span className="text-[13px] text-[var(--lm-ink-2)]">per million extra tokens</span>
          <button type="button" className={primaryButton} disabled={busy !== null} onClick={() => savePayg(status.payg_enabled)}>
            Save price
          </button>
          {status.payg_enabled ? (
            <button type="button" className={button} disabled={busy !== null} onClick={() => savePayg(false)}>
              Turn off
            </button>
          ) : (
            <button type="button" className={primaryButton} disabled={busy !== null} onClick={() => savePayg(true)}>
              Turn on
            </button>
          )}
        </div>
        <p className="text-[12px] text-[var(--lm-ink-3)]">
          Owed right now across everyone: {money(status.owed_total)}.
        </p>
      </section>

      {/* Usage now */}
      <section className="rounded-[12px] border border-[var(--lm-line)] p-18">
        <h3 className="text-[15px] font-semibold text-[var(--lm-ink)] mb-10">Usage</h3>
        <div className="grid gap-12 sm:grid-cols-2 text-[13px] text-[var(--lm-ink-2)]">
          <div>Last 8 hours, everyone: {formatTokens(status.tokens_window)} tokens ({money(status.cost_window)})</div>
          <div>Today: {money(status.cost_today)} to the company</div>
          <div>This month: {formatTokens(status.tokens_month)} tokens ({money(status.cost_month)}) for {status.people_month} people</div>
          <div>Pay-per-use billed this month: {money(status.payg_month)}</div>
        </div>
      </section>

      {/* People */}
      <section className="rounded-[12px] border border-[var(--lm-line)] p-18">
        <div className="flex items-center justify-between mb-10">
          <h3 className="text-[15px] font-semibold text-[var(--lm-ink)]">People</h3>
          <button type="button" className={button} onClick={load} disabled={busy !== null}>
            <RefreshCw className="inline w-12 h-12 mr-6" />
            Refresh
          </button>
        </div>
        {status.people.length === 0 ? (
          <p className="text-[13px] text-[var(--lm-ink-3)]">Nobody has used company AI this month yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] text-left">
              <thead className="text-[11px] uppercase tracking-[0.04em] text-[var(--lm-ink-3)]">
                <tr>
                  <th className="py-8 pr-12 font-medium">Person</th>
                  <th className="py-8 pr-12 font-medium">Last 8 hours</th>
                  <th className="py-8 pr-12 font-medium">This month</th>
                  <th className="py-8 pr-12 font-medium">Limits</th>
                  <th className="py-8 pr-12 font-medium">Pay-per-use</th>
                  <th className="py-8 pr-12 font-medium">Owes</th>
                  <th className="py-8 font-medium" />
                </tr>
              </thead>
              <tbody>
                {status.people.map((p) => (
                  <Fragment key={p.id}>
                    <tr className="border-t border-[var(--lm-line)]">
                      <td className="py-10 pr-12">
                        <div className="text-[var(--lm-ink)]">{p.email}</div>
                        <div className="text-[11px] text-[var(--lm-ink-3)]">{p.role === 'super_admin' ? 'Super Admin' : p.role} · used {ago(p.last_used_at)}</div>
                      </td>
                      <td className="py-10 pr-12">
                        {formatTokens(p.tokens_window)}
                        {p.window_tokens != null && <span className="text-[var(--lm-ink-3)]"> of {formatTokens(p.window_tokens)}</span>}
                      </td>
                      <td className="py-10 pr-12">
                        {formatTokens(p.tokens_month)}
                        {p.monthly_tokens != null && <span className="text-[var(--lm-ink-3)]"> of {formatTokens(p.monthly_tokens)}</span>}
                      </td>
                      <td className="py-10 pr-12 text-[var(--lm-ink-3)]">{p.role === 'super_admin' ? 'No limit' : p.custom ? 'Own limits' : 'Everyone’s'}</td>
                      <td className="py-10 pr-12">
                        <button type="button" className={button} onClick={() => togglePayg(p)} disabled={busy !== null} aria-pressed={p.payg_allowed}>
                          {p.payg_allowed ? (
                            <span className="inline-flex items-center gap-6"><Check className="w-12 h-12" /> Allowed</span>
                          ) : (
                            'Not allowed'
                          )}
                        </button>
                      </td>
                      <td className="py-10 pr-12">{money(p.owed)}</td>
                      <td className="py-10">
                        <button type="button" className={button} onClick={() => openPerson(p)}>
                          {editing === p.email ? 'Close' : 'Manage'}
                        </button>
                      </td>
                    </tr>
                    {editing === p.email && (
                      <tr>
                        <td colSpan={7} className="pb-18">
                          <div className="rounded-[10px] bg-[var(--lm-chip)] p-16 space-y-16">
                            <label className="flex items-center gap-8 text-[13px] text-[var(--lm-ink)]">
                              <input type="checkbox" checked={editCustom} onChange={(e) => setEditCustom(e.target.checked)} />
                              Give this person their own limits (otherwise everyone’s limits apply)
                            </label>
                            <div className="grid gap-12 md:grid-cols-2">
                              <div className="space-y-6">
                                <div className="text-[12px] text-[var(--lm-ink-3)]">Any 8 hours (empty = no limit)</div>
                                <input value={editWindow} onChange={(e) => setEditWindow(e.target.value)} disabled={!editCustom} className={`${field} w-full`} aria-label="Limit for any 8 hours" />
                                <Presets presets={EIGHT_HOUR_PRESETS} value={editWindow} onPick={setEditWindow} disabled={!editCustom} />
                              </div>
                              <div className="space-y-6">
                                <div className="text-[12px] text-[var(--lm-ink-3)]">Each month (empty = no limit)</div>
                                <input value={editMonth} onChange={(e) => setEditMonth(e.target.value)} disabled={!editCustom} className={`${field} w-full`} aria-label="Monthly limit" />
                                <Presets presets={MONTH_PRESETS} value={editMonth} onPick={setEditMonth} disabled={!editCustom} />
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

                            <div className="space-y-8 pt-8 border-t border-[var(--lm-line)]">
                              <div className="text-[13px] font-medium text-[var(--lm-ink)]">Record a payment</div>
                              <div className="text-[12px] text-[var(--lm-ink-3)]">Owes {money(p.owed)} for pay-per-use. Enter what you received.</div>
                              <div className="flex flex-wrap gap-8">
                                <input value={payAmount} onChange={(e) => setPayAmount(e.target.value)} placeholder="Amount, $" aria-label="Amount received" className={`${field} w-[140px]`} />
                                <input value={payNote} onChange={(e) => setPayNote(e.target.value)} placeholder="Note (optional)" aria-label="Payment note" className={`${field} min-w-[200px] flex-1`} />
                                <button type="button" className={primaryButton} disabled={busy !== null} onClick={() => recordPayment(p)}>
                                  Record payment
                                </button>
                              </div>
                            </div>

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
                                          {hourLabel(h.hour)}: {h.requests} requests · {formatTokens(Number(h.input_tokens) + Number(h.output_tokens))} tokens · {est(Number(h.cost_usd))}
                                          {Number(h.payg_usd) > 0 ? ` · billed ${money(Number(h.payg_usd))}` : ''}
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
                                          {dayLabel(d.day)}: {d.builds} builds · {formatTokens(Number(d.tokens))} tokens
                                          {Number(d.payg_tokens) > 0 ? ` (${formatTokens(Number(d.payg_tokens))} pay-per-use, ${money(Number(d.payg_usd))})` : ''} · {est(Number(d.cost_usd))} to the company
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

      {/* Prices and calculator */}
      <section className="rounded-[12px] border border-[var(--lm-line)] p-18 space-y-18">
        <div className="flex items-center gap-8">
          <Calculator className="w-16 h-16 text-[var(--lm-ink-3)]" />
          <h3 className="text-[15px] font-semibold text-[var(--lm-ink)]">Prices and cost estimate</h3>
        </div>
        <div className="grid gap-12 md:grid-cols-2 text-[13px] text-[var(--lm-ink-2)]">
          {[core, pro].filter(Boolean).map((t) => (
            <div key={t.key} className="rounded-[10px] border border-[var(--lm-line)] p-14 space-y-6">
              <div className="font-medium text-[var(--lm-ink)]">{t.name}</div>
              <div className="text-[12px] text-[var(--lm-ink-3)]">{t.note}</div>
              <div>Reads up to {t.context}, writes up to {t.maxOutput}</div>
              <div>Peak times, per 1M tokens: {perM(t.peak.input)} read, {perM(t.peak.output)} written</div>
              <div>Other times: half that</div>
              {t.backup && <div>Backup, per 1M tokens: {perM(t.backup.input)} read, {perM(t.backup.output)} written</div>}
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-12 items-end text-[13px]">
          <label className="space-y-6">
            <div className="text-[12px] text-[var(--lm-ink-3)]">Tokens read</div>
            <input value={calc.read} onChange={(e) => setCalc({ ...calc, read: e.target.value })} className={`${field} w-[140px]`} aria-label="Tokens read" />
          </label>
          <label className="space-y-6">
            <div className="text-[12px] text-[var(--lm-ink-3)]">Tokens written</div>
            <input value={calc.written} onChange={(e) => setCalc({ ...calc, written: e.target.value })} className={`${field} w-[140px]`} aria-label="Tokens written" />
          </label>
          {[core, pro].filter(Boolean).map((t) => (
            <div key={t.key} className="text-[var(--lm-ink-2)]">
              {t.name}: about <span className="font-medium text-[var(--lm-ink)]">{est(priceFor(t))}</span> at peak times
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
