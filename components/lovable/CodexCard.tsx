'use client';

import LearnButton from '@/components/lovable/guide/LearnButton';
import { brand } from '@/config/brand';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, Copy, ExternalLink, Loader2, LogOut, Terminal } from 'lucide-react';
import { DEFAULT_STUDIO_MODEL } from '@/config/app.config';
import { aiConnectionChanged, onAiConnectionChanged, onPlanSwitch } from './aiConnection';
import { modelAllowed, useAiAccess } from './useAiConfig';

const CODEX_MODEL = 'codex/default';

type CodexState = { installed: boolean; connected: boolean; taken: boolean; detail: string };
type Flow = { flowId: string; phase: string; link: string | null; code: string | null; message: string | null };

async function codexCall(method: 'GET' | 'POST', body?: Record<string, unknown>) {
  try {
    const res = await fetch('/api/codex-plan', {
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
 * Codex on the AI page, when AI plans connect on the AI Studio server: each person connects their own ChatGPT
 * account. Codex shows a page on OpenAI's site and a one-time code; they enter the code there with their own
 * account, and AI Studio notices when it's done. Shows nothing when Codex can't connect here.
 */
export default function CodexCard({ model, onModelChange }: { model: string; onModelChange: (m: string) => void }) {
  const { access } = useAiAccess();
  const [state, setState] = useState<CodexState | null>(null);
  const [hidden, setHidden] = useState(false);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [busy, setBusy] = useState<'start' | 'disconnect' | null>(null);
  const [error, setError] = useState('');
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    const r = await codexCall('GET');
    if (r.status === 404 || r.status === 400) return setHidden(true);
    if (r.ok) setState(r.data as CodexState);
  }, []);

  useEffect(() => {
    load();
    return () => {
      if (poll.current) clearInterval(poll.current);
    };
  }, [load]);

  useEffect(() => onAiConnectionChanged(load), [load]);

  // Switch account at the top of the page: this card opens a new ChatGPT sign-in, which replaces the one in use
  const card = useRef<HTMLDivElement>(null);
  const startRef = useRef<() => void>(() => {});
  const ready = !!state;
  useEffect(() => {
    if (!ready) return;
    return onPlanSwitch('chatgpt', (startSignIn) => {
      card.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (startSignIn) startRef.current();
    });
  }, [ready]);

  const stopPolling = () => {
    if (poll.current) clearInterval(poll.current);
    poll.current = null;
  };

  const start = async () => {
    setError('');
    setBusy('start');
    const r = await codexCall('POST', { action: 'start' });
    setBusy(null);
    if (!r.ok) return void setError(r.error);
    const f = r.data as Flow;
    setFlow(f);
    stopPolling();
    poll.current = setInterval(async () => {
      const p = await codexCall('POST', { action: 'poll', flowId: f.flowId });
      if (!p.ok) {
        stopPolling();
        setFlow(null);
        setError(p.error);
        load();
        return;
      }
      const now = p.data as Flow & Partial<CodexState>;
      if (now.phase === 'waiting') return;
      stopPolling();
      setFlow(null);
      if (now.phase === 'connected') {
        toast.success('Your ChatGPT account is connected to Codex.');
        load();
      } else setError(now.message || 'The sign-in did not finish. Start again.');
    }, 3000);
  };

  const cancel = async () => {
    stopPolling();
    setFlow(null);
    await codexCall('POST', { action: 'cancel' });
  };

  startRef.current = () => {
    if (!flow && !busy) void start();
  };

  const disconnect = async () => {
    setBusy('disconnect');
    const r = await codexCall('POST', { action: 'disconnect' });
    setBusy(null);
    if (!r.ok) return void toast.error(r.error);
    if (model === CODEX_MODEL) onModelChange(`claude-code/${DEFAULT_STUDIO_MODEL}`);
    toast.success('Codex disconnected.');
    aiConnectionChanged();
    load();
  };

  if (hidden || (access && !modelAllowed(access, CODEX_MODEL))) return null;

  const connected = !!state?.connected;
  const using = model === CODEX_MODEL;

  return (
    <div ref={card} className="lm-card p-20">
      <div className="flex items-start justify-between gap-12">
        <div className="flex items-start gap-12 min-w-0">
          <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">
            <Terminal className="w-18 h-18" aria-hidden />
          </div>
          <div className="min-w-0">
            <div className="text-[15px] font-semibold">Codex: your ChatGPT plan</div>
            <div className="text-[13px] text-[var(--lm-ink-2)] mt-2">
              Build with your own ChatGPT Plus, Pro, Business or Enterprise account. You sign in on OpenAI&apos;s own page, and only your
              builds use it.
            </div>
            <LearnButton guide="codex" className="mt-10" />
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
          <span>This ChatGPT account is already connected to another {brand.shortName} account. Disconnect it, then connect your own.</span>
        </p>
      )}

      {flow?.link && flow.code && (
        <div className="mt-14 rounded-12 border border-[var(--lm-line)] p-14 text-[13px]">
          <div className="font-medium">1. Open OpenAI&apos;s sign-in page and sign in with your own ChatGPT account</div>
          <a href={flow.link} target="_blank" rel="noreferrer" className="lm-btn lm-btn-outline !h-32 mt-8 inline-flex">
            <ExternalLink className="w-14 h-14" /> Open sign-in page
          </a>
          <div className="font-medium mt-14">2. Enter this code there</div>
          <div className="mt-8 flex items-center gap-8">
            <code className="text-[20px] font-semibold tracking-[0.12em] px-12 py-6 rounded-10 bg-[var(--lm-chip)]">{flow.code}</code>
            <button
              type="button"
              className="lm-btn lm-btn-ghost !h-32"
              onClick={() => navigator.clipboard?.writeText(flow.code || '').then(() => toast.success('Code copied.'), () => {})}
            >
              <Copy className="w-14 h-14" /> Copy
            </button>
          </div>
          <p className="mt-12 flex items-center gap-8 text-[12px] text-[var(--lm-ink-3)]">
            <Loader2 className="w-14 h-14 animate-spin" aria-hidden /> Waiting for you to finish on OpenAI&apos;s page… The code expires in 15
            minutes.
          </p>
          <button type="button" className="lm-btn lm-btn-ghost !h-30 mt-8" onClick={cancel}>
            Cancel
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-12 text-[13px] text-[var(--lm-danger-ink)]">
          {error}
        </p>
      )}

      {state?.installed && !flow && (
        <div className="mt-14 flex flex-wrap gap-8">
          {connected ? (
            <>
              <button
                type="button"
                className={`lm-btn ${using ? 'lm-btn-ghost' : 'lm-btn-primary'} !h-32`}
                disabled={using}
                onClick={() => onModelChange(CODEX_MODEL)}
              >
                {using ? 'In use' : 'Use Codex'}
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
            <button type="button" className="lm-btn lm-btn-primary !h-32" disabled={!!busy} onClick={start}>
              {busy === 'start' ? <Loader2 className="w-14 h-14 animate-spin" /> : null} Connect your ChatGPT account
            </button>
          )}
        </div>
      )}

      {state?.installed && !connected && !flow && (
        <p className="mt-10 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
          First turn on device code sign-in in ChatGPT (Settings, then Security). Your sign-in stays inside the official Codex program, in a
          private folder on the {brand.shortName} server that only your builds use. Each ChatGPT account can be connected to one {brand.shortName} account.
          Usage counts toward your ChatGPT plan&apos;s limits.
        </p>
      )}
    </div>
  );
}
