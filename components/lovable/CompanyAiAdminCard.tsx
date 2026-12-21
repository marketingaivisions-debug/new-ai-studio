'use client';

import { Fragment, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, BarChart3, Building2, Calculator, Check, DollarSign, Loader2, RefreshCw, Trash2, UserCog } from 'lucide-react';
import { COMPANY_MODEL_NAME, formatTokens } from '@/lib/ai/company-ai';
import {
  costOf,
  DEEPSEEK_MODELS,
  DEEPSEEK_PRICING_URL,
  DEFAULT_DEEPSEEK_MODEL,
  deepSeekModel,
  isOldDeepSeekModel,
  PRICES_CHECKED,
  type BackupModel,
} from '@/lib/ai/deepseek-models';

type Person = {
  id: string;
  email: string;
  full_name: string | null;
  role: string;
  tokens_hour: number;
  cost_hour: number;
  tokens_today: number;
  cost_today: number;
  tokens_week: number;
  cost_week: number;
  tokens_month: number;
  cost_month: number;
  builds_month: number;
  last_used_at: string | null;
  daily_tokens: number | null;
  monthly_tokens: number | null;
  custom: boolean;
};

/** What GET /api/admin/company-ai returns. No key itself ever comes back. */
type Status = {
  deepseek_connected: boolean;
  deepseek_hint: string | null;
  deepseek_model: string;
  backup_connected: boolean;
  backup_hint: string | null;
  backup_model: string;
  enabled: boolean;
  daily_tokens: number | null;
  monthly_tokens: number | null;
  tokens_hour: number;
  cost_hour: number;
  tokens_today: number;
  cost_today: number;
  tokens_month: number;
  cost_month: number;
  backup_requests_today: number;
  builds_month: number;
  people_month: number;
  deepseek_price_in: number;
  deepseek_price_out: number;
  backup_price_in: number;
  backup_price_out: number;
  encryption: 'ready' | 'missing' | 'too_short';
  encryptionEnv: string;
  deepseek_readable: boolean | null;
  backup_readable: boolean | null;
  people: Person[];
  deepseekModels?: string[];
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
    const status = data && typeof data.deepseek_connected === 'boolean' ? (data as Status) : null;
    return { status, data, error: res.ok && data?.success ? null : String(data?.error || 'Something went wrong. Try again.') };
  } catch {
    return { status: null, data: null, error: "Couldn't reach AI Studio. Check your connection and try again." };
  }
}

type Detail = {
  hours: { hour: string; requests: number; input_tokens: number; output_tokens: number; cost_usd: number; backup: number }[];
  days: { day: string; builds: number; tokens: number; input_tokens: number; output_tokens: number; cost_usd: number }[];
};

/** "$0", "<$0.01", "$1.23" */
const money = (n: number | null | undefined) => {
  const v = Number(n) || 0;
  return v === 0 ? '$0' : v < 0.01 ? '<$0.01' : `$${v.toFixed(2)}`;
};

const hourLabel = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: 'numeric' });
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const ago = (iso: string | null) => {
  if (!iso) return '';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

const fromInput = (v: string) => v.replace(/[,\s_]/g, '');
/** 1000000 -> "1m", 500000 -> "500k"; other numbers as they are */
const toInput = (n: number | null | undefined) => {
  if (n == null) return '';
  const v = Number(n);
  if (v >= 1e9 && v % 1e9 === 0) return `${v / 1e9}b`;
  if (v >= 1e6 && v % 1e6 === 0) return `${v / 1e6}m`;
  if (v >= 1e3 && v % 1e3 === 0) return `${v / 1e3}k`;
  return String(v);
};

/** Dollars per million tokens: "$0.30", "$0.006" */
const perM = (n: number) => `$${n >= 0.1 ? n.toFixed(2) : String(Number(n.toFixed(4)))}`;

/** Dollars for an estimate: "$0.0123", "$1.20", "$1,234" */
const est = (n: number) =>
  n === 0 ? '$0' : n < 0.1 ? `$${n.toFixed(4)}` : n < 1000 ? `$${n.toFixed(2)}` : `$${Math.round(n).toLocaleString()}`;

/** "30k", "2m", "1,000" -> a number of tokens (any size); null when it isn't a number */
function amount(v: string): number | null {
  const m = fromInput(v).toLowerCase().match(/^(\d+(?:\.\d+)?)([kmb])?$/);
  if (!m) return null;
  return Math.round(Number(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : m[2] === 'b' ? 1e9 : 1));
}

/** One-click limits */
const LIMIT_PRESETS: [label: string, value: string][] = [
  ['100K', '100k'],
  ['500K', '500k'],
  ['1M', '1m'],
  ['5M', '5m'],
  ['10M', '10m'],
  ['50M', '50m'],
  ['100M', '100m'],
  ['No limit', ''],
];

/** A typical build reads about this many tokens and writes about this many (for the cost hints) */
const BUILD = { read: 30_000, written: 8_000 };
/** Share of a limit that is writing, for "using all of it costs about" (builds read far more than they write) */
const WRITTEN_SHARE = 0.25;

function LimitPresets({ value, onPick, disabled }: { value: string; onPick: (v: string) => void; disabled?: boolean }) {
  const now = parseTokens(value);
  return (
    <div className="flex flex-wrap gap-4" role="group" aria-label="Quick limits">
      {LIMIT_PRESETS.map(([label, v]) => {
        const on = now !== null && now === (parseTokens(v) ?? 'x');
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
const limitText = (n: number | null | undefined) => (n == null ? 'No limit' : formatTokens(n));

/** Turns "2m", "500k", "1,000,000" into a number string; empty stays empty */
function parseTokens(v: string): string | null {
  const s = fromInput(v).toLowerCase();
  if (!s) return '';
  const m = s.match(/^(\d+(?:\.\d+)?)([kmb])?$/);
  if (!m) return null;
  const n = Math.round(Number(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : m[2] === 'b' ? 1e9 : 1));
  return n >= 1000 ? String(n) : null;
}

/**
 * Admin → Settings: company AI. The company's DeepSeek key, a backup OpenRouter key used when DeepSeek can't
 * answer, on or off for everyone, and how many tokens each person may use per day and per month
 * (app/api/admin/company-ai).
 */
export default function CompanyAiAdminCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [dsKey, setDsKey] = useState('');
  const [dsModel, setDsModel] = useState(DEFAULT_DEEPSEEK_MODEL);
  const [dsModels, setDsModels] = useState<string[]>([]);
  const [backupList, setBackupList] = useState<BackupModel[]>([]);
  const [calc, setCalc] = useState({ read: '30k', written: '8k' });
  const [orKey, setOrKey] = useState('');
  const [orModel, setOrModel] = useState('deepseek/deepseek-chat');
  const [keyError, setKeyError] = useState<{ which: string; text: string } | null>(null);
  const [daily, setDaily] = useState('');
  const [monthly, setMonthly] = useState('');
  const [person, setPerson] = useState({ email: '', daily: '', monthly: '' });
  const [prices, setPrices] = useState({ deepseekIn: '', deepseekOut: '', backupIn: '', backupOut: '' });
  const [open, setOpen] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState('');

  const take = (s: Status | null) => {
    if (!s) return;
    setStatus(s);
    // An older name that was never used with a key: offer the newest model instead
    setDsModel(!s.deepseek_connected && isOldDeepSeekModel(s.deepseek_model) ? DEFAULT_DEEPSEEK_MODEL : s.deepseek_model);
    setOrModel(s.backup_model);
    setDaily(toInput(s.daily_tokens));
    setMonthly(toInput(s.monthly_tokens));
    setPrices({
      deepseekIn: String(Number(s.deepseek_price_in)),
      deepseekOut: String(Number(s.deepseek_price_out)),
      backupIn: String(Number(s.backup_price_in)),
      backupOut: String(Number(s.backup_price_out)),
    });
    if (s.deepseekModels?.length) setDsModels(s.deepseekModels);
  };

  useEffect(() => {
    let alive = true;
    call('GET').then((r) => {
      if (!alive) return;
      if (r.status) take(r.status);
      else setLoadError(r.error || "Couldn't load company AI.");
    });
    // Models and prices: DeepSeek's from AI Studio, the backup's live from OpenRouter
    fetch('/api/admin/company-ai?catalog=1', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (!alive || !Array.isArray(data?.backup)) return;
        setBackupList(data.backup as BackupModel[]);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const saveKey = async (which: 'deepseek' | 'backup') => {
    setKeyError(null);
    const key = (which === 'deepseek' ? dsKey : orKey).trim();
    const model = (which === 'deepseek' ? dsModel : orModel).trim();
    setBusy(`save-${which}`);
    const r = await call('POST', { action: which === 'deepseek' ? 'save_deepseek' : 'save_backup', key: key || undefined, model });
    setBusy(null);
    if (Array.isArray(r.data?.deepseekModels) && r.data.deepseekModels.length) setDsModels(r.data.deepseekModels);
    if (r.error) return void setKeyError({ which, text: r.error });
    if (which === 'deepseek') setDsKey('');
    else setOrKey('');
    take(r.status);
    toast.success(
      (key ? `${which === 'deepseek' ? 'DeepSeek' : 'Backup OpenRouter'} key saved.` : 'Model saved.') +
        (r.data?.pricesUpdated ? " Prices for the cost estimates now match this model's." : ''),
    );
  };

  const test = async (which: 'deepseek' | 'backup') => {
    setBusy(`test-${which}`);
    const r = await call('POST', { action: 'test', which });
    setBusy(null);
    if (r.error) return void toast.error(r.error);
    take(r.status);
    toast.success(`The ${which === 'deepseek' ? 'DeepSeek' : 'OpenRouter'} key works.`);
  };

  const remove = async (which: 'deepseek' | 'backup') => {
    setBusy(`remove-${which}`);
    const r = await call('DELETE', undefined, `?which=${which}`);
    setBusy(null);
    if (r.error) return void toast.error(r.error);
    take(r.status);
    toast.success(`${which === 'deepseek' ? 'DeepSeek' : 'Backup OpenRouter'} key removed.`);
  };

  const saveSettings = async (enabled: boolean) => {
    const d = parseTokens(daily);
    const m = parseTokens(monthly);
    if (d === null || m === null) return void toast.error('Limits are numbers of tokens of at least 1,000 (you can write 500k or 2m), or empty for no limit.');
    setBusy('settings');
    const r = await call('POST', { action: 'settings', enabled, dailyTokens: d || null, monthlyTokens: m || null });
    setBusy(null);
    if (r.error) return void toast.error(r.error);
    take(r.status);
    toast.success(enabled ? `${COMPANY_MODEL_NAME} is on for everyone.` : `${COMPANY_MODEL_NAME} is off.`);
  };

  const savePerson = async (email: string, custom: boolean, dailyIn = '', monthlyIn = '') => {
    const d = parseTokens(dailyIn);
    const m = parseTokens(monthlyIn);
    if (custom && (d === null || m === null)) return void toast.error('Limits are numbers of tokens of at least 1,000 (you can write 500k or 2m), or empty for no limit.');
    setBusy(`person-${email}`);
    const r = await call('POST', { action: 'person', email, custom, dailyTokens: d || null, monthlyTokens: m || null });
    setBusy(null);
    if (r.error) return void toast.error(r.error);
    take(r.status);
    if (email === person.email) setPerson({ email: '', daily: '', monthly: '' });
    toast.success(custom ? `Limits saved for ${email}.` : `${email} is back on everyone's limits.`);
  };

  const savePrices = async () => {
    setBusy('prices');
    const r = await call('POST', { action: 'prices', ...prices });
    setBusy(null);
    if (r.error) return void toast.error(r.error);
    take(r.status);
    toast.success('Prices saved. New requests use them.');
  };

  const showDetail = async (id: string) => {
    if (open === id) return void setOpen(null);
    setOpen(id);
    setDetail(null);
    setDetailError('');
    try {
      const res = await fetch(`/api/admin/company-ai?person=${encodeURIComponent(id)}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) return void setDetailError(String(data?.error || "Couldn't load the usage."));
      setDetail({ hours: data.hours || [], days: data.days || [] });
    } catch {
      setDetailError("Couldn't reach AI Studio. Check your connection and try again.");
    }
  };

  const refresh = async () => {
    setBusy('refresh');
    const r = await call('GET');
    setBusy(null);
    if (r.status) take(r.status);
    else toast.error(r.error || "Couldn't load company AI.");
  };

  // Before a backup key is saved, offer OpenRouter's newest DeepSeek Flash in place of the first default
  const backupSaved = status?.backup_connected;
  useEffect(() => {
    if (backupSaved !== false || !backupList.length) return;
    const flash = backupList.find((m) => /v4\.1-flash/i.test(m.id)) || backupList.find((m) => /flash/i.test(m.id));
    if (flash) setOrModel((prev) => (prev === 'deepseek/deepseek-chat' ? flash.id : prev));
  }, [backupSaved, backupList]);

  const ready = status?.encryption === 'ready';
  const anyKey = !!status && (status.deepseek_connected || status.backup_connected);

  const keyBlock = (which: 'deepseek' | 'backup') => {
    if (!status) return null;
    const ds = which === 'deepseek';
    const connected = ds ? status.deepseek_connected : status.backup_connected;
    const hint = ds ? status.deepseek_hint : status.backup_hint;
    const readable = ds ? status.deepseek_readable : status.backup_readable;
    const keyValue = ds ? dsKey : orKey;
    const setKey = ds ? setDsKey : setOrKey;
    const modelValue = ds ? dsModel : orModel;
    const setModel = ds ? setDsModel : setOrModel;
    const savedModel = ds ? status.deepseek_model : status.backup_model;
    const id = `company-ai-${which}`;
    return (
      <div className="mt-14 rounded-12 border border-[var(--lm-line)] p-12 text-[13px]">
        <div className="flex flex-wrap items-center gap-8">
          <span className="font-medium">{ds ? 'DeepSeek API key' : 'Backup: OpenRouter key'}</span>
          {connected ? (
            <span className="inline-flex items-center h-22 px-8 rounded-full text-[12px] font-medium bg-[var(--lm-ok-bg)] text-[var(--lm-ok-ink)]">
              Saved, ending in {hint}
            </span>
          ) : (
            <span className="inline-flex items-center h-22 px-8 rounded-full text-[12px] font-medium bg-[var(--lm-chip)] text-[var(--lm-ink-2)]">
              {ds ? 'Not saved' : 'Not saved (optional)'}
            </span>
          )}
        </div>
        <p className="mt-4 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
          {ds ? (
            <>
              Builds go here first. Create a key at{' '}
              <a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noreferrer" className="underline">
                platform.deepseek.com
              </a>
              . AI Studio checks it with DeepSeek, encrypts it, and never shows it again.
            </>
          ) : (
            <>
              Used when DeepSeek can&apos;t answer (key refused, no balance left, busy or down), or on its own if there is no DeepSeek key. Create
              a key at{' '}
              <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noreferrer" className="underline">
                openrouter.ai
              </a>{' '}
              and add credits there. It can be the same key as Free AI.
            </>
          )}
        </p>
        {connected && readable === false && (
          <p className="mt-6 flex gap-6 text-[12px] leading-[18px] text-[var(--lm-warn-ink)]">
            <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
            <span>This server can&apos;t read the saved key (it was saved with a different {status.encryptionEnv}). Paste it again.</span>
          </p>
        )}
        <form
          className="mt-10 flex flex-col gap-8"
          onSubmit={(e) => {
            e.preventDefault();
            void saveKey(which);
          }}
        >
          <input
            id={id}
            aria-label={ds ? 'DeepSeek API key' : 'Backup OpenRouter key'}
            className="lm-input font-mono"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={connected ? 'Paste a new key to replace it' : ds ? 'sk-…' : 'sk-or-…'}
            value={keyValue}
            onChange={(e) => setKey(e.target.value)}
            disabled={!ready || !!busy}
          />
          <div className="flex flex-wrap items-end gap-8">
            <label className="flex flex-col gap-4 text-[12px] font-medium flex-1 min-w-[200px]">
              Model
              {ds ? (
                <select className="lm-input !h-32" value={modelValue} onChange={(e) => setModel(e.target.value)} disabled={!!busy}>
                  {DEEPSEEK_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {m.recommended ? ' (recommended)' : ''}: {perM(m.peak.input)} read, {perM(m.peak.output)} written per 1M tokens
                    </option>
                  ))}
                  {Array.from(new Set([...dsModels, modelValue]))
                    .filter((m) => !DEEPSEEK_MODELS.some((d) => d.id === m) && !(deepSeekModel(m) && m !== modelValue))
                    .map((m) => (
                      <option key={m} value={m}>
                        {m}
                        {isOldDeepSeekModel(m) ? ' (older name)' : ''}
                      </option>
                    ))}
                </select>
              ) : backupList.length ? (
                <select className="lm-input !h-32" value={modelValue} onChange={(e) => setModel(e.target.value)} disabled={!!busy}>
                  {!backupList.some((m) => m.id === modelValue) && <option value={modelValue}>{modelValue}</option>}
                  {backupList.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}: {perM(m.input)} read, {perM(m.output)} written per 1M tokens
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="lm-input !h-32 font-mono"
                  value={modelValue}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="deepseek/deepseek-chat"
                  spellCheck={false}
                  disabled={!!busy}
                />
              )}
            </label>
            <button
              type="submit"
              className="lm-btn lm-btn-dark !h-32"
              disabled={!ready || !!busy || (!keyValue.trim() && (!connected || modelValue.trim() === savedModel))}
            >
              {busy === `save-${which}` ? <Loader2 className="w-14 h-14 animate-spin" /> : <Check className="w-14 h-14" />}
              {busy === `save-${which}` ? 'Checking…' : keyValue.trim() ? 'Save key' : 'Save model'}
            </button>
            {connected && (
              <>
                <button type="button" className="lm-btn lm-btn-outline !h-32" disabled={!!busy} onClick={() => test(which)}>
                  {busy === `test-${which}` ? <Loader2 className="w-14 h-14 animate-spin" /> : <RefreshCw className="w-14 h-14" />} Check key
                </button>
                <button type="button" className="lm-btn lm-btn-ghost !h-32 !text-[var(--lm-danger-ink)]" disabled={!!busy} onClick={() => remove(which)}>
                  <Trash2 className="w-14 h-14" /> Remove
                </button>
              </>
            )}
          </div>
          {keyError?.which === which && (
            <p role="alert" className="text-[12px] text-[var(--lm-danger-ink)]">
              {keyError.text}
            </p>
          )}
          {ds ? <DeepSeekPrice id={modelValue} /> : <BackupPrice model={backupList.find((m) => m.id === modelValue)} id={modelValue} />}
        </form>
      </div>
    );
  };

  return (
    <section className="lm-card p-20 mt-16" aria-labelledby="set-company-ai">
      <div className="flex items-start gap-12">
        <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">
          <Building2 className="w-18 h-18" aria-hidden />
        </div>
        <div className="min-w-0">
          <h2 id="set-company-ai" className="text-[15px] font-semibold">
            Company AI: DeepSeek, with OpenRouter as backup
          </h2>
          <p className="mt-4 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">
            Let everyone build on your company&apos;s DeepSeek key. People see it as {COMPANY_MODEL_NAME} in the model menu. If DeepSeek can&apos;t
            answer, the build goes to your backup OpenRouter key instead. Set how many tokens each person may use per day and per month; Super
            Admins have no limit.
          </p>
        </div>
      </div>

      {loadError && <p className="mt-14 text-[13px] text-[var(--lm-danger-ink)]">{loadError}</p>}
      {!status && !loadError && (
        <p className="mt-14 flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)]">
          <Loader2 className="w-14 h-14 animate-spin" aria-hidden /> Loading…
        </p>
      )}

      {status && !ready && (
        <p className="mt-14 flex gap-6 text-[12px] leading-[18px] text-[var(--lm-warn-ink)]">
          <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
          <span>Add {status.encryptionEnv} to this server&apos;s settings first (the same value the workspace AI key uses), so keys can be saved encrypted.</span>
        </p>
      )}

      {keyBlock('deepseek')}
      {keyBlock('backup')}

      {status && (
        <div className="mt-14 rounded-12 border border-[var(--lm-line)] p-12 text-[13px]">
          <div className="flex flex-wrap items-center gap-8">
            <span className="font-medium">Token limits for everyone</span>
            <span
              className={`inline-flex items-center h-22 px-8 rounded-full text-[12px] font-medium ${
                status.enabled ? 'bg-[var(--lm-ok-bg)] text-[var(--lm-ok-ink)]' : 'bg-[var(--lm-chip)] text-[var(--lm-ink-2)]'
              }`}
            >
              {status.enabled ? `${COMPANY_MODEL_NAME} is on for everyone` : 'Off'}
            </span>
          </div>
          <p className="mt-4 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
            Tokens are the pieces of text the AI reads and writes; one build of a new app often uses 20K to 60K. Click a size or write numbers like
            200000, 500k or 2m. Leave a box empty for no limit. Days and months reset at midnight UTC and on the 1st.
          </p>
          <div className="mt-10 flex flex-wrap items-end gap-8">
            <div className="flex flex-col gap-4 text-[12px] font-medium flex-1 min-w-[260px]">
              <label htmlFor="company-ai-daily">Tokens per person per day</label>
              <input id="company-ai-daily" className="lm-input !h-32" value={daily} onChange={(e) => setDaily(e.target.value)} placeholder="No limit" disabled={!!busy} />
              <LimitPresets value={daily} onPick={setDaily} disabled={!!busy} />
              <LimitCost value={daily} model={dsModel} />
            </div>
            <div className="flex flex-col gap-4 text-[12px] font-medium flex-1 min-w-[260px]">
              <label htmlFor="company-ai-monthly">Tokens per person per month</label>
              <input id="company-ai-monthly" className="lm-input !h-32" value={monthly} onChange={(e) => setMonthly(e.target.value)} placeholder="No limit" disabled={!!busy} />
              <LimitPresets value={monthly} onPick={setMonthly} disabled={!!busy} />
              <LimitCost value={monthly} model={dsModel} />
            </div>
            {status.enabled ? (
              <>
                <button className="lm-btn lm-btn-outline !h-32" disabled={!!busy} onClick={() => saveSettings(true)}>
                  {busy === 'settings' ? <Loader2 className="w-14 h-14 animate-spin" /> : <Check className="w-14 h-14" />} Save limits
                </button>
                <button className="lm-btn lm-btn-ghost !h-32" disabled={!!busy} onClick={() => saveSettings(false)}>
                  Turn off
                </button>
              </>
            ) : (
              <button className="lm-btn lm-btn-dark !h-32" disabled={!!busy || !anyKey} onClick={() => saveSettings(true)}>
                {busy === 'settings' ? <Loader2 className="w-14 h-14 animate-spin" /> : <Building2 className="w-14 h-14" />} Turn on for everyone
              </button>
            )}
          </div>
          {!anyKey && <p className="mt-6 text-[12px] text-[var(--lm-ink-3)]">Save the DeepSeek key or the backup OpenRouter key first.</p>}
          <p className="mt-10 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
            Everyone together. Last hour: {formatTokens(status.tokens_hour)} tokens ({money(status.cost_hour)}). Today: {formatTokens(status.tokens_today)}{' '}
            ({money(status.cost_today)}). This month: {formatTokens(status.tokens_month)} ({money(status.cost_month)}) in {status.builds_month}{' '}
            {status.builds_month === 1 ? 'build' : 'builds'} by {status.people_month} {status.people_month === 1 ? 'person' : 'people'}.
            {status.backup_requests_today > 0 && ` The backup answered ${status.backup_requests_today} ${status.backup_requests_today === 1 ? 'request' : 'requests'} today.`}
          </p>
        </div>
      )}

      {status && (
        <div className="mt-14 rounded-12 border border-[var(--lm-line)] p-12 text-[13px]">
          <div className="flex items-center gap-8 font-medium">
            <DollarSign className="w-14 h-14" aria-hidden /> Prices for the cost estimates
          </div>
          <p className="mt-4 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
            US dollars per million tokens, as your providers charge you. Costs shown here are estimates from these prices; your DeepSeek and
            OpenRouter bills are the real figures. Check{' '}
            <a href="https://api-docs.deepseek.com/quick_start/pricing" target="_blank" rel="noreferrer" className="underline">
              DeepSeek&apos;s prices
            </a>{' '}
            and the model&apos;s page on OpenRouter. A change applies to new requests.
          </p>
          <div className="mt-10 flex flex-wrap items-end gap-8">
            {(
              [
                ['deepseekIn', 'DeepSeek, read'],
                ['deepseekOut', 'DeepSeek, written'],
                ['backupIn', 'Backup, read'],
                ['backupOut', 'Backup, written'],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="flex flex-col gap-4 text-[12px] font-medium">
                {label}
                <input
                  className="lm-input !h-32 w-[110px]"
                  inputMode="decimal"
                  value={prices[k]}
                  onChange={(e) => setPrices({ ...prices, [k]: e.target.value })}
                  disabled={!!busy}
                />
              </label>
            ))}
            <button
              type="button"
              className="lm-btn lm-btn-ghost !h-32"
              disabled={!!busy}
              onClick={() => {
                const d = deepSeekModel(dsModel);
                const b = backupList.find((m) => m.id === orModel);
                setPrices({
                  deepseekIn: d ? String(d.peak.input) : prices.deepseekIn,
                  deepseekOut: d ? String(d.peak.output) : prices.deepseekOut,
                  backupIn: b ? String(b.input) : prices.backupIn,
                  backupOut: b ? String(b.output) : prices.backupOut,
                });
                toast.message(d || b ? 'Filled in the current prices of the chosen models. Click Save prices to use them.' : 'No price is known for the chosen models.');
              }}
            >
              <RefreshCw className="w-14 h-14" /> Fill in current prices
            </button>
            <button className="lm-btn lm-btn-outline !h-32" disabled={!!busy} onClick={savePrices}>
              {busy === 'prices' ? <Loader2 className="w-14 h-14 animate-spin" /> : <Check className="w-14 h-14" />} Save prices
            </button>
          </div>
          <p className="mt-8 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
            Saving a model fills these in for you. DeepSeek&apos;s peak-time price is used, so estimates are never too low; outside peak times
            (most of the day, and all weekend) DeepSeek charges half.
          </p>
        </div>
      )}

      {status && (
        <div className="mt-14 rounded-12 border border-[var(--lm-line)] p-12 text-[13px]">
          <div className="flex items-center gap-8 font-medium">
            <Calculator className="w-14 h-14" aria-hidden /> Cost calculator
          </div>
          <p className="mt-4 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
            How much tokens cost on each model. Read tokens are what the AI is sent (your request and the website&apos;s code); written tokens are
            the code it writes back.
          </p>
          <div className="mt-10 flex flex-wrap items-end gap-8">
            <label className="flex flex-col gap-4 text-[12px] font-medium">
              Tokens read
              <input className="lm-input !h-32 w-[130px]" value={calc.read} onChange={(e) => setCalc({ ...calc, read: e.target.value })} />
            </label>
            <label className="flex flex-col gap-4 text-[12px] font-medium">
              Tokens written
              <input className="lm-input !h-32 w-[130px]" value={calc.written} onChange={(e) => setCalc({ ...calc, written: e.target.value })} />
            </label>
            <div className="flex flex-wrap gap-4 pb-4" role="group" aria-label="Examples">
              {(
                [
                  ['One build', '30k', '8k'],
                  ['1M tokens', '750k', '250k'],
                  ['10M tokens', '7.5m', '2.5m'],
                  ['100M tokens', '75m', '25m'],
                ] as const
              ).map(([label, r, w]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setCalc({ read: r, written: w })}
                  className="h-22 px-8 rounded-full text-[11px] font-medium border border-[var(--lm-line)] text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)]"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {(() => {
            const r = amount(calc.read);
            const w = amount(calc.written);
            if (r === null || w === null) return <p className="mt-8 text-[12px] text-[var(--lm-danger-ink)]">Write numbers of tokens, like 30000, 30k or 2m.</p>;
            const backup = backupList.find((m) => m.id === orModel);
            return (
              <div className="mt-10 overflow-x-auto">
                <table className="w-full text-[12px]">
                  <thead>
                    <tr className="text-left text-[var(--lm-ink-3)]">
                      <th className="py-4 pr-8 font-medium">Model</th>
                      <th className="py-4 pr-8 font-medium">Price per 1M (read / written)</th>
                      <th className="py-4 pr-8 font-medium text-right">Peak times</th>
                      <th className="py-4 font-medium text-right">Other times</th>
                    </tr>
                  </thead>
                  <tbody>
                    {DEEPSEEK_MODELS.map((m) => (
                      <tr key={m.id} className="border-t border-[var(--lm-line)]">
                        <td className="py-6 pr-8">
                          {m.name}
                          {m.id === dsModel && <span className="ml-6 text-[11px] text-[var(--lm-ok-ink)]">chosen</span>}
                        </td>
                        <td className="py-6 pr-8 tabular-nums">
                          {perM(m.peak.input)} / {perM(m.peak.output)}
                        </td>
                        <td className="py-6 pr-8 text-right tabular-nums font-medium">{est(costOf(r, w, m.peak))}</td>
                        <td className="py-6 text-right tabular-nums">{est(costOf(r, w, m.offPeak))}</td>
                      </tr>
                    ))}
                    {backup && (
                      <tr className="border-t border-[var(--lm-line)]">
                        <td className="py-6 pr-8">
                          Backup: {backup.name}
                          <span className="ml-6 text-[11px] text-[var(--lm-ink-3)]">OpenRouter</span>
                        </td>
                        <td className="py-6 pr-8 tabular-nums">
                          {perM(backup.input)} / {perM(backup.output)}
                        </td>
                        <td className="py-6 pr-8 text-right tabular-nums font-medium">{est(costOf(r, w, backup))}</td>
                        <td className="py-6 text-right tabular-nums">{est(costOf(r, w, backup))}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
                <p className="mt-6 text-[11px] leading-[16px] text-[var(--lm-ink-3)]">
                  Peak times are 01:00 to 04:00 and 06:00 to 10:00 UTC, Monday to Friday. Text DeepSeek has seen in the last few minutes costs far less
                  to read again, so real bills are often lower. DeepSeek prices checked {PRICES_CHECKED}
                  {backupList.length ? '; OpenRouter prices are live.' : '.'}
                </p>
              </div>
            );
          })()}
        </div>
      )}

      {status && (
        <div className="mt-14 rounded-12 border border-[var(--lm-line)] p-12 text-[13px]">
          <div className="flex items-center gap-8 font-medium">
            <UserCog className="w-14 h-14" aria-hidden /> Usage and limits per person
            <button type="button" className="lm-btn lm-btn-ghost !h-28 !px-8 ml-auto" disabled={!!busy} onClick={refresh} aria-label="Refresh usage">
              {busy === 'refresh' ? <Loader2 className="w-14 h-14 animate-spin" /> : <RefreshCw className="w-14 h-14" />} Refresh
            </button>
          </div>
          <p className="mt-4 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
            Give someone their own daily and monthly tokens in place of everyone&apos;s. Empty means no limit for them.
          </p>
          <form
            className="mt-10 flex flex-wrap items-end gap-8"
            onSubmit={(e) => {
              e.preventDefault();
              void savePerson(person.email.trim(), true, person.daily, person.monthly);
            }}
          >
            <label className="flex flex-col gap-4 text-[12px] font-medium flex-1 min-w-[200px]">
              Their email
              <input
                className="lm-input !h-32"
                type="email"
                value={person.email}
                onChange={(e) => setPerson({ ...person, email: e.target.value })}
                placeholder="name@company.com"
                disabled={!!busy}
              />
            </label>
            <div className="flex flex-col gap-4 text-[12px] font-medium flex-1 min-w-[240px]">
              <label htmlFor="company-ai-person-daily">Per day</label>
              <input id="company-ai-person-daily" className="lm-input !h-32" value={person.daily} onChange={(e) => setPerson({ ...person, daily: e.target.value })} placeholder="No limit" disabled={!!busy} />
              <LimitPresets value={person.daily} onPick={(v) => setPerson({ ...person, daily: v })} disabled={!!busy} />
            </div>
            <div className="flex flex-col gap-4 text-[12px] font-medium flex-1 min-w-[240px]">
              <label htmlFor="company-ai-person-monthly">Per month</label>
              <input id="company-ai-person-monthly" className="lm-input !h-32" value={person.monthly} onChange={(e) => setPerson({ ...person, monthly: e.target.value })} placeholder="No limit" disabled={!!busy} />
              <LimitPresets value={person.monthly} onPick={(v) => setPerson({ ...person, monthly: v })} disabled={!!busy} />
            </div>
            <button type="submit" className="lm-btn lm-btn-dark !h-32" disabled={!!busy || !person.email.trim()}>
              {busy === `person-${person.email.trim()}` ? <Loader2 className="w-14 h-14 animate-spin" /> : <Check className="w-14 h-14" />} Save
            </button>
          </form>

          {status.people.length > 0 ? (
            <div className="mt-14 overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead className="text-left text-[var(--lm-ink-3)]">
                  <tr>
                    <th className="py-6 pr-8 font-medium">Person</th>
                    <th className="py-6 pr-8 font-medium">Last hour</th>
                    <th className="py-6 pr-8 font-medium">Today</th>
                    <th className="py-6 pr-8 font-medium">Last 7 days</th>
                    <th className="py-6 pr-8 font-medium">This month</th>
                    <th className="py-6 pr-8 font-medium">Limits (day / month)</th>
                    <th className="py-6 font-medium" />
                  </tr>
                </thead>
                <tbody>
                  {status.people.map((p) => {
                    const over =
                      (p.daily_tokens != null && p.tokens_today >= p.daily_tokens) || (p.monthly_tokens != null && p.tokens_month >= p.monthly_tokens);
                    const cell = (t: number, c: number) => (
                      <td className="py-8 pr-8 whitespace-nowrap">
                        {formatTokens(t)} <span className="text-[var(--lm-ink-3)]">{money(c)}</span>
                      </td>
                    );
                    return (
                      <Fragment key={p.id}>
                      <tr className="border-t border-[var(--lm-line)]">
                        <td className="py-8 pr-8 [overflow-wrap:anywhere]">
                          {p.email}
                          {p.role === 'super_admin' && <span className="ml-6 text-[var(--lm-ink-3)]">Super Admin</span>}
                          {p.last_used_at && <span className="block text-[var(--lm-ink-3)]">Last used {ago(p.last_used_at)}</span>}
                        </td>
                        {cell(p.tokens_hour, p.cost_hour)}
                        {cell(p.tokens_today, p.cost_today)}
                        {cell(p.tokens_week, p.cost_week)}
                        <td className="py-8 pr-8 whitespace-nowrap">
                          {formatTokens(p.tokens_month)} <span className="text-[var(--lm-ink-3)]">{money(p.cost_month)}</span>
                          <span className="block text-[var(--lm-ink-3)]">{p.builds_month} {p.builds_month === 1 ? 'build' : 'builds'}</span>
                        </td>
                        <td className={`py-8 pr-8 ${over ? 'text-[var(--lm-warn-ink)]' : ''}`}>
                          {limitText(p.daily_tokens)} / {limitText(p.monthly_tokens)}
                          {p.custom ? <span className="ml-6 text-[var(--lm-ink-3)]">(their own)</span> : null}
                          {over ? <span className="ml-6">used up</span> : null}
                        </td>
                        <td className="py-8 text-right whitespace-nowrap">
                          <button
                            type="button"
                            className="lm-btn lm-btn-ghost !h-28 !px-8"
                            aria-expanded={open === p.id}
                            onClick={() => showDetail(p.id)}
                          >
                            <BarChart3 className="w-14 h-14" /> {open === p.id ? 'Hide' : 'Details'}
                          </button>
                          {p.role !== 'super_admin' && (
                            <button
                              type="button"
                              className="lm-btn lm-btn-ghost !h-28 !px-8"
                              disabled={!!busy}
                              onClick={() => setPerson({ email: p.email, daily: toInput(p.daily_tokens), monthly: toInput(p.monthly_tokens) })}
                            >
                              Edit
                            </button>
                          )}
                          {p.custom && (
                            <button type="button" className="lm-btn lm-btn-ghost !h-28 !px-8" disabled={!!busy} onClick={() => savePerson(p.email, false)}>
                              Use everyone&apos;s
                            </button>
                          )}
                        </td>
                      </tr>
                      {open === p.id && (
                        <tr>
                          <td colSpan={7} className="pb-12">
                            {detailError ? (
                              <p className="text-[var(--lm-danger-ink)]">{detailError}</p>
                            ) : !detail ? (
                              <p className="flex items-center gap-6 text-[var(--lm-ink-3)]">
                                <Loader2 className="w-14 h-14 animate-spin" aria-hidden /> Loading…
                              </p>
                            ) : (
                              <div className="grid gap-12 md:grid-cols-2">
                                <UsageTable
                                  title="Last 24 hours, by hour"
                                  empty="Nothing in the last 24 hours."
                                  rows={detail.hours.map((h) => ({
                                    key: h.hour,
                                    label: hourLabel(h.hour),
                                    count: `${h.requests} ${h.requests === 1 ? 'request' : 'requests'}${h.backup ? `, ${h.backup} on backup` : ''}`,
                                    read: h.input_tokens,
                                    written: h.output_tokens,
                                    cost: h.cost_usd,
                                  }))}
                                />
                                <UsageTable
                                  title="Last 31 days, by day (UTC)"
                                  empty="Nothing in the last 31 days."
                                  rows={detail.days.map((d) => ({
                                    key: d.day,
                                    label: dayLabel(d.day),
                                    count: `${d.builds} ${d.builds === 1 ? 'build' : 'builds'}`,
                                    read: d.input_tokens,
                                    written: d.output_tokens,
                                    cost: d.cost_usd,
                                  }))}
                                />
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-10 text-[12px] text-[var(--lm-ink-3)]">Nobody has used {COMPANY_MODEL_NAME} in the last month yet.</p>
          )}
        </div>
      )}
    </section>
  );
}

function UsageTable({
  title,
  empty,
  rows,
}: {
  title: string;
  empty: string;
  rows: { key: string; label: string; count: string; read: number; written: number; cost: number }[];
}) {
  return (
    <div className="rounded-10 bg-[var(--lm-chip)] p-10">
      <p className="font-medium">{title}</p>
      {rows.length === 0 ? (
        <p className="mt-6 text-[var(--lm-ink-3)]">{empty}</p>
      ) : (
        <div className="mt-6 max-h-[260px] overflow-auto lm-scroll">
          <table className="w-full text-[12px]">
            <thead className="text-left text-[var(--lm-ink-3)]">
              <tr>
                <th className="py-4 pr-6 font-medium">When</th>
                <th className="py-4 pr-6 font-medium">Read</th>
                <th className="py-4 pr-6 font-medium">Written</th>
                <th className="py-4 pr-6 font-medium">Cost</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-t border-[var(--lm-line)]">
                  <td className="py-4 pr-6">
                    {r.label}
                    <span className="block text-[var(--lm-ink-3)]">{r.count}</span>
                  </td>
                  <td className="py-4 pr-6">{formatTokens(Number(r.read) || 0)}</td>
                  <td className="py-4 pr-6">{formatTokens(Number(r.written) || 0)}</td>
                  <td className="py-4 pr-6">{money(r.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** The chosen DeepSeek model: what it is and what it costs */
function DeepSeekPrice({ id }: { id: string }) {
  const m = deepSeekModel(id);
  const box = 'rounded-10 bg-[var(--lm-chip)] px-10 py-8 text-[12px] leading-[18px] text-[var(--lm-ink-2)]';
  if (!m) {
    return (
      <p className={box}>
        {isOldDeepSeekModel(id)
          ? `${id} is an older DeepSeek name. DeepSeek's price page now lists V4.1 Flash and V4 Pro; choose one of them for the newest coding models.`
          : 'AI Studio has no price for this model. '}
        {' '}
        <a href={DEEPSEEK_PRICING_URL} target="_blank" rel="noreferrer" className="underline">
          DeepSeek&apos;s prices
        </a>
      </p>
    );
  }
  return (
    <div className={box}>
      <div>
        <span className="font-medium text-[var(--lm-ink)]">{m.name}</span> ({m.version}). {m.note}
      </div>
      <div className="mt-4">
        Price per million tokens at peak times: <b className="tabular-nums">{perM(m.peak.input)}</b> read, <b className="tabular-nums">{perM(m.peak.output)}</b>{' '}
        written. Other times half: {perM(m.offPeak.input)} read, {perM(m.offPeak.output)} written. Text DeepSeek saw a moment ago costs{' '}
        {perM(m.peak.cacheHit)} to read again.
      </div>
      <div className="mt-4">
        One typical build ({formatTokens(BUILD.read)} read, {formatTokens(BUILD.written)} written) costs about{' '}
        <b className="tabular-nums">{est(costOf(BUILD.read, BUILD.written, m.peak))}</b> at peak and {est(costOf(BUILD.read, BUILD.written, m.offPeak))} at other
        times. Reads up to {m.context}, writes up to {m.maxOutput} at once.
      </div>
      <div className="mt-4 text-[11px] text-[var(--lm-ink-3)]">
        From{' '}
        <a href={DEEPSEEK_PRICING_URL} target="_blank" rel="noreferrer" className="underline">
          DeepSeek&apos;s price page
        </a>
        , checked {PRICES_CHECKED}.
      </div>
    </div>
  );
}

/** The chosen backup model's price, live from OpenRouter */
function BackupPrice({ model, id }: { model?: BackupModel; id: string }) {
  const box = 'rounded-10 bg-[var(--lm-chip)] px-10 py-8 text-[12px] leading-[18px] text-[var(--lm-ink-2)]';
  if (!model) {
    return (
      <p className={box}>
        Couldn&apos;t load OpenRouter&apos;s price for {id} just now. See the model&apos;s page on{' '}
        <a href="https://openrouter.ai/models?q=deepseek" target="_blank" rel="noreferrer" className="underline">
          openrouter.ai
        </a>
        .
      </p>
    );
  }
  return (
    <div className={box}>
      <div>
        <span className="font-medium text-[var(--lm-ink)]">{model.name}</span> on OpenRouter. Price per million tokens now:{' '}
        <b className="tabular-nums">{perM(model.input)}</b> read, <b className="tabular-nums">{perM(model.output)}</b> written, at any time.
      </div>
      <div className="mt-4">
        One typical build costs about <b className="tabular-nums">{est(costOf(BUILD.read, BUILD.written, model))}</b>.
        {model.context ? ` Reads up to ${formatTokens(model.context)} tokens.` : ''}
      </div>
    </div>
  );
}

/** What a limit costs if a person uses all of it */
function LimitCost({ value, model }: { value: string; model: string }) {
  const n = parseTokens(value);
  const m = deepSeekModel(model);
  if (!m || !n) return null;
  const tokens = Number(n);
  const cost = costOf(tokens * (1 - WRITTEN_SHARE), tokens * WRITTEN_SHARE, m.peak);
  return (
    <span className="text-[11px] font-normal text-[var(--lm-ink-3)]">
      About {Math.max(1, Math.round(tokens / (BUILD.read + BUILD.written))).toLocaleString()} builds; using all of it costs at most about{' '}
      <b className="tabular-nums">{est(cost)}</b> per person on {m.name}.
    </span>
  );
}
