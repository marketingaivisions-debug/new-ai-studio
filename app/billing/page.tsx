"use client";

import LearnButton from '@/components/lovable/guide/LearnButton';
import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import Logo from "@/components/lovable/Logo";
import AccountMenu from "@/components/lovable/AccountMenu";
import { BuyTokens, cannotPay, PeriodPicker, PlanCard, usePay } from "@/components/lovable/billing/parts";
import { ErrorNote, Field, InfoNote, TextInput } from "@/components/auth/AuthUI";
import { formatTokens } from "@/lib/ai/company-ai";
import { currentVisit } from "@/lib/auth/visit";
import { billingCall, planChanged, useMyPlan, type MyPlan } from "@/lib/billing-client";
import { downloadInvoice } from "@/lib/invoice-pdf";
import { day, GST_STATES, gstinOk, periodOf, plansFor, priceOf, rupees, type Period } from "@/lib/plans";
import { confirmDialog } from "@/lib/ui/confirm";

/** Plan & billing: the person's plan and tokens, choosing or changing a plan, GST details and invoices */
export default function BillingPage() {
  const { mine, failed, reload } = useMyPlan(true);
  // A payment whose message was missed is found here
  useEffect(() => {
    if (currentVisit()) return;
    billingCall("refresh").then(reload, () => {});
  }, [reload]);

  return (
    <div className="lm-app min-h-screen">
      <header className="h-60 border-b border-[var(--lm-line)] bg-[var(--lm-glass)] backdrop-blur sticky top-0 z-30">
        <div className="h-full px-16 sm:px-20 flex items-center justify-between gap-12">
          <Logo />
          <div className="flex items-center gap-6">
            <Link href="/" className="lm-btn lm-btn-ghost">
              <ArrowLeft className="w-14 h-14" /> <span className="hidden sm:inline">Back to workspace</span>
            </Link>
            <AccountMenu />
          </div>
        </div>
      </header>
      <main className="max-w-[920px] mx-auto px-16 py-28 flex flex-col gap-20">
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight">Plan & billing</h1>
          <p className="mt-4 text-[14px] text-[var(--lm-ink-2)]">See what your plan includes and how much of it you have used, add tokens when you need more, and download your GST invoices.</p>
          <LearnButton guide="billing" className="mt-12" />
        </div>
        {mine ? <Billing mine={mine} /> : failed ? (
          <ErrorNote>
            Your plan could not be loaded.{" "}
            <button type="button" className="underline" onClick={() => void reload()}>Try again</button>
          </ErrorNote>
        ) : (
          <div className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)]" role="status">
            <Loader2 className="w-14 h-14 animate-spin" aria-hidden /> Loading your plan…
          </div>
        )}
      </main>
    </div>
  );
}

function Billing({ mine }: { mine: MyPlan }) {
  const [period, setPeriod] = useState<Period>(mine.plan?.period && mine.plan.state !== "trial" ? mine.plan.period : "month");
  const { busy, buy } = usePay();
  const blocked = cannotPay(mine);
  const plans = plansFor(mine.plans, mine.plan);

  const choose = async (id: string, name: string, price: number) => {
    const has = mine.plan && (mine.plan.state === "active" || mine.plan.state === "grace");
    const p = periodOf(period);
    const ok = await confirmDialog({
      title: `Get ${name} for ${rupees(price)} every ${p.every}?`,
      message: `It renews by itself every ${p.every} until you cancel, and you can cancel any time on this page.${
        has && mine.subscribed ? " It starts today and takes the place of your current plan, which is not charged again. Time left on the old plan is not carried over." : has ? " It starts today and takes the place of your current plan." : ""
      }`,
      confirmLabel: "Continue to payment",
    });
    if (ok) void buy(id, { kind: "plan", plan: id, period });
  };

  if (!mine.enabled && !mine.can_pay) return <InfoNote>Plans are not open yet, so there is nothing to pay. You can keep building as you do now.</InfoNote>;
  return (
    <>
      {mine.test && mine.can_pay && <InfoNote tone="warn">Test mode: payments here use Razorpay’s test keys and no real money moves.</InfoNote>}
      {mine.plan && <Current mine={mine} />}

      {mine.extra_price !== null && (
        <section className="lm-card p-20" aria-labelledby="extra">
          <div className="flex flex-wrap items-center justify-between gap-8">
            <h2 id="extra" className="text-[15px] font-semibold">Add tokens</h2>
            <LearnButton guide="tokens" />
          </div>
          <p className="mt-4 mb-14 text-[13px] text-[var(--lm-ink-2)]">
            You have {formatTokens(mine.usage.extra_tokens)} extra tokens. They are used after your plan’s own tokens run out, and they don’t expire.
          </p>
          <BuyTokens mine={mine} />
        </section>
      )}

      <section aria-labelledby="plans">
        <div className="flex flex-wrap items-center justify-between gap-12 mb-12">
          <h2 id="plans" className="text-[17px] font-semibold">Plans</h2>
          <PeriodPicker plans={plans} value={period} onChange={setPeriod} />
        </div>
        {blocked && <div className="mb-12"><InfoNote>{blocked}</InfoNote></div>}
        <div className="grid gap-14 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(260px,1fr))]">
          {plans.map((p) => (
            <PlanCard key={p.id} plan={p} period={period} mine={mine} busy={busy} onBuy={() => void choose(p.id, p.name, priceOf(p, period))} />
          ))}
        </div>
      </section>

      <Details mine={mine} />
      <Payments mine={mine} />
    </>
  );
}

function Bar({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const part = limit ? Math.min(100, (used / limit) * 100) : 0;
  return (
    <div>
      <div className="flex justify-between gap-12 text-[13px]">
        <span className="text-[var(--lm-ink-2)]">{label}</span>
        <span className="font-medium tabular-nums">{limit ? `${formatTokens(used)} of ${formatTokens(limit)}` : "No limit"}</span>
      </div>
      {!!limit && (
        <div className="mt-6 h-6 rounded-full bg-[var(--lm-chip)] overflow-hidden" role="progressbar" aria-label={label} aria-valuenow={Math.round(part)} aria-valuemin={0} aria-valuemax={100}>
          <div className={`h-full rounded-full ${part >= 100 ? "bg-[var(--lm-danger-ink)]" : "bg-[var(--lm-brand)]"}`} style={{ width: `${part}%` }} />
        </div>
      )}
    </div>
  );
}

function Current({ mine }: { mine: MyPlan }) {
  const [busy, setBusy] = useState(false);
  const plan = mine.plan!;
  const until = plan.until ? day(plan.until) : "";
  const about =
    plan.state === "none"
      ? "Choose a plan below to build with AI. Your projects are safe."
      : plan.state === "ended"
        ? `Ended on ${until}. Your projects are safe. Choose a plan below to build with AI again.`
        : plan.state === "grace"
          ? `The renewal on ${until} did not go through. You can keep building for 3 days after that date. Check your payment method in the email from Razorpay, or choose a plan again.`
          : plan.state === "trial"
            ? `Your free trial works like Core until ${until}.`
            : mine.subscribed
              ? `Paid automatically every ${periodOf(plan.period).every}. Next payment on ${until}.`
              : mine.cancel_at_end
                ? `Cancelled. It works until ${until} and you are not charged again.`
                : until
                  ? `Yours until ${until}.`
                  : "Yours with no end date.";

  const cancel = async () => {
    if (!(await confirmDialog({ title: "Cancel automatic payment?", message: `Your plan works until ${until}. After that you are not charged, and your projects stay safe.`, confirmLabel: "Cancel automatic payment", danger: true }))) return;
    setBusy(true);
    try {
      await billingCall("cancel");
      toast.success("Cancelled. You will not be charged again.");
      planChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="lm-card p-20" aria-labelledby="now">
      <div className="flex flex-wrap items-start justify-between gap-12">
        <div className="min-w-0">
          <h2 id="now" className="text-[17px] font-semibold">{plan.state === "trial" ? "Free trial" : plan.name ?? "No plan yet"}</h2>
          <p className="mt-4 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">{about}</p>
        </div>
        {mine.subscribed && (
          <button type="button" className="lm-btn lm-btn-ghost" disabled={busy || !!currentVisit()} onClick={cancel}>
            {busy && <Loader2 className="w-14 h-14 animate-spin" aria-hidden />} Cancel automatic payment
          </button>
        )}
      </div>
      {plan.state !== "none" && plan.state !== "ended" && (
        <div className="mt-18 grid gap-16 sm:grid-cols-2">
          <Bar label={`This month, until ${day(mine.usage.month_ends)}`} used={mine.usage.used_month} limit={mine.usage.monthly_tokens} />
          <Bar label={mine.usage.window_tokens ? "Today, until midnight (India time)" : "Today"} used={mine.usage.used_window} limit={mine.usage.window_tokens} />
        </div>
      )}
    </section>
  );
}

function Details({ mine }: { mine: MyPlan }) {
  const [form, setForm] = useState({ name: mine.billing?.name ?? "", address: mine.billing?.address ?? "", state: mine.billing?.state ?? "", gstin: mine.billing?.gstin ?? "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const gstin = form.gstin.toUpperCase().replace(/\s/g, "");
  const bad = gstin.length >= 15 && !gstinOk(gstin);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await billingCall("save_details", { ...form, gstin });
      toast.success("Saved. Your next invoices use these details.");
      planChanged();
    } catch (x) {
      setError((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="lm-card p-20" aria-labelledby="gst">
      <h2 id="gst" className="text-[15px] font-semibold">GST and invoice details</h2>
      <p className="mt-4 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">
        Add your GST number before you pay to get it on your invoice. Invoices already made don’t change.
      </p>
      <form onSubmit={save} className="mt-16 grid gap-14 sm:grid-cols-2">
        <Field label="Name or business name">{(id) => <TextInput id={id} placeholder="As it should be on the invoice" value={form.name} onChange={set("name")} maxLength={120} autoComplete="organization" />}</Field>
        <Field label="GST number (optional)" tip="Add it if your business is registered for GST, so it is printed on your invoice. Leave it empty if you don’t have one." error={bad ? "This GST number isn’t right. Check all 15 letters and digits." : undefined}>
          {(id, by) => <TextInput id={id} aria-describedby={by} invalid={bad} value={form.gstin} onChange={set("gstin")} maxLength={20} placeholder="15 letters and digits" autoComplete="off" spellCheck={false} />}
        </Field>
        <Field label="Address">{(id) => <TextInput id={id} placeholder="Street, city and PIN code" value={form.address} onChange={set("address")} maxLength={300} autoComplete="street-address" />}</Field>
        <Field label="State">
          {(id) => (
            <select id={id} className="lm-input !h-42" value={gstin.length >= 2 ? gstin.slice(0, 2) : form.state} disabled={gstin.length >= 2} onChange={set("state")}>
              <option value="">Choose your state</option>
              {Object.entries(GST_STATES).sort((a, b) => a[1].localeCompare(b[1])).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          )}
        </Field>
        {error && <div className="sm:col-span-2"><ErrorNote>{error}</ErrorNote></div>}
        <div className="sm:col-span-2">
          <button type="submit" className="lm-btn lm-btn-dark" disabled={busy || bad || !!currentVisit()}>
            {busy && <Loader2 className="w-14 h-14 animate-spin" aria-hidden />} Save details
          </button>
        </div>
      </form>
    </section>
  );
}

function Payments({ mine }: { mine: MyPlan }) {
  const names = Object.fromEntries(mine.plans.map((p) => [p.id, p.name]));
  return (
    <section className="lm-card p-20" aria-labelledby="invoices">
      <h2 id="invoices" className="text-[15px] font-semibold">Payments and GST invoices</h2>
      {!mine.payments.length ? (
        <p className="mt-6 text-[13px] text-[var(--lm-ink-2)]">No payments yet. Each time you pay for a plan or tokens, it shows here with an invoice you can download.</p>
      ) : (
        <ul className="mt-10 divide-y divide-[var(--lm-line)]">
          {mine.payments.map((p) => (
            <li key={p.id} className="py-12 flex flex-wrap items-center justify-between gap-10 text-[13px]">
              <div className="min-w-0">
                <div className="font-medium">
                  {p.kind === "tokens" ? `${formatTokens(p.tokens ?? 0)} extra tokens` : `${names[p.plan ?? ""] ?? "Plan"}, ${periodOf(p.period).label.toLowerCase()}`}
                  {p.test && <span className="ml-8 text-[11px] text-[var(--lm-warn-ink)]">Test</span>}
                </div>
                <div className="mt-2 text-[12px] text-[var(--lm-ink-3)]">{day(p.at)}{p.invoice_no && ` · ${p.invoice_no}`}</div>
              </div>
              <div className="flex items-center gap-12">
                <span className="font-medium tabular-nums">{rupees(p.amount)}</span>
                {p.invoice_no && p.invoice && (
                  <button type="button" className="lm-btn lm-btn-outline !h-32" onClick={() => downloadInvoice(p.invoice_no!, p.invoice!)} aria-label={`Download invoice ${p.invoice_no}`}>
                    <Download className="w-13 h-13" /> Invoice
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
