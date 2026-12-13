'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, KeyRound, RefreshCw, Terminal, UserCheck, UserX } from 'lucide-react';
import { appConfig } from '@/config/app.config';
import { authClient } from '@/lib/auth/browser';
import { authEnabled } from '@/lib/auth/config';
import ModelGrid from './ModelGrid';
import { ASSIGNED_ACCOUNT_MESSAGE, modelAllowed, needsAssignedAccount, useAiAccess } from './useAiConfig';

interface EngineStatus {
  installed: boolean;
  path: string | null;
  signedIn: boolean | null;
  detail: string;
  account?: { email: string | null; plan: string | null; method: string | null; usesApiKey: boolean };
}

type Status =
  | { allowed: false; reason: string }
  | { allowed: true; claudeCode: EngineStatus; codex: EngineStatus; linked?: boolean };

/** What the database says about the AI account signed in on this computer (see verify_ai_account). */
interface AccountCheck {
  assigned: string | null;
  verdict: 'ok' | 'mismatch' | 'taken';
}

const ENGINES = [
  {
    key: 'claudeCode' as const,
    name: 'AI plan',
    plan: 'a Pro, Max, Team or Enterprise plan',
    install: 'irm https://claude.ai/install.ps1 | iex',
    installMac: 'curl -fsSL https://claude.ai/install.sh | bash',
    login: 'claude auth login',
    models: [] as string[],
  },
  {
    key: 'codex' as const,
    name: 'Codex',
    plan: 'ChatGPT Plus, Pro, Business or Enterprise',
    install: 'npm install -g @openai/codex',
    installMac: 'npm install -g @openai/codex',
    login: 'codex login',
    models: ['codex/default'],
  },
];

export function useSubscriptionStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(false);
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/ai-subscriptions', { cache: 'no-store' });
      setStatus(await res.json());
    } catch {
      setStatus({ allowed: false, reason: 'Could not check this computer for your AI plan or Codex.' });
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);
  return { status, loading, refresh };
}

function Pill({ tone, children }: { tone: 'ok' | 'warn' | 'off'; children: React.ReactNode }) {
  const cls =
    tone === 'ok'
      ? 'bg-[#e8f6ee] text-[var(--lm-ok)]'
      : tone === 'warn'
        ? 'bg-[#fff4e0] text-[#a76200]'
        : 'bg-[var(--lm-chip)] text-[var(--lm-ink-3)]';
  return <span className={`inline-flex items-center h-24 px-10 rounded-full text-[12px] font-medium whitespace-nowrap ${cls}`}>{children}</span>;
}

function Cmd({ children }: { children: string }) {
  return (
    <code className="block font-mono text-[12px] bg-[var(--lm-chip)] rounded-8 px-10 py-6 mt-4 break-all select-all">{children}</code>
  );
}

export default function SubscriptionSettings({
  model,
  onModelChange,
  onlyClaude = false,
}: {
  model: string;
  onModelChange: (m: string) => void;
  /** Show only the AI plan (customers who must build with their own plan) */
  onlyClaude?: boolean;
}) {
  const { status, loading, refresh } = useSubscriptionStatus();
  const { access, reload: reloadAccess } = useAiAccess();
  // Checking this computer links its AI account, and with automatic linking on that can assign it: read the result
  useEffect(() => {
    if (status?.allowed && status.linked) reloadAccess();
  }, [status, reloadAccess]);
  const noAccountMessage = access?.auto_link_ai
    ? 'Sign in with your own AI account on this computer, then press Check again. The first AI account you connect becomes yours.'
    : ASSIGNED_ACCOUNT_MESSAGE;
  const isWindows = typeof navigator !== 'undefined' && /windows/i.test(navigator.userAgent);
  const engines = onlyClaude ? ENGINES.filter((e) => e.key === 'claudeCode') : ENGINES;

  // Is the account signed in on this computer the one an admin assigned (and nobody else's)?
  const [check, setCheck] = useState<AccountCheck | null>(null);
  const signedInEmail = status?.allowed && status.claudeCode.signedIn ? status.claudeCode.account?.email ?? null : null;
  useEffect(() => {
    const sb = authEnabled ? authClient() : null;
    if (!sb || !status?.allowed) {
      setCheck(null);
      return;
    }
    let alive = true;
    Promise.resolve(sb.rpc('verify_ai_account', { p_email: signedInEmail })).then(
      ({ data }) => alive && setCheck((data as AccountCheck) || null),
      () => alive && setCheck(null),
    );
    return () => {
      alive = false;
    };
  }, [status, signedInEmail]);

  return (
    <div className="lm-card p-20">
      <div className="flex items-start justify-between gap-12">
        <div className="flex items-center gap-12">
          <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">
            <KeyRound className="w-18 h-18" />
          </div>
          <div>
            <div className="text-[15px] font-semibold">{onlyClaude ? 'Connect your AI plan' : 'Use your subscription'}</div>
            <div className="text-[13px] text-[var(--lm-ink-2)]">
              {onlyClaude
                ? 'AI Studio builds with your own AI plan. It runs the official AI program on this computer, signed in with your own account.'
                : 'No API key needed. AI Studio runs the official program for your AI plan or Codex on this computer, signed in with your own plan.'}
            </div>
          </div>
        </div>
        <button
          onClick={refresh}
          className="shrink-0 inline-flex items-center gap-6 h-32 px-10 rounded-8 border border-[var(--lm-line)] text-[13px] hover:bg-[var(--lm-chip)]"
        >
          <RefreshCw className={`w-14 h-14 ${loading ? 'animate-spin' : ''}`} /> Check again
        </button>
      </div>

      {status && !status.allowed && (
        <div className="mt-16 text-[13px] text-[var(--lm-ink-2)] bg-[var(--lm-chip)] rounded-10 px-12 py-10">{status.reason}</div>
      )}

      {status?.allowed && (
        <div className="mt-16 flex flex-col gap-12">
          {engines.map((e) => {
            const s = status[e.key];
            const ready = s.installed && s.signedIn !== false;
            return (
              <div key={e.key} className="rounded-12 border border-[var(--lm-line)] p-14">
                <div className="flex items-center justify-between gap-12">
                  <div>
                    <div className="text-[14px] font-semibold flex items-center gap-6">
                      <Terminal className="w-14 h-14" /> {e.name}
                    </div>
                    <div className="text-[12px] text-[var(--lm-ink-3)] mt-2">Works with {e.plan}</div>
                  </div>
                  {!s.installed ? (
                    <Pill tone="off">Not installed</Pill>
                  ) : s.signedIn === false ? (
                    <Pill tone="warn">Not signed in</Pill>
                  ) : s.signedIn === null ? (
                    <Pill tone="warn">Installed</Pill>
                  ) : (
                    <Pill tone="ok">Signed in</Pill>
                  )}
                </div>

                {!s.installed && (
                  <div className="mt-10 text-[13px] text-[var(--lm-ink-2)]">
                    1. Install it in a terminal on this computer:
                    <Cmd>{isWindows ? e.install : e.installMac}</Cmd>
                    <div className="mt-8">2. Sign in with your own account:</div>
                    <Cmd>{e.login}</Cmd>
                    <div className="mt-8">3. Press Check again.</div>
                  </div>
                )}
                {s.installed && s.signedIn === false && (
                  <div className="mt-10 text-[13px] text-[var(--lm-ink-2)]">
                    Sign in by running this in a terminal on this computer, then press Check again:
                    <Cmd>{s.path && /\.exe$/i.test(s.path) ? `& '${s.path}' ${e.login.split(' ').slice(1).join(' ')}` : e.login}</Cmd>
                  </div>
                )}
                {s.installed && s.signedIn !== false && s.detail && (
                  <div className="mt-8 text-[12px] text-[var(--lm-ink-3)] whitespace-pre-wrap line-clamp-3">{s.detail}</div>
                )}
                {e.key === 'claudeCode' && s.installed && s.signedIn && status.linked && (
                  <div className="mt-6 text-[12px] text-[var(--lm-ok)]">Linked to your AI Studio account</div>
                )}

                {e.key === 'claudeCode' && needsAssignedAccount(access) && (
                  <div role="status" className="mt-10 rounded-10 border border-[#f0c48a] bg-[#fffaf0] px-12 py-10 text-[13px] text-[var(--lm-ink-2)]">
                    <div className="flex items-start gap-8">
                      <UserX className="w-16 h-16 text-[#a76200] shrink-0 mt-2" aria-hidden />
                      <span>{noAccountMessage}</span>
                    </div>
                  </div>
                )}
                {e.key === 'claudeCode' && check?.assigned && check.verdict === 'ok' && (
                  <div className="mt-8 flex items-center gap-6 text-[12px] text-[var(--lm-ink-2)]">
                    <UserCheck className="w-14 h-14 text-[var(--lm-ok)] shrink-0" aria-hidden />
                    <span>
                      <b className="font-medium text-[var(--lm-ink)]">{check.assigned}</b> is the AI account assigned to you.
                    </span>
                  </div>
                )}
                {e.key === 'claudeCode' && s.installed && check && check.verdict !== 'ok' && (
                  <div role="alert" className="mt-10 rounded-10 border border-[#f0c48a] bg-[#fffaf0] px-12 py-10 text-[13px] text-[var(--lm-ink-2)]">
                    <div className="flex items-start gap-8">
                      <AlertTriangle className="w-16 h-16 text-[#a76200] shrink-0 mt-2" aria-hidden />
                      <div className="min-w-0">
                        {check.verdict === 'mismatch' ? (
                          <>
                            The AI account assigned to you is <b className="text-[var(--lm-ink)]">{check.assigned}</b>
                            {signedInEmail ? (
                              <>
                                , but this computer is signed in as <b className="text-[var(--lm-ink)]">{signedInEmail}</b>
                              </>
                            ) : null}
                            . AI Studio won&apos;t build until you sign in with {check.assigned}. Run this, sign in with that account, then press
                            Check again:
                          </>
                        ) : (
                          <>
                            <b className="text-[var(--lm-ink)]">{signedInEmail}</b> is assigned to someone else in your workspace, and each AI
                            account can belong to one person. Sign in with your own account, then press Check again:
                          </>
                        )}
                        <Cmd>{s.path && /\.exe$/i.test(s.path) ? `& '${s.path}' auth login` : e.login}</Cmd>
                      </div>
                    </div>
                  </div>
                )}

                {e.key === 'claudeCode' ? (
                  <div className="mt-12">
                    <ModelGrid source="claude-code" value={model} onChange={onModelChange} disabled={!ready} />
                  </div>
                ) : !e.models.some((id) => modelAllowed(access, id)) ? (
                  <p className="mt-12 text-[13px] text-[var(--lm-ink-2)]">Your admin has turned off {e.name} for your account.</p>
                ) : (
                  <div className="mt-12 flex flex-wrap gap-8">
                    {e.models.filter((id) => modelAllowed(access, id)).map((id) => (
                      <button
                        key={id}
                        disabled={!ready}
                        onClick={() => onModelChange(id)}
                        className={`rounded-10 border px-12 py-8 text-[13px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                          id === model
                            ? 'border-[var(--lm-ink)] bg-white'
                            : 'border-[var(--lm-line)] hover:border-[var(--lm-line-2)] bg-[var(--lm-bg)]'
                        }`}
                      >
                        {id === model ? 'Using ' : 'Use '}
                        {appConfig.ai.modelDisplayNames[id] || id}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          <p className="text-[12px] text-[var(--lm-ink-3)]">
            Your login stays inside the official program on this computer. AI Studio never reads or stores it. It only links which AI
            account and plan are connected to your AI Studio account, so your admin can see you&apos;re set up. This only works on the
            computer AI Studio runs on, so nobody else can use your plan. Usage counts toward your plan&apos;s limits.
          </p>
        </div>
      )}
    </div>
  );
}
