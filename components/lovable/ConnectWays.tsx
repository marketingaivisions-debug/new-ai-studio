'use client';

import { brand } from '@/config/brand';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Loader2 } from 'lucide-react';
import { API_PROVIDERS, isHiddenProvider } from '@/lib/ai/api-providers';
import { PROVIDER_KEY_SHAPE, setStoredAnthropicKey, setStoredProviderKey, USER_ANTHROPIC_KEY_HEADER, USER_PROVIDER_KEYS_HEADER } from '@/lib/ai/client-keys';
import { KEY_HELP, KEY_PAGES, providerOfKey, startingModel } from '@/lib/ai/connect-keys';
import SubscriptionSettings from './SubscriptionSettings';
import { fitModelToAccess, rememberedModel, toClaudeCodeModel, type AiAccessInfo } from './useAiConfig';

/**
 * The ways to connect an AI in the connect step (ConnectAiGate.tsx), each as one or two plain steps. They use the
 * same routes as the cards on the AI page (More, AI), where people change or disconnect it later.
 */

interface WayProps {
  access: AiAccessInfo;
  /** Connected: the model to build with from now on */
  onConnected: (model: string) => void;
}

const planModel = (access: AiAccessInfo) => fitModelToAccess(access, toClaudeCodeModel(rememberedModel() || ''));

async function call(url: string, body: Record<string, unknown>) {
  try {
    const res = await fetch(url, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    return { ok: res.ok && !!data && data.success !== false, data, error: String(data?.error || 'Something went wrong. Try again.') };
  } catch {
    return { ok: false, data: null, error: `Couldn't reach ${brand.shortName}. Check your connection and try again.` };
  }
}

function Step({ n, title, children, muted }: { n: number; title: string; children?: React.ReactNode; muted?: boolean }) {
  return (
    <li className={`flex gap-14 transition-opacity ${muted ? 'opacity-60' : ''}`}>
      <span className="w-26 h-26 shrink-0 rounded-full border border-solid border-[var(--lm-line-2)] flex items-center justify-center text-[13px] font-semibold" aria-hidden>
        {n}
      </span>
      <div className="min-w-0 flex-1 pt-2">
        <div className="text-[15px] leading-[22px] font-medium">{title}</div>
        <div className="mt-10">{children}</div>
      </div>
    </li>
  );
}

function Problem({ text, onRetry, link }: { text: string; onRetry?: () => void; link?: string | null }) {
  return (
    <div role="alert" className="mt-18 rounded-12 border border-solid border-[var(--lm-warn-line)] bg-[var(--lm-warn-bg)] px-14 py-12 text-[13px] leading-[19px]">
      <p className="break-words">{text}</p>
      {(link || onRetry) && (
        <div className="mt-10 flex flex-wrap gap-8">
          {link && (
            <a href={link} target="_blank" rel="noopener noreferrer" className="lm-btn lm-btn-accent">
              <ExternalLink className="w-14 h-14" aria-hidden /> Check my account with Google
            </a>
          )}
          {onRetry && (
            <button type="button" className="lm-btn lm-btn-outline" onClick={onRetry}>
              {link ? 'I’ve done it, connect again' : 'Start again'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const Waiting = ({ children }: { children: React.ReactNode }) => (
  <p role="status" className="mt-18 flex items-center gap-8 text-[13px] text-[var(--lm-ink-2)]">
    <Loader2 className="w-14 h-14 animate-spin shrink-0" aria-hidden /> {children}
  </p>
);

const BIG = 'lm-btn lm-btn-accent !h-40 !px-18 !text-[14px]';

function OpenPage({ link, label, onOpen }: { link: string | null; label: string; onOpen: () => void }) {
  if (!link) {
    return (
      <button type="button" className={BIG} disabled>
        <Loader2 className="w-14 h-14 animate-spin" aria-hidden /> Getting your link…
      </button>
    );
  }
  return (
    <a href={link} target="_blank" rel="noopener noreferrer" className={BIG} onClick={onOpen}>
      <ExternalLink className="w-14 h-14" aria-hidden /> {label}
    </a>
  );
}

/** A box for the code from the sign-in page: pasting it is enough */
function CodeBox({ label, value, onChange, onSend, busy, disabled }: { label: string; value: string; onChange: (v: string) => void; onSend: (v: string) => void; busy: boolean; disabled: boolean }) {
  return (
    <form
      className="flex gap-8"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim() && !busy && !disabled) onSend(value.trim());
      }}
    >
      <input
        type="text"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        value={value}
        disabled={busy}
        placeholder={label}
        aria-label={label}
        className="lm-input !h-40 font-mono flex-1 min-w-0"
        onChange={(e) => onChange(e.target.value)}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text').trim();
          if (!text || value || disabled) return;
          e.preventDefault();
          onChange(text);
          onSend(text);
        }}
      />
      <button className="lm-btn lm-btn-dark !h-40 !px-16" disabled={!value.trim() || busy || disabled}>
        {busy ? <Loader2 className="w-14 h-14 animate-spin" aria-label="Connecting" /> : 'Connect'}
      </button>
    </form>
  );
}

/** Starts the sign-in as soon as the way is chosen, so its link is ready, and closes it when they go back */
function useSignIn<F extends { flowId: string }>(url: string, onAlready: () => void) {
  const [flow, setFlow] = useState<F | null>(null);
  const [error, setError] = useState('');
  // The sign-in closed without finishing: only "Start again" helps
  const [over, setOver] = useState(false);
  // A page of the provider's that solves the problem
  const [helpLink, setHelpLink] = useState<string | null>(null);
  const live = useRef(false);
  // A sign-in is open on the server, and closes when they leave
  const opened = useRef(false);
  const already = useRef(onAlready);
  already.current = onAlready;

  const start = useCallback(async () => {
    setError('');
    setOver(false);
    setHelpLink(null);
    setFlow(null);
    opened.current = true;
    const r = await call(url, { action: 'start' });
    if (!live.current) return;
    if (!r.ok) {
      setError(r.error);
      setOver(true);
    } else if (r.data.connected) {
      opened.current = false;
      already.current();
    } else setFlow(r.data as F);
  }, [url]);

  useEffect(() => {
    live.current = true;
    const t = setTimeout(() => void start(), 0);
    return () => {
      live.current = false;
      clearTimeout(t);
      if (opened.current) void call(url, { action: 'cancel' });
    };
  }, [start, url]);

  const fail = useCallback((text: string, ended: boolean, link: string | null = null) => {
    setError(text);
    setHelpLink(link);
    if (!ended) return;
    opened.current = false;
    setFlow(null);
    setOver(true);
  }, []);
  const finish = useCallback(() => {
    opened.current = false;
  }, []);
  return { flow, setFlow, error, setError, helpLink, over, start, fail, finish };
}

/** Asks every few seconds whether the person finished on the other page */
function usePoll(url: string, s: { flow: { flowId: string } | null; finish: () => void; fail: (text: string, ended: boolean, link?: string | null) => void }, onDone: () => void) {
  const done = useRef(onDone);
  done.current = onDone;
  const { finish, fail } = s;
  const flowId = s.flow?.flowId;
  useEffect(() => {
    if (!flowId) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      const r = await call(url, { action: 'poll', flowId });
      if (stop) return;
      const phase = r.data?.phase;
      if (r.ok && phase === 'connected') {
        finish();
        done.current();
        return;
      }
      // No answer at all (a lost connection): keep asking
      if (!r.data || (r.ok && (phase === 'waiting' || phase === 'checking'))) {
        timer = setTimeout(ask, 2500);
        return;
      }
      fail(r.ok ? r.data.message || 'The sign-in did not finish. Start again.' : r.error, true, r.data.helpLink ?? null);
    };
    timer = setTimeout(ask, 2500);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [url, flowId, finish, fail]);
}

// ---------------------------------------------------------------------------

export function PlanWay({ access, onConnected }: WayProps) {
  const done = () => onConnected(planModel(access));
  const s = useSignIn<{ flowId: string; link: string }>('/api/ai-plan', done);
  const [opened, setOpened] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async (value: string) => {
    if (!s.flow) return;
    setBusy(true);
    s.setError('');
    const r = await call('/api/ai-plan', { action: 'code', flowId: s.flow.flowId, code: value });
    setBusy(false);
    if (r.ok) {
      s.finish();
      return done();
    }
    setCode('');
    // Still open: they only pasted the wrong thing
    s.fail(r.error, !r.data?.open);
  };

  return (
    <>
      {!s.over && (
        <ol className="flex flex-col gap-22">
          <Step n={1} title="Sign in with your own account and approve">
            <OpenPage link={s.flow?.link ?? null} label="Open the sign-in page" onOpen={() => setOpened(true)} />
          </Step>
          <Step n={2} title="Copy the code it shows and paste it here" muted={!opened && !code}>
            <CodeBox label="Paste the code" value={code} onChange={setCode} onSend={send} busy={busy} disabled={!s.flow} />
          </Step>
        </ol>
      )}
      {busy && <Waiting>Connecting your plan…</Waiting>}
      {s.error && <Problem text={s.error} onRetry={s.over ? s.start : undefined} />}
    </>
  );
}

export function ChatGptWay({ onConnected }: WayProps) {
  const done = () => onConnected('codex/default');
  const s = useSignIn<{ flowId: string; link: string | null; code: string | null }>('/api/codex-plan', done);
  const [copied, setCopied] = useState(false);
  usePoll('/api/codex-plan', s, done);

  const code = s.flow?.code;
  const copy = () => {
    if (code) navigator.clipboard?.writeText(code).then(() => setCopied(true), () => {});
  };
  return (
    <>
      {!s.over && (
        <ol className="flex flex-col gap-22">
          <Step n={1} title="Copy this one-time code">
            {code ? (
              <button
                type="button"
                onClick={copy}
                aria-label={`Copy the code ${code}`}
                className="inline-flex items-center gap-12 rounded-12 border border-solid border-[var(--lm-line-2)] bg-[var(--lm-chip)] px-16 h-46"
              >
                <code className="text-[20px] font-semibold tracking-[0.12em]">{code}</code>
                {copied ? <Check className="w-16 h-16 text-[var(--lm-ok)]" aria-hidden /> : <Copy className="w-16 h-16 text-[var(--lm-ink-3)]" aria-hidden />}
                <span role="status" className="text-[13px] text-[var(--lm-ink-2)]">{copied ? 'Copied' : 'Copy'}</span>
              </button>
            ) : (
              <span className="block w-[200px] h-46 rounded-12 bg-[var(--lm-chip)] animate-pulse" />
            )}
          </Step>
          <Step n={2} title="Sign in to ChatGPT and enter the code">
            <OpenPage link={s.flow?.link ?? null} label="Open the ChatGPT page" onOpen={copy} />
            <p className="mt-10 text-[13px] leading-[19px] text-[var(--lm-ink-3)]">Code refused? In ChatGPT, open Settings, then Security, and turn on device code sign-in first.</p>
          </Step>
        </ol>
      )}
      {s.flow && <Waiting>Waiting for you to finish there. This page goes on by itself.</Waiting>}
      {s.error && <Problem text={s.error} onRetry={s.over ? s.start : undefined} />}
    </>
  );
}

export function GoogleWay({ onConnected }: WayProps) {
  const done = () => onConnected('antigravity/default');
  const s = useSignIn<{ flowId: string; link: string | null; codeSent: boolean }>('/api/antigravity-plan', done);
  const [opened, setOpened] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  usePoll('/api/antigravity-plan', s, done);

  const send = async (value: string) => {
    if (!s.flow) return;
    setBusy(true);
    s.setError('');
    const r = await call('/api/antigravity-plan', { action: 'code', flowId: s.flow.flowId, code: value });
    setBusy(false);
    if (r.ok) return s.setFlow((f) => f && { ...f, codeSent: true });
    setCode('');
    s.fail(r.error, r.data === null ? false : /no longer open/.test(r.error));
  };
  const again = () => {
    setCode('');
    setOpened(false);
    void s.start();
  };
  const connecting = busy || !!s.flow?.codeSent;

  return (
    <>
      {!s.over && (
        <ol className="flex flex-col gap-22">
          <Step n={1} title="Sign in with your Google account, personal or business">
            <OpenPage link={s.flow?.link ?? null} label="Open Google sign-in" onOpen={() => setOpened(true)} />
          </Step>
          <Step n={2} title="Copy the code Google shows and paste it here" muted={!opened && !code}>
            <CodeBox label="Paste the code or page address" value={code} onChange={setCode} onSend={send} busy={connecting} disabled={!s.flow} />
          </Step>
        </ol>
      )}
      {connecting && <Waiting>Connecting your Google account…</Waiting>}
      {s.error && <Problem text={s.error} link={s.helpLink} onRetry={s.over ? again : undefined} />}
      <p className="mt-18 text-[13px] leading-[19px] text-[var(--lm-ink-3)]">
        This connects through Google Antigravity. Use any Gmail or business Google account of your own: it doesn&apos;t have to be the email you
        log in here with. Google decides which accounts include it: school, nonprofit and some business accounts don&apos;t yet. It can&apos;t look at pictures.
      </p>
    </>
  );
}

// The ones most people have come first, as buttons; every other provider is behind "More"
const FIRST = ['openrouter', 'gemini', 'openai', 'groq'];
const place = (id: string) => (FIRST.includes(id) ? FIRST.indexOf(id) : FIRST.length);
export const KEY_CHOICES = [
  ...API_PROVIDERS.filter((p) => p.kind === 'cloud' && !isHiddenProvider(p))
    .map((p) => ({ id: p.id, label: p.label }))
    .sort((a, b) => place(a.id) - place(b.id)),
];
KEY_CHOICES.splice(3, 0, { id: 'anthropic', label: 'Anthropic' });
const COMMON = 6;

/**
 * Asks the provider for its models with this key, so most wrong keys are refused before they are saved.
 * Gives the model to start with, or why it can't be used.
 */
export async function checkProviderKey(provider: string, label: string, key: string): Promise<{ model: string } | { error: string }> {
  try {
    const res = await fetch('/api/ai-models', { cache: 'no-store', headers: { [USER_PROVIDER_KEYS_HEADER]: JSON.stringify({ [provider]: key }) } });
    const data = await res.json().catch(() => null);
    const group = (data?.providers as { id: string; models: { id: string }[]; error?: string }[] | undefined)?.find((p) => p.id === provider);
    const model = group && startingModel(group.models);
    return model ? { model } : { error: group?.error || data?.error || `${label} didn’t accept this key. Check it and try again.` };
  } catch {
    return { error: `Couldn't reach ${brand.shortName}. Check your connection and try again.` };
  }
}

export function KeyWay({ access, onConnected }: WayProps) {
  const [key, setKey] = useState('');
  const [provider, setProvider] = useState('openrouter');
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const label = KEY_CHOICES.find((c) => c.id === provider)?.label ?? 'The provider';
  const page = KEY_PAGES[provider];
  const shown = KEY_CHOICES.filter((c, i) => all || i < COMMON || c.id === provider);

  const type = (value: string) => {
    setKey(value);
    setError('');
    const guess = providerOfKey(value);
    if (guess) setProvider(guess);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const k = key.trim();
    if (!PROVIDER_KEY_SHAPE.test(k)) return setError('That doesn’t look like an API key. Copy it again, without spaces.');
    setBusy(true);
    setError('');
    try {
      if (provider === 'anthropic') {
        const res = await fetch('/api/verify-anthropic-key', { method: 'POST', headers: { [USER_ANTHROPIC_KEY_HEADER]: k } });
        const data = await res.json().catch(() => null);
        if (!data?.valid) return setError(data?.error || 'Anthropic didn’t accept this key. Check it and try again.');
        setStoredAnthropicKey(k);
        return onConnected(fitModelToAccess(access, planModel(access).replace(/^claude-code\//, 'anthropic/')));
      }
      const checked = await checkProviderKey(provider, label, k);
      if ('error' in checked) return setError(checked.error);
      setStoredProviderKey(provider, k);
      onConnected(checked.model);
    } catch {
      setError(`Couldn't reach ${brand.shortName}. Check your connection and try again.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="flex flex-col gap-16">
      <fieldset className="border-0 p-0 m-0 min-w-0">
        <legend className="text-[14px] font-medium mb-8 p-0">Where is your key from?</legend>
        <div className="flex flex-wrap gap-8">
          {shown.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={c.id === provider}
              onClick={() => {
                setProvider(c.id);
                setError('');
              }}
              className={`h-34 px-14 rounded-full border border-solid text-[13px] transition-colors ${
                c.id === provider
                  ? 'border-[var(--lm-ink)] bg-[var(--lm-ink)] text-[var(--lm-bg)] font-medium'
                  : 'border-[var(--lm-line-2)] text-[var(--lm-ink-2)] hover:border-[var(--lm-ink-3)] hover:text-[var(--lm-ink)]'
              }`}
            >
              {c.label}
            </button>
          ))}
          {!all && (
            <button type="button" className="h-34 px-10 text-[13px] text-[var(--lm-ink-3)] hover:text-[var(--lm-ink)]" onClick={() => setAll(true)}>
              More…
            </button>
          )}
        </div>
      </fieldset>
      <label className="block">
        <span className="block text-[14px] font-medium mb-8">Your {label} key</span>
        <input type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => type(e.target.value)} placeholder="Paste your API key" className="lm-input !h-42 font-mono" />
      </label>
      <div className="flex flex-wrap items-center gap-14">
        <button className={BIG} disabled={!key.trim() || busy}>
          {busy && <Loader2 className="w-14 h-14 animate-spin" aria-hidden />} {busy ? 'Checking your key…' : 'Connect'}
        </button>
        {page && (
          <a href={page} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-6 text-[13px] text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)]">
            Get a key from {label} <ExternalLink className="w-12 h-12" aria-hidden />
          </a>
        )}
      </div>
      {error && <Problem text={error} />}
      {KEY_HELP[provider] && <p className="text-[13px] leading-[19px] text-[var(--lm-ink-2)]">{KEY_HELP[provider]}</p>}
      <p className="text-[13px] leading-[19px] text-[var(--lm-ink-3)]">Saved only in this browser and used only for your builds. What you use is billed to your account there.</p>
    </form>
  );
}

/** AI Studio on the person's own computer: the plan connects there, in a terminal */
export function ComputerPlan({ access, onConnected, onCheck }: WayProps & { onCheck: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true);
    await onCheck();
    setBusy(false);
  };
  return (
    <div className="flex flex-col gap-14">
      <SubscriptionSettings model={planModel(access)} onModelChange={(m) => onConnected(fitModelToAccess(access, m))} onlyClaude />
      <button type="button" className={`${BIG} self-start`} disabled={busy} onClick={check}>
        {busy && <Loader2 className="w-14 h-14 animate-spin" aria-hidden />} I&apos;ve connected it
      </button>
    </div>
  );
}
