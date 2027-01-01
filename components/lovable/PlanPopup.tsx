'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { X } from 'lucide-react';
import { Dialog } from '@/components/auth/AuthUI';
import { isPublicPath } from '@/lib/auth/config';
import { currentVisit } from '@/lib/auth/visit';
import { loadMyPlan, onPlanPopup, useMyPlan, type MyPlan } from '@/lib/billing-client';
import { planOver, type PlanProblem } from '@/lib/plans';
import { BuyTokens } from './billing/parts';

const SEEN = 'ai-studio.choosePlanSeen';

/**
 * The pop-up about someone's plan: out of tokens (buy more here), no plan yet, or something their plan doesn't have.
 * It can always be closed. People without a plan see it once each time they open AI Studio.
 */
export default function PlanPopup() {
  const pathname = usePathname() || '/';
  const [what, setWhat] = useState<PlanProblem | null>(null);
  useEffect(() => onPlanPopup(setWhat), []);

  const quiet = isPublicPath(pathname) || pathname.startsWith('/billing') || pathname.startsWith('/admin');
  const asked = useRef(false);
  useEffect(() => {
    if (quiet || asked.current) return;
    asked.current = true;
    if (currentVisit()) return;
    void loadMyPlan().then((m) => {
      if (!m?.plan || !planOver(m.plan)) return;
      try {
        if (sessionStorage.getItem(SEEN)) return;
        sessionStorage.setItem(SEEN, '1');
      } catch {}
      setWhat('choose');
    });
  }, [quiet]);

  const close = () => setWhat(null);
  return (
    <Dialog open={!!what} onClose={close} labelledBy="plan-popup-title">
      {what && <Body what={what} close={close} />}
    </Dialog>
  );
}

function Body({ what, close }: { what: PlanProblem; close: () => void }) {
  const { mine } = useMyPlan(true);
  const title =
    what === 'tokens' ? 'Add tokens to keep building' : what === 'choose' ? (mine?.plan?.state === 'ended' ? 'Your plan has ended' : 'Choose a plan to start') : 'Upgrade to Pro';
  return (
    <>
      <div className="flex items-start justify-between gap-12">
        <h2 id="plan-popup-title" className="text-[18px] leading-[24px] font-semibold">{title}</h2>
        <button type="button" className="lm-btn lm-btn-ghost lm-icon-btn -mt-6 -mr-8" onClick={close} aria-label="Close">
          <X className="w-16 h-16" />
        </button>
      </div>
      <p className="mt-6 text-[14px] leading-[21px] text-[var(--lm-ink-2)]">
        {what === 'tokens' && limitText(mine)}
        {what === 'choose' && 'Your projects are safe and stay just as they are. Pick a plan to build with AI again.'}
        {what === 'upgrade' && 'Pro opens every connector, and building with your own API key or AI subscription. It has no hourly limits.'}
      </p>
      {what === 'tokens' && mine && (
        <div className="mt-18">
          <BuyTokens mine={mine} onOpen={close} />
        </div>
      )}
      <div className="mt-20 flex flex-wrap justify-end gap-8">
        <button type="button" className="lm-btn lm-btn-ghost" onClick={close}>
          Not now
        </button>
        <Link href="/billing" className={`lm-btn ${what === 'tokens' ? 'lm-btn-outline' : 'lm-btn-dark'}`} onClick={close}>
          See plans
        </Link>
      </div>
    </>
  );
}

function limitText(mine: MyPlan | null) {
  if (!mine) return 'You have used the tokens in your plan.';
  const u = mine.usage;
  if (u.monthly_tokens !== null && u.used_month >= u.monthly_tokens) return 'You have used all of this month’s tokens. Add more now, or wait until your next month starts.';
  if (u.weekly_tokens != null && u.used_week >= u.weekly_tokens) return 'You have used this week’s tokens. Add more now, or wait until your week starts again. Plan & billing shows when.';
  if (u.window_tokens !== null && u.used_window >= u.window_tokens) return `You have used your tokens for these ${u.window_hours} hours. Add more now, or wait until they start again. Plan & billing shows when.`;
  return 'Extra tokens are used once your plan’s own tokens run out.';
}
