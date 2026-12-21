'use client';

import { Fragment, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, BarChart3, Building2, Check, DollarSign, Loader2, RefreshCw, Trash2, UserCog } from 'lucide-react';
import { COMPANY_MODEL_NAME, formatTokens } from '@/lib/ai/company-ai';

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
const toInput = (n: number | null | undefined) => (n == null ? '' : String(n));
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

const DEFAULT_MODELS = ['deepseek-chat', 'deepseek-reasoner'];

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
  const [dsModel, setDsModel] = useState('deepseek-chat');
  const [dsModels, setDsModels] = useState<string[]>(DEFAULT_MODELS);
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
    setDsModel(s.deepseek_model);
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
    toast.success(key ? `${which === 'deepseek' ? 'DeepSeek' : 'Backup OpenRouter'} key saved.` : 'Model saved.');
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
                  {Array.from(new Set([...dsModels, modelValue])).map((m) => (
                    <option key={m} value={m}>
                      {m}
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
          {ds && (
            <p className="text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
              deepseek-chat writes code quickly; deepseek-reasoner thinks first, which is slower and uses more tokens.
            </p>
          )}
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
            Tokens are the pieces of text the AI reads and writes; one build of a new app often uses 20K to 60K. Write numbers like 200000, 500k or
            2m. Leave a box empty for no limit. Days and months reset at midnight UTC and on the 1st.
          </p>
          <div className="mt-10 flex flex-wrap items-end gap-8">
            <label className="flex flex-col gap-4 text-[12px] font-medium">
              Tokens per person per day
              <input className="lm-input !h-32 w-[170px]" value={daily} onChange={(e) => setDaily(e.target.value)} placeholder="No limit" disabled={!!busy} />
            </label>
            <label className="flex flex-col gap-4 text-[12px] font-medium">
              Tokens per person per month
              <input className="lm-input !h-32 w-[170px]" value={monthly} onChange={(e) => setMonthly(e.target.value)} placeholder="No limit" disabled={!!busy} />
            </label>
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
            <button className="lm-btn lm-btn-outline !h-32" disabled={!!busy} onClick={savePrices}>
              {busy === 'prices' ? <Loader2 className="w-14 h-14 animate-spin" /> : <Check className="w-14 h-14" />} Save prices
            </button>
          </div>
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
            <label className="flex flex-col gap-4 text-[12px] font-medium">
              Per day
              <input className="lm-input !h-32 w-[120px]" value={person.daily} onChange={(e) => setPerson({ ...person, daily: e.target.value })} placeholder="No limit" disabled={!!busy} />
            </label>
            <label className="flex flex-col gap-4 text-[12px] font-medium">
              Per month
              <input className="lm-input !h-32 w-[120px]" value={person.monthly} onChange={(e) => setPerson({ ...person, monthly: e.target.value })} placeholder="No limit" disabled={!!busy} />
            </label>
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
