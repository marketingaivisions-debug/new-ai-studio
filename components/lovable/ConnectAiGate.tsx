'use client';

import { brand } from '@/config/brand';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { ArrowLeft, Check, ChevronDown, ChevronRight, Gift, KeyRound, Loader2, LogOut, MessageCircle, Orbit, Sparkles } from 'lucide-react';
import { onAnthropicKeyChange } from '@/lib/ai/client-keys';
import { FREE_MODEL_ID } from '@/lib/ai/free-ai';
import { COMPANY_AI_BY, COMPANY_AI_CAN, COMPANY_AI_NAME, COMPANY_MODEL_ID } from '@/lib/ai/company-ai';
import { authClient, signOut } from '@/lib/auth/browser';
import { authEnabled, isPublicPath } from '@/lib/auth/config';
import { planOver } from '@/lib/plans';
import { LogoMark } from './Logo';
import { AI_CONNECTION_EVENT, chooseCompany, chooseFree, findConnection, hasOwnKey, lastReady, READY_FOR_MS, rememberReady, switchModel, type Connection, type ConnectOption } from './aiConnection';
import { ChatGptWay, ComputerPlan, GoogleWay, KEY_CHOICES, KeyWay, PlanWay } from './ConnectWays';
import { companyUsageText, freeUsageText, loadAiAccess, useCompanyAi, useFreeAi, type AiAccessInfo } from './useAiConfig';

/**
 * The connect step. A new customer picks the AI they build with before they can use AI Studio: AI Studio's own AI
 * (one click, when it's on), or their own (a plan, ChatGPT, Google, or an API key). It covers every page until one is connected, and
 * comes back if they disconnect their last one. Admins go straight in. When the check itself fails nobody is kept
 * out: the server still refuses to build without an AI.
 */

type Stage = 'open' | 'checking' | 'locked' | 'done';

/** Pages that stay open without an AI: getting help, their own account, and their plan */
const alwaysOpen = (path: string) => isPublicPath(path) || path.startsWith('/help') || path.startsWith('/account') || path.startsWith('/billing');

export default function ConnectAiGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/';
  const skip = !authEnabled || alwaysOpen(pathname);
  const [stage, setStageNow] = useState<Stage>('open');
  const stageRef = useRef<Stage>('open');
  const setStage = useCallback((s: Stage) => {
    stageRef.current = s;
    setStageNow(s);
  }, []);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [who, setWho] = useState<{ uid: string; access: AiAccessInfo } | null>(null);
  // Only the newest look counts
  const run = useRef(0);

  const look = useCallback(
    async (again: boolean) => {
      const mine = ++run.current;
      const old = () => mine !== run.current;
      const session = (await authClient()?.auth.getSession())?.data.session;
      const uid = session?.user.id;
      if (!uid || old()) return;
      const seen = lastReady(uid);
      if (!again && seen && Date.now() - seen < READY_FOR_MS) return setStage('open');
      const access = await loadAiAccess(again);
      if (old()) return;
      // Admins build with the company's AI. With AI paused or a trial over, connecting wouldn't help: the app explains.
      if (!access || access.role !== 'customer' || access.ai_paused || access.trial?.blocked) return setStage('open');
      // Without a plan they choose one first (PlanPopup.tsx)
      if (access.plan && planOver(access.plan)) return setStage('open');
      setWho({ uid, access });
      if (!seen && stageRef.current === 'open') setStage('checking');
      const found = await findConnection(access, uid);
      if (old()) return;
      if (found.connected !== null) rememberReady(uid, found.connected);
      setConnection(found);
      setStage(found.connected === false ? 'locked' : 'open');
    },
    [setStage],
  );

  useEffect(() => {
    if (skip) {
      run.current++;
      setStage('open');
      return;
    }
    void look(false);
    const again = () => {
      if (stageRef.current !== 'done') void look(true);
    };
    window.addEventListener(AI_CONNECTION_EVENT, again);
    // A key added or removed, here or in another tab
    let had = hasOwnKey();
    const offKeys = onAnthropicKeyChange(() => {
      const has = hasOwnKey();
      if (has !== had) again();
      had = has;
    });
    return () => {
      window.removeEventListener(AI_CONNECTION_EVENT, again);
      offKeys();
    };
  }, [skip, look, setStage]);

  const covering = !skip && stage !== 'open';
  useEffect(() => {
    if (!covering) return;
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
    };
  }, [covering]);

  const connected = (model: string) => {
    if (!who) return;
    run.current++;
    rememberReady(who.uid, true);
    void loadAiAccess(true);
    switchModel(model);
    setStage('done');
    setTimeout(() => stageRef.current === 'done' && setStage('open'), 1400);
  };

  return (
    <>
      {/* Nothing behind the step can be clicked, tabbed to or read out while it is up */}
      <div className="contents" inert={covering}>
        {children}
      </div>
      {covering && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={stage === 'done' ? 'Ready' : 'Choose your AI'}
          className="fixed inset-0 z-[1000] overflow-y-auto lm-scroll bg-[var(--lm-bg)] text-[var(--lm-ink)] lm-fade-in"
        >
          <div className="min-h-full flex flex-col items-center justify-center px-16 py-32">
            {stage === 'checking' && (
              <div role="status" className="flex flex-col items-center gap-16 text-[14px] text-[var(--lm-ink-2)]">
                <LogoMark size={44} />
                <span className="flex items-center gap-8">
                  <Loader2 className="w-14 h-14 animate-spin" aria-hidden /> Getting {brand.shortName} ready…
                </span>
              </div>
            )}
            {stage === 'done' && (
              <div role="status" className="flex flex-col items-center text-center lm-pop-in">
                <span className="w-56 h-56 rounded-full bg-[var(--lm-ok-bg)] text-[var(--lm-ok)] flex items-center justify-center">
                  <Check className="w-28 h-28" aria-hidden />
                </span>
                <h1 className="mt-18 text-[24px] font-semibold tracking-tight">You&apos;re ready</h1>
                <p className="mt-6 text-[15px] text-[var(--lm-ink-2)]">Opening {brand.shortName}…</p>
              </div>
            )}
            {stage === 'locked' && who && connection && (
              <Chooser uid={who.uid} access={who.access} connection={connection} onConnected={connected} onCheck={() => look(true)} />
            )}
          </div>
        </div>
      )}
    </>
  );
}

const ROWS: Record<ConnectOption, { title: string; text: string; icon: typeof KeyRound }> = {
  company: { title: 'Use free AI', text: 'Ready now. No account or key needed.', icon: Gift },
  plan: { title: 'Anthropic plan', text: 'Pro, Max, Team or Enterprise', icon: Sparkles },
  chatgpt: { title: 'ChatGPT plan', text: 'Plus, Pro, Business or Enterprise', icon: MessageCircle },
  google: { title: 'Google Antigravity', text: 'Your Gmail or business Google account', icon: Orbit },
  key: { title: 'API key', text: `Google AI Studio (Gemini), OpenRouter, OpenAI and ${KEY_CHOICES.length - 3} more`, icon: KeyRound },
  free: { title: 'Start free', text: 'Free AI models, no account or key needed', icon: Gift },
};

function Chooser({
  uid,
  access,
  connection,
  onConnected,
  onCheck,
}: {
  uid: string;
  access: AiAccessInfo;
  connection: Connection;
  onConnected: (model: string) => void;
  onCheck: () => Promise<void>;
}) {
  const [way, setWay] = useState<ConnectOption | null>(null);
  // AI Studio's own AI comes first; the ways to bring your own open on request
  const ready = connection.options.find((o) => o === 'company') ?? connection.options.find((o) => o === 'free');
  const own = connection.options.filter((o) => o !== 'company' && o !== 'free');
  const [showOwn, setShowOwn] = useState(!ready);
  const planName = access.plan?.name;
  const { free } = useFreeAi();
  const { company } = useCompanyAi();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [way]);

  const pick = (o: ConnectOption) => {
    if (o === 'company') {
      chooseCompany(uid);
      return onConnected(COMPANY_MODEL_ID);
    }
    if (o !== 'free') return setWay(o);
    chooseFree(uid);
    onConnected(FREE_MODEL_ID);
  };
  const props = { access, onConnected };

  return (
    <div className="w-full max-w-[460px]">
      {way === null ? (
        <div key="list" className="lm-pop-in">
          <div className="flex flex-col items-center text-center">
            <LogoMark size={44} />
            <h1 ref={heading} tabIndex={-1} className="mt-18 text-[26px] leading-[32px] font-semibold tracking-tight !outline-none">
              {ready ? 'Choose the AI that builds for you' : 'Connect your AI to start'}
            </h1>
            <p className="mt-8 text-[15px] leading-[22px] text-[var(--lm-ink-2)]">
              {ready ? 'You can change this at any time.' : `${brand.shortName} builds with your own AI account. Pick any one you have. You can add more later.`}
            </p>
          </div>
          {ready && (
            <button
              type="button"
              onClick={() => pick(ready)}
              className="mt-24 w-full flex items-start gap-14 text-left rounded-16 border-2 border-solid border-[var(--lm-brand)] bg-[var(--lm-surface)] p-18 hover:bg-[var(--lm-chip)] transition-colors"
            >
              <span className="w-42 h-42 shrink-0 rounded-12 bg-[var(--lm-chip)] flex items-center justify-center">
                <Gift className="w-20 h-20" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-8 gap-y-4">
                  <span className="text-[17px] font-semibold">{ready === 'company' ? COMPANY_AI_NAME : 'Free AI'}</span>
                  <span className="h-20 px-8 rounded-full lm-badge inline-flex items-center text-[12px] font-medium">{planName ? 'In your plan' : 'Free'}</span>
                </span>
                {ready === 'company' && <span className="block mt-2 text-[13px] text-[var(--lm-ink-2)]">{COMPANY_AI_BY}</span>}
                {ready === 'company' && (
                  <span className="mt-12 flex flex-col gap-6 text-[14px] leading-[20px]">
                    {COMPANY_AI_CAN.map((x) => (
                      <span key={x} className="flex items-start gap-8">
                        <Check className="w-14 h-14 mt-3 shrink-0 text-[var(--lm-brand)]" aria-hidden /> {x}
                      </span>
                    ))}
                  </span>
                )}
                <span className="mt-14 h-36 px-14 w-fit rounded-10 bg-[var(--lm-ink)] text-[var(--lm-on-ink)] inline-flex items-center gap-6 text-[14px] font-medium">
                  {planName ? 'Start building' : 'Use free AI'} <ChevronRight className="w-14 h-14" aria-hidden />
                </span>
                <span className="block mt-10 text-[12px] leading-[17px] text-[var(--lm-ink-3)]">
                  No account or key needed. {ready === 'company' ? companyUsageText(company) : free ? freeUsageText(free) : ''}
                </span>
              </span>
            </button>
          )}
          {ready && own.length > 0 && (
            <button type="button" className="lm-btn lm-btn-ghost w-full mt-14" aria-expanded={showOwn} onClick={() => setShowOwn(!showOwn)}>
              Use my own AI instead <ChevronDown className={`w-14 h-14 transition-transform ${showOwn ? 'rotate-180' : ''}`} aria-hidden />
            </button>
          )}
          <ul className={`flex-col gap-10 ${showOwn ? 'flex' : 'hidden'} ${ready ? 'mt-10' : 'mt-24'}`}>
            {own.map((o) => {
              const { title, text, icon: Icon } = ROWS[o];
              return (
                <li key={o}>
                  <button
                    type="button"
                    onClick={() => pick(o)}
                    className="group w-full flex items-center gap-14 text-left rounded-14 border border-solid border-[var(--lm-line-2)] bg-[var(--lm-surface)] px-16 py-14 hover:border-[var(--lm-ink-3)] hover:bg-[var(--lm-chip)] transition-colors"
                  >
                    <span className="w-38 h-38 shrink-0 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center">
                      <Icon className="w-18 h-18" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-semibold">{title}</span>
                      <span className="block mt-2 text-[13px] leading-[18px] text-[var(--lm-ink-2)]">{text}</span>
                    </span>
                    <ChevronRight className="w-18 h-18 shrink-0 text-[var(--lm-ink-3)]" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <div key={way} className="lm-pop-in">
          <button type="button" className="lm-btn lm-btn-ghost !px-0 hover:!bg-transparent" onClick={() => setWay(null)}>
            <ArrowLeft className="w-14 h-14" aria-hidden /> Other ways to connect
          </button>
          <h1 ref={heading} tabIndex={-1} className="mt-12 text-[24px] leading-[30px] font-semibold tracking-tight !outline-none">
            {way === 'key' ? 'Add your API key' : `Connect your ${ROWS[way].title}`}
          </h1>
          <div className="mt-20">
            {way === 'plan' && (connection.onComputer ? <ComputerPlan {...props} onCheck={onCheck} /> : <PlanWay {...props} />)}
            {way === 'chatgpt' && <ChatGptWay {...props} />}
            {way === 'google' && <GoogleWay {...props} />}
            {way === 'key' && <KeyWay {...props} />}
          </div>
        </div>
      )}
      <div className="mt-28 flex flex-col items-center gap-6 text-center text-[13px] text-[var(--lm-ink-3)]">
        {way !== 'key' && showOwn && <span>You sign in on the official page. {brand.shortName} never sees your password.</span>}
        <button type="button" className="lm-btn lm-btn-ghost" onClick={() => void signOut()}>
          <LogOut className="w-14 h-14" aria-hidden /> Log out
        </button>
      </div>
    </div>
  );
}
