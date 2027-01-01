'use client';

import { useState } from 'react';
import { Check, Loader2, Minus, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { currentVisit } from '@/lib/auth/visit';
import { formatTokens } from '@/lib/ai/company-ai';
import { pay, type Buy, type MyPlan } from '@/lib/billing-client';
import { aiConnectionChanged } from '../aiConnection';
import { extraPriceOf, PERIODS, periodOf, priceOf, rupees, type Period, type Plan } from '@/lib/plans';

/** Pays, and says what came of it. `busy` names what is being paid for. */
export function usePay() {
  const [busy, setBusy] = useState('');
  const buy = async (id: string, what: Buy, onOpen?: () => void) => {
    setBusy(id);
    try {
      const r = await pay(what, onOpen);
      if (r === 'paid') {
        toast.success(what.kind === 'plan' ? 'Your plan is active.' : 'Your tokens were added.');
        aiConnectionChanged();
      } else if (r === 'waiting') toast.info('Razorpay is still confirming your payment. It shows here in a few minutes. Please don’t pay again.', { duration: 12_000 });
      return r;
    } catch (e) {
      toast.error((e as Error).message);
      return 'closed' as const;
    } finally {
      setBusy('');
    }
  };
  return { busy, buy };
}

/** Why someone can't pay right now, or null */
export function cannotPay(mine: MyPlan): string | null {
  if (currentVisit()) return 'You are in a customer’s account, so you can’t pay here. Give them a plan or tokens from Plans & payments in admin.';
  if (!mine.can_pay) return 'Online payment is not open yet. Contact our team to get a plan or more tokens.';
  return null;
}

const saving = (p: Plan, period: Period) => {
  const months = periodOf(period).months;
  const less = p.price_month * months - priceOf(p, period);
  if (months === 1 || !p.price_month || less <= 0) return '';
  const free = less / p.price_month;
  return Number.isInteger(free) ? `${free} ${free === 1 ? 'month' : 'months'} free` : `You save ${rupees(less)}`;
};

export function planFeatures(p: Plan, period: Period): string[] {
  const list = [
    p.monthly_tokens ? `${formatTokens(p.monthly_tokens)} tokens every month` : 'No monthly token limit',
    ...(p.window_tokens || p.weekly_tokens
      ? [
          ...(p.window_tokens ? [`Up to ${formatTokens(p.window_tokens)} tokens every ${period === 'year' ? p.window_hours_year : p.window_hours} hours`] : []),
          ...(p.weekly_tokens ? [`Up to ${formatTokens(p.weekly_tokens)} tokens a week`] : []),
        ]
      : ['No hourly or weekly limit']),
    `Extra tokens at ${rupees(extraPriceOf(p, period))} per million`,
    'AI STUDIO CORE, ready to use',
    p.own_ai ? 'Your own API key or AI subscription, without using your tokens' : 'No API key needed',
    p.all_connectors ? 'Every connector' : 'Connectors for websites, funnels, payments, marketing and CRM',
  ];
  // The perks written as text that repeat a line above are left out
  const said = /usage window|per million|months free/i;
  if (period === 'year') list.push(...p.year_perks.filter((x) => !said.test(x)));
  return list;
}

export function PeriodPicker({ plans, value, onChange }: { plans: Plan[]; value: Period; onChange: (p: Period) => void }) {
  const offered = PERIODS.filter((x) => plans.some((p) => p.for_sale && priceOf(p, x.id)));
  if (offered.length < 2) return null;
  return (
    <div className="lm-seg max-w-full overflow-x-auto" role="group" aria-label="How often you pay">
      {offered.map((x) => (
        <button key={x.id} type="button" data-active={x.id === value} aria-pressed={x.id === value} onClick={() => onChange(x.id)} className="whitespace-nowrap">
          {x.label}
        </button>
      ))}
    </div>
  );
}

export function PlanCard({ plan, period, mine, busy, onBuy }: { plan: Plan; period: Period; mine: MyPlan; busy: string; onBuy: () => void }) {
  const price = priceOf(plan, period);
  const now = mine.plan;
  const has = now?.id === plan.id && (now.state === 'active' || now.state === 'grace');
  const current = has && now.period === period && !mine.cancel_at_end;
  const blocked = cannotPay(mine);
  return (
    <section className={`lm-card p-20 flex flex-col ${plan.popular ? '!border-[var(--lm-ink-3)]' : ''}`} aria-labelledby={`plan-${plan.id}`}>
      <div className="flex items-center justify-between gap-8 min-h-24">
        <h3 id={`plan-${plan.id}`} className="text-[17px] font-semibold">{plan.name}</h3>
        {plan.popular && <span className="lm-badge inline-flex items-center h-22 px-10 rounded-full text-[11px] font-medium">Most popular</span>}
      </div>
      <p className="mt-4 text-[13px] text-[var(--lm-ink-2)]">{plan.tagline}</p>
      <div className="mt-16 min-h-52">
        {price ? (
          <>
            <span className="text-[30px] leading-none font-semibold tracking-tight tabular-nums">{rupees(price)}</span>
            <span className="text-[13px] text-[var(--lm-ink-2)]"> / {periodOf(period).every}</span>
            <div className="mt-6 text-[12px] text-[var(--lm-ink-3)]">
              GST included{saving(plan, period) && <span className="text-[var(--lm-ok-ink)] font-medium">{' '}· {saving(plan, period)}</span>}
            </div>
          </>
        ) : (
          <span className="text-[14px] text-[var(--lm-ink-2)]">{plan.for_sale ? `Not offered ${periodOf(period).label.toLowerCase()}` : 'Given to you by our team'}</span>
        )}
      </div>
      <ul className="mt-16 mb-20 flex flex-col gap-8">
        {planFeatures(plan, period).map((f) => (
          <li key={f} className="flex gap-8 text-[13px] leading-[19px]">
            <Check className="w-14 h-14 mt-3 shrink-0 text-[var(--lm-ok-ink)]" aria-hidden /> {f}
          </li>
        ))}
      </ul>
      {plan.for_sale && !!price && (
        <button type="button" className={`lm-btn ${plan.popular ? 'lm-btn-dark' : 'lm-btn-outline'} w-full !h-40 mt-auto`} disabled={current || !!busy || !!blocked} title={blocked ?? undefined} onClick={onBuy}>
          {busy === plan.id && <Loader2 className="w-14 h-14 animate-spin" aria-hidden />}
          {current ? 'Your plan' : has ? `Switch to ${periodOf(period).label.toLowerCase()}` : `Get ${plan.name}`}
        </button>
      )}
      {!plan.for_sale && has && <div className="mt-auto text-center text-[13px] font-medium text-[var(--lm-ink-2)]">Your plan</div>}
    </section>
  );
}

/** Choose how many million tokens, and pay */
export function BuyTokens({ mine, onOpen }: { mine: MyPlan; onOpen?: () => void }) {
  const [millions, setMillions] = useState(1);
  const { busy, buy } = usePay();
  const blocked = cannotPay(mine);
  const price = mine.extra_price;
  if (price === null) return null;
  const set = (n: number) => setMillions(Math.min(100, Math.max(1, n)));
  return (
    <div>
      <div className="flex flex-wrap items-center gap-12">
        <div className="flex items-center gap-6">
          <button type="button" className="lm-btn lm-btn-outline lm-icon-btn" aria-label="Fewer tokens" disabled={millions <= 1} onClick={() => set(millions - 1)}>
            <Minus className="w-14 h-14" />
          </button>
          <span className="min-w-[92px] text-center text-[15px] font-semibold tabular-nums" aria-live="polite">{millions} million</span>
          <button type="button" className="lm-btn lm-btn-outline lm-icon-btn" aria-label="More tokens" disabled={millions >= 100} onClick={() => set(millions + 1)}>
            <Plus className="w-14 h-14" />
          </button>
        </div>
        <button type="button" className="lm-btn lm-btn-dark !h-36" disabled={!!busy || !!blocked} onClick={() => void buy('tokens', { kind: 'tokens', millions }, onOpen)}>
          {busy && <Loader2 className="w-14 h-14 animate-spin" aria-hidden />} Pay {rupees(price * millions)}
        </button>
      </div>
      <p className="mt-10 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
        {blocked ?? `${rupees(price)} per million, GST included. Extra tokens don’t expire and are used only after your plan’s own tokens.`}
      </p>
    </div>
  );
}
