'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import LearnButton from './guide/LearnButton';
import { COMPANY_MODEL_ID, companyModelName, formatTokens, isCompanyModel, type CompanyAiStatus } from '@/lib/ai/company-ai';
import { limitBars, tightest, type LimitBar, type Usage } from '@/lib/ai/usage-limits';
import { openPlanPopup } from '@/lib/billing-client';
import { AI_CONNECTION_EVENT } from './aiConnection';
import { companyExtrasText, useAiAccess, useCompanyAi } from './useAiConfig';
import { usePopover } from './usePopover';

const COLOUR: Record<LimitBar['level'], string> = { ok: 'var(--lm-brand)', near: 'var(--lm-warn)', full: '#e5484d' };
/** The same as text, readable on the light and the dark look */
const INK: Record<LimitBar['level'], string | undefined> = { ok: undefined, near: 'var(--lm-warn-ink)', full: 'var(--lm-danger-ink)' };

/** One bar for each limit: how much is used, and when it starts again */
export function LimitBars({ usage, className = 'flex flex-col gap-14' }: { usage: Usage; className?: string }) {
  return (
    <div className={className}>
      {limitBars(usage).map((b) => (
        <div key={b.id}>
          <div className="flex items-baseline justify-between gap-8 text-[13px] leading-[18px]">
            <span className="font-medium text-[var(--lm-ink)] whitespace-nowrap">{b.label}</span>
            <span className="text-[12px] text-[var(--lm-ink-2)] tabular-nums text-right">
              {b.resets} <span className="ml-6 font-medium text-[var(--lm-ink)]">{b.percent}%</span>
            </span>
          </div>
          <div
            className="mt-5 h-5 rounded-full bg-[var(--lm-line-2)] overflow-hidden"
            role="progressbar"
            aria-label={b.label}
            aria-valuenow={b.percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuetext={`${b.percent}% used. ${b.detail}. ${b.resets}`}
          >
            <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${b.percent}%`, background: COLOUR[b.level] }} />
          </div>
          <div className="mt-4 text-[11px] leading-[15px] text-[var(--lm-ink-3)] tabular-nums">{b.detail}</div>
        </div>
      ))}
    </div>
  );
}

/** The bars with what goes beside them: extra tokens, pay-per-use, and what it says when there is no limit */
export function CompanyLimits({ company }: { company: CompanyAiStatus }) {
  const bars = limitBars(company);
  const extras = companyExtrasText(company);
  return (
    <div>
      {bars.length > 0 ? (
        <LimitBars usage={company} />
      ) : (
        <p className="text-[13px] leading-[19px] text-[var(--lm-ink-2)]">
          {company.windowTokens === null && company.monthlyTokens === null
            ? `No token limit on your account. You used ${formatTokens(company.usedWindow)} tokens today and ${formatTokens(company.usedMonth)} this month.`
            : 'You have no tokens right now.'}
        </p>
      )}
      {extras && <p className="mt-10 text-[12px] leading-[17px] text-[var(--lm-ink-2)]">{extras}</p>}
    </div>
  );
}

/**
 * Beside the prompt box: a small ring with how much of the limits is used, which opens the bars. Only while building
 * with AI Studio's own AI, because builds with a person's own AI don't use these tokens.
 */
export default function UsageButton({ model, busy }: { model: string; busy: boolean }) {
  const { company, reload } = useCompanyAi();
  const { access } = useAiAccess();
  const { open, setOpen, ref, triggerRef } = usePopover();
  const [place, setPlace] = useState<{ up: boolean; left: number }>({ up: true, left: 0 });

  // A finished build used tokens; adding tokens or changing plan changes the limits; and the day may be over by the time someone returns
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy) void reload();
    wasBusy.current = busy;
  }, [busy, reload]);
  useEffect(() => {
    const again = () => void (document.visibilityState === 'visible' && reload());
    window.addEventListener(AI_CONNECTION_EVENT, again);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.removeEventListener(AI_CONNECTION_EVENT, again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [reload]);
  useEffect(() => {
    if (open) void reload();
  }, [open, reload]);

  // Above the button, or under it where there is no room, and always inside the screen and the builder's chat column, which cuts off what sticks out
  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const r = triggerRef.current?.getBoundingClientRect();
      if (!r) return;
      const screen = document.documentElement.clientWidth;
      const edge = Math.min(screen, triggerRef.current!.closest('aside')?.getBoundingClientRect().right ?? screen);
      const width = Math.min(300, screen - 24);
      setPlace({ up: r.top > 300 || r.top > window.innerHeight - r.bottom, left: Math.min(0, edge - 12 - width - r.left) });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open, triggerRef]);

  // Without a running plan there are no tokens to show: the page asks them to choose a plan instead
  const noPlan = access?.plan?.state === 'none' || access?.plan?.state === 'ended' || !!access?.trial?.blocked;
  if (!company?.available || !isCompanyModel(model) || noPlan) return null;
  const worst = tightest(limitBars(company));
  const colour = COLOUR[worst?.level ?? 'ok'];
  const about = worst ? `${worst.percent}% of your ${worst.label.toLowerCase()} used` : 'Your token use';
  return (
    <div ref={ref} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        className="lm-composer-tool tabular-nums"
        onClick={() => setOpen((o) => !o)}
        aria-label={`Usage limits: ${about}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={about}
      >
        <svg viewBox="0 0 16 16" className="w-16 h-16 -rotate-90" aria-hidden>
          <circle cx="8" cy="8" r="6.25" fill="none" stroke="var(--lm-line-2)" strokeWidth="2.5" />
          {!!worst?.percent && <circle cx="8" cy="8" r="6.25" fill="none" stroke={colour} strokeWidth="2.5" pathLength={100} strokeDasharray={`${worst.percent} 100`} />}
        </svg>
        {worst && <span style={{ color: INK[worst.level] }}>{worst.percent}%</span>}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Usage limits"
          className={`absolute z-50 w-[300px] max-w-[calc(100vw-24px)] lm-card !rounded-14 p-14 text-left ${place.up ? 'bottom-[calc(100%+6px)]' : 'top-[calc(100%+6px)]'}`}
          style={{ left: place.left }}
        >
          <div className="mb-12 text-[13px] font-semibold text-[var(--lm-ink)]">{companyModelName(access?.pro ? model : COMPANY_MODEL_ID)} usage</div>
          <CompanyLimits company={company} />
          {access?.role === 'customer' && access.plan && (
            <div className="mt-14 flex flex-wrap gap-8">
              <button type="button" className="lm-btn lm-btn-dark !h-30 !text-[12px]" onClick={() => (setOpen(false), openPlanPopup('tokens'))}>
                Add tokens
              </button>
              <Link href="/billing" className="lm-btn lm-btn-outline !h-30 !text-[12px]">
                Plan & billing
              </Link>
            </div>
          )}
          <LearnButton guide="limits" className="flex mt-12" />
        </div>
      )}
    </div>
  );
}
