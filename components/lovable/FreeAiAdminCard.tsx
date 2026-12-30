'use client';

import LearnButton from '@/components/lovable/guide/LearnButton';
import { brand } from '@/config/brand';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, Check, Gift, Loader2, Trash2 } from 'lucide-react';

/** What GET /api/admin/free-ai returns. The key itself never comes back. */
type FreeAiAdminStatus = {
  connected: boolean;
  hint: string | null;
  added_by: string | null;
  added_at: string | null;
  enabled: boolean;
  daily_limit: number;
  builds_today: number;
  people_today: number;
  encryption: 'ready' | 'missing' | 'too_short';
  encryptionEnv: string;
  /** The free models in today's rotation */
  models: string[];
  /** Only right after connecting: no credits bought on this OpenRouter account yet (50 free requests a day) */
  freeTier?: boolean | null;
};

async function call(method: 'GET' | 'POST' | 'DELETE', body?: Record<string, unknown>) {
  try {
    const res = await fetch('/api/admin/free-ai', {
      method,
      cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => null);
    const status = data && typeof data.connected === 'boolean' ? (data as FreeAiAdminStatus) : null;
    return { status, error: res.ok && data?.success ? null : String(data?.error || 'Something went wrong. Try again.') };
  } catch {
    return { status: null, error: `Couldn't reach ${brand.shortName}. Check your connection and try again.` };
  }
}

/**
 * Admin → AI setup: Free AI. The company's OpenRouter key, whether everyone gets free builds with OpenRouter's
 * free models, and how many per person per day (app/api/admin/free-ai).
 */
export default function FreeAiAdminCard() {
  const [status, setStatus] = useState<FreeAiAdminStatus | null>(null);
  const [loadError, setLoadError] = useState('');
  const [keyInput, setKeyInput] = useState('');
  const [keyError, setKeyError] = useState('');
  const [limit, setLimit] = useState('10');
  const [busy, setBusy] = useState<'connect' | 'save' | 'remove' | null>(null);
  const [freeTier, setFreeTier] = useState<boolean | null>(null);

  useEffect(() => {
    let alive = true;
    call('GET').then((r) => {
      if (!alive) return;
      if (r.status) {
        setStatus(r.status);
        setLimit(String(r.status.daily_limit));
      } else setLoadError(r.error || "Couldn't load Free AI.");
    });
    return () => {
      alive = false;
    };
  }, []);

  const connect = async () => {
    const key = keyInput.trim();
    setKeyError('');
    if (!/^sk-or-[A-Za-z0-9_-]{20,400}$/.test(key)) return void setKeyError("That doesn't look like an OpenRouter key. It starts with sk-or-.");
    setBusy('connect');
    const r = await call('POST', { action: 'connect', key });
    setBusy(null);
    if (r.error) return void setKeyError(r.error);
    setKeyInput('');
    if (r.status) {
      setStatus(r.status);
      setFreeTier(r.status.freeTier ?? null);
    }
    toast.success('OpenRouter key saved.');
  };

  const save = async (enabled: boolean) => {
    const n = Number(limit);
    if (!Number.isInteger(n) || n < 1 || n > 500) return void toast.error('Free builds per day must be a whole number from 1 to 500.');
    setBusy('save');
    const r = await call('POST', { action: 'settings', enabled, dailyLimit: n });
    setBusy(null);
    if (r.error) return void toast.error(r.error);
    if (r.status) setStatus(r.status);
    toast.success(enabled ? `Free AI is on: ${n} free builds per person per day.` : 'Free AI is off.');
  };

  const remove = async () => {
    setBusy('remove');
    const r = await call('DELETE');
    setBusy(null);
    if (r.error) return void toast.error(r.error);
    if (r.status) setStatus(r.status);
    setFreeTier(null);
    toast.success('OpenRouter key removed. Free AI is off.');
  };

  const ready = status?.encryption === 'ready';

  return (
    <section className="lm-card p-20 mt-16" aria-labelledby="set-free-ai">
      <div className="flex items-start gap-12">
        <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">
          <Gift className="w-18 h-18" aria-hidden />
        </div>
        <div className="min-w-0">
          <h2 id="set-free-ai" className="text-[15px] font-semibold">
            Free AI
          </h2>
          <p className="mt-4 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">
            Give everyone free builds with OpenRouter&apos;s free AI models, on your company&apos;s OpenRouter key. {brand.shortName} picks the free
            models that write code best and rotates between them, so if one is busy the next one answers. Each person gets a daily
            limit; Super Admins have none.
          </p>
          <LearnButton guide="admin-free-ai" className="mt-10" />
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
          <span>
            Add {status.encryptionEnv} to this server&apos;s settings first (the same value the workspace AI key uses), so the key can be
            saved encrypted.
          </span>
        </p>
      )}

      {status?.connected ? (
        <div className="mt-14 rounded-12 border border-[var(--lm-line)] p-12 text-[13px]">
          <div className="flex flex-wrap items-center gap-8">
            <span
              className={`inline-flex items-center h-22 px-8 rounded-full text-[12px] font-medium ${
                status.enabled ? 'bg-[var(--lm-ok-bg)] text-[var(--lm-ok-ink)]' : 'bg-[var(--lm-chip)] text-[var(--lm-ink-2)]'
              }`}
            >
              {status.enabled ? 'On for everyone' : 'Off'}
            </span>
            <span className="font-medium">OpenRouter key ending in {status.hint}</span>
          </div>
          <p className="mt-8 text-[12px] text-[var(--lm-ink-3)]">
            Today: {status.builds_today} free {status.builds_today === 1 ? 'build' : 'builds'} by {status.people_today}{' '}
            {status.people_today === 1 ? 'person' : 'people'}.
          </p>
          {freeTier === true && (
            <p className="mt-8 flex gap-6 text-[12px] leading-[18px] text-[var(--lm-warn-ink)]">
              <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
              <span>
                This OpenRouter account has no credits yet, so OpenRouter allows only 50 free requests a day for everyone together. Buying
                $10 of credits once raises that to 1,000 a day.
              </span>
            </p>
          )}
          <div className="mt-12 flex flex-wrap items-end gap-8">
            <label className="flex flex-col gap-4 text-[12px] font-medium">
              Free builds per person per day
              <input
                className="lm-input !h-32 w-[120px]"
                type="number"
                min={1}
                max={500}
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
                disabled={!!busy}
              />
            </label>
            {status.enabled ? (
              <>
                <button className="lm-btn lm-btn-outline !h-32" disabled={!!busy} onClick={() => save(true)}>
                  {busy === 'save' ? <Loader2 className="w-14 h-14 animate-spin" /> : <Check className="w-14 h-14" />} Save limit
                </button>
                <button className="lm-btn lm-btn-ghost !h-32" disabled={!!busy} onClick={() => save(false)}>
                  Turn off
                </button>
              </>
            ) : (
              <button className="lm-btn lm-btn-dark !h-32" disabled={!!busy} onClick={() => save(true)}>
                {busy === 'save' ? <Loader2 className="w-14 h-14 animate-spin" /> : <Gift className="w-14 h-14" />} Turn on Free AI
              </button>
            )}
            <button className="lm-btn lm-btn-ghost !h-32 !text-[var(--lm-danger-ink)]" disabled={!!busy} onClick={remove}>
              <Trash2 className="w-14 h-14" /> Remove key
            </button>
          </div>
          {status.models.length > 0 && (
            <p className="mt-10 text-[12px] leading-[18px] text-[var(--lm-ink-3)] [overflow-wrap:anywhere]">
              Free models in the rotation: {status.models.join(', ')}
            </p>
          )}
        </div>
      ) : (
        status && (
          <form
            className="mt-14"
            onSubmit={(e) => {
              e.preventDefault();
              connect();
            }}
          >
            <label htmlFor="free-ai-key" className="text-[13px] font-medium">
              Company OpenRouter key
            </label>
            <div className="mt-6 flex flex-col sm:flex-row gap-8">
              <input
                id="free-ai-key"
                className="lm-input flex-1 min-w-0 font-mono"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="sk-or-…"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                disabled={!ready || busy === 'connect'}
                aria-invalid={!!keyError}
              />
              <button type="submit" className="lm-btn lm-btn-dark" disabled={!ready || !!busy || !keyInput.trim()}>
                {busy === 'connect' ? <Loader2 className="w-14 h-14 animate-spin" /> : <Check className="w-14 h-14" />}{' '}
                {busy === 'connect' ? 'Checking…' : 'Save key'}
              </button>
            </div>
            {keyError && (
              <p role="alert" className="mt-6 text-[12px] text-[var(--lm-danger-ink)]">
                {keyError}
              </p>
            )}
            <p className="mt-6 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
              Create a key at{' '}
              <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noreferrer" className="underline">
                openrouter.ai
              </a>
              . {brand.shortName} checks it with OpenRouter, encrypts it, and never shows it again. Free models cost nothing; OpenRouter limits how many
              free requests the key gets per day (50 without credits, 1,000 after buying $10 of credits once).
            </p>
          </form>
        )
      )}
    </section>
  );
}
