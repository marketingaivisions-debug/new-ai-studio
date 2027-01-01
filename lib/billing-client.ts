'use client';

import { brand } from '@/config/brand';
import { useCallback, useEffect, useState } from 'react';
import { authClient } from '@/lib/auth/browser';
import { authEnabled } from '@/lib/auth/config';
import type { Invoice, Period, Plan, PlanInfo, PlanProblem } from '@/lib/plans';

/** The signed-in person's plan, use and payments, and paying with Razorpay (supabase/functions/lumen-billing). */

export interface Payment {
  id: string;
  kind: 'plan' | 'tokens';
  plan: string | null;
  period: Period | null;
  tokens: number | null;
  amount: number;
  test: boolean;
  at: string;
  reference: string | null;
  invoice_no: string | null;
  invoice: Invoice | null;
}
export interface BillingDetails {
  name: string;
  address: string;
  state: string;
  gstin: string | null;
}
export interface MyPlan {
  enabled: boolean;
  plan: PlanInfo | null;
  /** It renews by itself */
  subscribed: boolean;
  cancel_at_end: boolean;
  /** Price of a million extra tokens; null: they can't buy any right now */
  extra_price: number | null;
  usage: {
    window_tokens: number | null;
    window_hours: number;
    monthly_tokens: number | null;
    used_window: number;
    weekly_tokens: number | null;
    used_week: number;
    window_ends: string | null;
    week_ends: string | null;
    used_month: number;
    month_ends: string;
    extra_tokens: number;
  };
  plans: Plan[];
  free_connectors: string[];
  free_categories: string[];
  payments: Payment[];
  billing: BillingDetails | null;
  can_pay: boolean;
  test: boolean;
}

let request: Promise<MyPlan | null> | null = null;
export function loadMyPlan(force = false): Promise<MyPlan | null> {
  const sb = authEnabled ? authClient() : null;
  if (!sb) return Promise.resolve(null);
  if (!request || force) {
    const mine = Promise.resolve(sb.rpc('my_plan')).then(
      ({ data, error }) => {
        if (error || !data) {
          // Ask again next time instead of remembering a failure
          if (request === mine) request = null;
          return null;
        }
        return data as MyPlan;
      },
      () => null,
    );
    request = mine;
  }
  return request;
}

const CHANGED = 'ai-studio:plan-changed';
export function useMyPlan(fresh = false) {
  const [mine, setMine] = useState<MyPlan | null>(null);
  const [failed, setFailed] = useState(false);
  const reload = useCallback(async () => {
    const m = await loadMyPlan(true);
    setFailed(!m);
    if (m) setMine(m);
  }, []);
  useEffect(() => {
    let alive = true;
    loadMyPlan(fresh).then((m) => {
      if (!alive) return;
      setFailed(!m);
      if (m) setMine(m);
    });
    const again = () => void reload();
    window.addEventListener(CHANGED, again);
    return () => {
      alive = false;
      window.removeEventListener(CHANGED, again);
    };
  }, [fresh, reload]);
  return { mine, failed, reload };
}

export async function billingCall<T = { ok: boolean }>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const sb = authClient();
  if (!sb) throw new Error('Sign-in is turned off.');
  const { data, error } = await sb.functions.invoke('lumen-billing', { body: { action, ...payload } });
  if (error) {
    let message = 'Could not reach the payment service. Try again in a minute.';
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      const body = await ctx.json().catch(() => null);
      if (body?.error) message = body.error;
    }
    throw new Error(message);
  }
  return data as T;
}

/** Something was paid or changed: every open part of the page looks again */
export const planChanged = () => window.dispatchEvent(new Event(CHANGED));

// ---------------------------------------------------------------- the pop-up (components/lovable/PlanPopup.tsx)

const POPUP = 'ai-studio:plan-popup';
export const openPlanPopup = (what: PlanProblem) => window.dispatchEvent(new CustomEvent(POPUP, { detail: what }));
export function onPlanPopup(cb: (what: PlanProblem) => void) {
  const listener = (e: Event) => cb((e as CustomEvent<PlanProblem>).detail);
  window.addEventListener(POPUP, listener);
  return () => window.removeEventListener(POPUP, listener);
}

// ---------------------------------------------------------------- paying

interface Checkout {
  key: string;
  amount: number;
  email: string;
  name: string;
  description: string;
  order_id?: string;
  subscription_id?: string;
}
type Paid = { razorpay_payment_id: string; razorpay_signature: string; razorpay_order_id?: string; razorpay_subscription_id?: string };

let script: Promise<void> | null = null;
/** Razorpay's own pay window; cards and bank details are typed there and never reach AI Studio */
function loadRazorpay(): Promise<void> {
  if ((window as any).Razorpay) return Promise.resolve();
  script ??= new Promise<void>((ok, no) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => ok();
    s.onerror = () => {
      script = null;
      s.remove();
      no(new Error("Razorpay's pay window could not load. Check your internet or ad blocker, then try again."));
    };
    document.head.appendChild(s);
  });
  return script;
}

export type Buy = { kind: 'plan'; plan: string; period: Period } | { kind: 'tokens'; millions: number };

/**
 * Pays for a plan or extra tokens. onOpen is called just before Razorpay's window opens (a dialog of ours must be
 * closed by then, or it would hold on to the keyboard). 'waiting': the money may have gone, but isn't confirmed yet.
 */
export async function pay(what: Buy, onOpen?: () => void): Promise<'paid' | 'waiting' | 'closed'> {
  const [c] = await Promise.all([billingCall<Checkout>('checkout', { ...what }), loadRazorpay()]);
  onOpen?.();
  const done = await new Promise<Paid | null>((resolve) => {
    const window_ = new (window as any).Razorpay({
      key: c.key,
      name: brand.shortName,
      description: c.description,
      ...(c.order_id ? { order_id: c.order_id, amount: c.amount, currency: 'INR' } : { subscription_id: c.subscription_id }),
      prefill: { email: c.email, name: c.name },
      handler: (r: Paid) => resolve(r),
      modal: { ondismiss: () => resolve(null), confirm_close: true },
    });
    window_.open();
  });
  if (!done) return 'closed';
  try {
    const { paid } = await billingCall<{ paid: boolean }>('confirm', {
      payment_id: done.razorpay_payment_id,
      signature: done.razorpay_signature,
      order_id: c.order_id,
      subscription_id: c.subscription_id,
    });
    return paid ? 'paid' : 'waiting';
  } catch (e) {
    console.error('[billing] confirm:', e);
    return 'waiting';
  } finally {
    planChanged();
  }
}
