'use client';

import LearnButton from '@/components/lovable/guide/LearnButton';
import { brand } from '@/config/brand';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, ExternalLink, Loader2, LogOut, Orbit, RefreshCw } from 'lucide-react';
import { DEFAULT_STUDIO_MODEL } from '@/config/app.config';
import { aiConnectionChanged, onAiConnectionChanged, onPlanSwitch } from './aiConnection';
import { modelAllowed, useAiAccess } from './useAiConfig';

const AGY_MODEL = 'antigravity/default';

type AgyState = { installed: boolean; connected: boolean; taken: boolean; detail: string; account?: string | null };
type Flow = { flowId: string; phase: string; link: string | null; codeSent: boolean; message: string | null; helpLink?: string | null };

async function agyCall(method: 'GET' | 'POST', body?: Record<string, unknown>) {
  try {
    const res = await fetch('/api/antigravity-plan', {
      method,
      cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok && !!data?.success, status: res.status, data, error: String(data?.error || 'Something went wrong. Try again.') };
  } catch {
    return { ok: false, status: 0, data: null, error: `Couldn't reach ${brand.shortName}. Check your connection and try again.` };
  }
}

/**
 * Google Antigravity on the AI page, when AI plans connect on the AI Studio server: each person connects their own
 * Google account. They sign in on Google's own page, and paste back the code Google shows them. Shows nothing when
 * Antigravity can't connect here.
 */
export default function AntigravityCard({ model, onModelChange }: { model: string; onModelChange: (m: string) => void }) {
  const { access } = useAiAccess();
  const [state, setState] = useState<AgyState | null>(null);
  const [hidden, setHidden] = useState(false);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'start' | 'switch' | 'code' | 'disconnect' | null>(null);
  const [error, setError] = useState('');
  const [helpLink, setHelpLink] = useState<string | null>(null);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);
  const card = useRef<HTMLDivElement>(null);
  // Signing in with a different Google account while one is connected
  const [switching, setSwitching] = useState(false);

  const load = useCallback(async () => {
    const r = await agyCall('GET');
    if (r.status === 404 || r.status === 400) return setHidden(true);
    if (r.ok) setState(r.data as AgyState);
  }, []);

  const stopPolling = () => {
    if (poll.current) clearInterval(poll.current);
    poll.current = null;
  };

  useEffect(() => {
    load();
    return stopPolling;
  }, [load]);
  useEffect(() => onAiConnectionChanged(load), [load]);

  // Sent here from the chat when the Google account's limit was reached, or by Switch account at the top of the page
  const ready = !!state;
  const startRef = useRef<(action: 'start' | 'switch') => void>(() => {});
  const connectedNow = !!state?.connected;
  useEffect(() => {
    if (!ready) return;
    return onPlanSwitch('google', (startSignIn) => {
      card.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (startSignIn) startRef.current(connectedNow ? 'switch' : 'start');
    });
  }, [ready, connectedNow]);

  const watch = (flowId: string) => {
    stopPolling();
    poll.current = setInterval(async () => {
      const p = await agyCall('POST', { action: 'poll', flowId });
      if (!p.ok) {
        stopPolling();
        setFlow(null);
        setSwitching(false);
        setError(p.error);
        load();
        return;
      }
      const now = p.data as Flow;
      if (now.phase === 'waiting' || now.phase === 'checking') return setFlow(now);
      stopPolling();
      setFlow(null);
      setSwitching(false);
      setCode('');
      if (now.phase === 'connected') {
        toast.success(
          (now as Flow & { moved?: boolean }).moved
            ? `Your Google account is connected here. It was disconnected from the other ${brand.shortName} account that had it.`
            : 'Your Google account is connected to Antigravity.',
        );
      } else {
        setError(now.message || 'The sign-in did not finish. Start again.');
        setHelpLink(now.helpLink ?? null);
      }
      load();
    }, 3000);
  };

  const start = async (action: 'start' | 'switch') => {
    setError('');
    setHelpLink(null);
    setCode('');
    setBusy(action);
    const r = await agyCall('POST', { action });
    setBusy(null);
    if (!r.ok) {
      setError(r.error);
      return void load();
    }
    setSwitching(action === 'switch');
    const f = r.data as Flow;
    setFlow(f);
    watch(f.flowId);
  };

  startRef.current = (action) => {
    if (!flow && !busy) void start(action);
  };

  const sendCode = async () => {
    if (!flow) return;
    setError('');
    setBusy('code');
    const r = await agyCall('POST', { action: 'code', flowId: flow.flowId, code: code.trim() });
    setBusy(null);
    if (!r.ok) return void setError(r.error);
    setFlow(r.data as Flow);
  };

  const cancel = async () => {
    stopPolling();
    setFlow(null);
    setCode('');
    setSwitching(false);
    await agyCall('POST', { action: 'cancel' });
    // After a cancelled switch, the earlier account is back
    load();
  };

  const disconnect = async () => {
    setBusy('disconnect');
    const r = await agyCall('POST', { action: 'disconnect' });
    setBusy(null);
    if (!r.ok) return void toast.error(r.error);
    if (model === AGY_MODEL) onModelChange(`claude-code/${DEFAULT_STUDIO_MODEL}`);
    toast.success('Antigravity disconnected.');
    aiConnectionChanged();
    load();
  };

  if (hidden || (access && !modelAllowed(access, AGY_MODEL))) return null;

  const connected = !!state?.connected;
  const using = model === AGY_MODEL;

  return (
    <div ref={card} className="lm-card p-20">
      <div className="flex items-start justify-between gap-12">
        <div className="flex items-start gap-12 min-w-0">
          <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">
            <Orbit className="w-18 h-18" aria-hidden />
          </div>
          <div className="min-w-0">
            <div className="text-[15px] font-semibold">Google Antigravity: your Google account</div>
            <div className="text-[13px] text-[var(--lm-ink-2)] mt-2">
              Build with your own Google account: free, or more with Google AI Pro or Ultra. It can be any
              Gmail or business Google account of yours, not only the email you log in to {brand.shortName} with. Only your builds use it.
            </div>
            <LearnButton guide="antigravity" className="mt-10" />
          </div>
        </div>
        {state && (
          <span
            className={`shrink-0 inline-flex items-center h-22 px-8 rounded-full text-[12px] font-medium ${
              connected ? 'bg-[var(--lm-ok-bg)] text-[var(--lm-ok-ink)]' : 'bg-[var(--lm-chip)] text-[var(--lm-ink-2)]'
            }`}
          >
            {connected ? 'Connected' : state.installed ? 'Not connected' : 'Not available'}
          </span>
        )}
      </div>

      {!state && (
        <p className="mt-12 flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)]">
          <Loader2 className="w-14 h-14 animate-spin" aria-hidden /> Checking…
        </p>
      )}

      {state && !state.installed && <p className="mt-12 text-[13px] text-[var(--lm-ink-2)]">{state.detail}</p>}

      {state?.taken && (
        <p role="alert" className="mt-12 flex gap-6 text-[13px] leading-[19px] text-[var(--lm-warn-ink)]">
          <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
          <span>This Google account is now connected to another {brand.shortName} account. To use it here again, disconnect it below, then connect it again.</span>
        </p>
      )}

      {flow?.link && (
        <div className="mt-14 rounded-12 border border-[var(--lm-line)] p-14 text-[13px]">
          <div className="font-medium">{switching
              ? '1. Open Google’s sign-in page and choose “Use another account”'
              : '1. Open Google’s sign-in page and sign in with your own Google account'}
          </div>
          {switching && <p className="mt-4 text-[var(--lm-ink-2)]">Your current account stays connected if you cancel.</p>}
          <a href={flow.link} target="_blank" rel="noreferrer" className="lm-btn lm-btn-outline !h-32 mt-8 inline-flex">
            <ExternalLink className="w-14 h-14" /> Open Google sign-in
          </a>
          <div className="font-medium mt-14">2. Google then shows a code (or opens a page on antigravity.google). Paste the code, or that page’s whole address, here</div>
          <form
            className="mt-8 flex flex-wrap items-center gap-8"
            onSubmit={(e) => {
              e.preventDefault();
              void sendCode();
            }}
          >
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              disabled={flow.codeSent}
              placeholder="Paste the code or address from Google"
              aria-label="Code from Google"
              autoComplete="off"
              spellCheck={false}
              className="lm-input !h-32 flex-1 min-w-[220px] font-mono text-[13px]"
            />
            <button type="submit" className="lm-btn lm-btn-primary !h-32" disabled={!code.trim() || flow.codeSent || busy === 'code'}>
              {busy === 'code' ? <Loader2 className="w-14 h-14 animate-spin" /> : null} Connect
            </button>
          </form>
          {flow.codeSent && (
            <p className="mt-12 flex items-center gap-8 text-[12px] text-[var(--lm-ink-3)]">
              <Loader2 className="w-14 h-14 animate-spin" aria-hidden /> Finishing the sign-in…
            </p>
          )}
          <button type="button" className="lm-btn lm-btn-ghost !h-30 mt-8" onClick={cancel}>
            {switching ? 'Keep my current account' : 'Cancel'}
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-12 text-[13px] text-[var(--lm-danger-ink)]">
          {error}
        </p>
      )}
      {error && helpLink && (
        <a href={helpLink} target="_blank" rel="noopener noreferrer" className="lm-btn lm-btn-accent !h-32 mt-10 inline-flex w-fit">
          <ExternalLink className="w-14 h-14" aria-hidden /> Check my account with Google
        </a>
      )}

      {connected && !flow && state?.account && <p className="mt-12 text-[13px] text-[var(--lm-ink-2)]">Connected account: {state.account}</p>}

      {state?.installed && !flow && (
        <div className="mt-14 flex flex-wrap gap-8">
          {connected ? (
            <>
              <button
                type="button"
                className={`lm-btn ${using ? 'lm-btn-ghost' : 'lm-btn-primary'} !h-32`}
                disabled={using}
                onClick={() => onModelChange(AGY_MODEL)}
              >
                {using ? 'In use' : 'Use Antigravity'}
              </button>
              <button type="button" className="lm-btn lm-btn-outline !h-32" disabled={!!busy} onClick={() => start('switch')}>
                {busy === 'switch' ? <Loader2 className="w-14 h-14 animate-spin" /> : <RefreshCw className="w-14 h-14" />} Use a different Google account
              </button>
              <button type="button" className="lm-btn lm-btn-ghost !h-32" disabled={!!busy} onClick={disconnect}>
                {busy === 'disconnect' ? <Loader2 className="w-14 h-14 animate-spin" /> : <LogOut className="w-14 h-14" />} Disconnect
              </button>
            </>
          ) : state.taken ? (
            <button type="button" className="lm-btn lm-btn-outline !h-32" disabled={!!busy} onClick={disconnect}>
              <LogOut className="w-14 h-14" /> Disconnect
            </button>
          ) : (
            <button type="button" className="lm-btn lm-btn-primary !h-32" disabled={!!busy} onClick={() => start('start')}>
              {busy === 'start' ? <Loader2 className="w-14 h-14 animate-spin" /> : null} {helpLink ? 'I’ve done it, connect again' : 'Connect your Google account'}
            </button>
          )}
        </div>
      )}

      {state?.installed && !connected && !flow && (
        <p className="mt-10 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
          Google decides which accounts include Antigravity: Gmail and most business (Google Workspace) accounts do; school, nonprofit and
          reseller-billed ones don&apos;t yet. Your sign-in stays inside
          Google&apos;s official Antigravity program, in a private folder on the {brand.shortName} server that only your builds use. Each Google account
          works in one {brand.shortName} account at a time: connecting it here moves it here. Usage counts toward your Google plan&apos;s limits. Antigravity can&apos;t look at pictures.
        </p>
      )}
    </div>
  );
}
