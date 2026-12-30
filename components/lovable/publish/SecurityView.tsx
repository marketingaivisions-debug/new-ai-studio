'use client';

import LearnButton from '@/components/lovable/guide/LearnButton';
import { Loader2, RefreshCw, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react';
import type { usePublishCheck } from '@/lib/cloud/publish-check';
import type { SecurityFinding } from '@/lib/cloud/security-scan';
import { ViewHeader } from './parts';

const askAll = (list: SecurityFinding[]) => `Fix these security problems in my app, and keep everything else as it is:\n\n${list.map((f, i) => `${i + 1}. ${f.fix}`).join('\n')}`;

/** What the security check found, and one click to have the AI fix it */
export default function SecurityView({ check, hasPreview, onBack, onAsk }: { check: ReturnType<typeof usePublishCheck>; hasPreview: boolean; onBack: () => void; onAsk: (text: string) => void }) {
  const { findings, checking, error, databaseUnchecked, again } = check;
  return (
    <>
      <ViewHeader
        title="Security findings"
        onBack={onBack}
        right={
          hasPreview && (
            <button type="button" className="lm-btn lm-btn-ghost !h-28 !px-8 !text-[12px]" onClick={again} disabled={checking}>
              {checking ? <Loader2 className="w-13 h-13 animate-spin" /> : <RefreshCw className="w-13 h-13" />} Check again
            </button>
          )
        }
      />
      <div>
        <p className="mb-10 text-[12px] leading-[18px] text-[var(--lm-ink-2)]">See problems before your visitors do. Fix the red ones first, then publish.</p>
        <LearnButton guide="security" />
      </div>
      {!hasPreview ? (
        <p className="text-[13px] leading-[19px] text-[var(--lm-ink-2)]">Open your app’s preview first. The check reads your app’s code there.</p>
      ) : error ? (
        <p role="alert" className="text-[13px] leading-[19px] text-[var(--lm-danger-ink)]">
          The check didn’t finish. {error}
        </p>
      ) : !findings ? (
        <p role="status" className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-2)]">
          <Loader2 className="w-14 h-14 animate-spin" /> Reading your app’s code…
        </p>
      ) : findings.length === 0 ? (
        <div className="flex gap-10 rounded-14 border border-[var(--lm-ok-line)] bg-[var(--lm-ok-bg)] p-12 text-[13px] leading-[19px] text-[var(--lm-ok-ink)]">
          <ShieldCheck className="w-16 h-16 shrink-0 mt-2" aria-hidden />
          <span>No problems found.</span>
        </div>
      ) : (
        <>
          <ul className="flex flex-col gap-10">
            {findings.map((f) => (
              <li key={f.id} className="rounded-14 border border-[var(--lm-line)] p-12 flex gap-8">
                <ShieldAlert className={`w-15 h-15 shrink-0 mt-2 ${f.level === 'high' ? 'text-[var(--lm-danger-ink)]' : 'text-[var(--lm-warn)]'}`} aria-hidden />
                <div className="min-w-0 flex-1">
                  <h3 className="text-[13px] leading-[18px] font-semibold break-words">{f.title}</h3>
                  <div className="mt-2 text-[11px] leading-[16px] text-[var(--lm-ink-3)] break-words">
                    <span className={`font-medium ${f.level === 'high' ? 'text-[var(--lm-danger-ink)]' : 'text-[var(--lm-warn-ink)]'}`}>{f.level === 'high' ? 'Fix before publishing' : 'Worth fixing'}</span>
                    {f.path && (
                      <>
                        {' · '}
                        <span className="font-mono">
                          {f.path}
                          {f.line ? `:${f.line}` : ''}
                        </span>
                      </>
                    )}
                  </div>
                  <p className="mt-6 text-[12px] leading-[18px] text-[var(--lm-ink-2)]">{f.detail}</p>
                  <button type="button" className="lm-btn lm-btn-outline !h-28 !px-10 !text-[12px] mt-8" onClick={() => onAsk(f.fix)}>
                    <Sparkles className="w-13 h-13" /> Ask AI to fix
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {findings.length > 1 && (
            <button type="button" className="lm-btn lm-btn-dark self-start" onClick={() => onAsk(askAll(findings))}>
              <Sparkles className="w-14 h-14" /> Ask AI to fix all {findings.length}
            </button>
          )}
        </>
      )}
      <p className="text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
        {databaseUnchecked && 'The tables in your own Supabase project couldn’t be checked. '}
        This looks for common mistakes, such as keys in the code and data that everyone can read. It can’t find every problem.
      </p>
    </>
  );
}
