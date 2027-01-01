"use client";

import type { GuideId } from '@/lib/guide/guides';
import LearnButton from '@/components/lovable/guide/LearnButton';
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ChevronDown, Copy, Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, ErrorNote, Field, InfoNote, PasswordInput, TextInput } from "@/components/auth/AuthUI";
import { formatTokens } from "@/lib/ai/company-ai";
import { authClient } from "@/lib/auth/browser";
import { LUMEN_AUTH_URL } from "@/lib/auth/config";
import { billingCall } from "@/lib/billing-client";
import { downloadInvoice } from "@/lib/invoice-pdf";
import { day, GST_STATES, gstinOk, periodOf, PERIODS, rupees, type Invoice, type Period, type Plan } from "@/lib/plans";
import { confirmDialog } from "@/lib/ui/confirm";

/**
 * Admin -> Plans & payments: turn plans on, their prices and limits, who is on which plan, the Razorpay account that
 * takes the money, and the GST details for invoices. The database checks the role for every call.
 */

type AdminPlan = Plan & { people: number };
type Seller = { name: string; address: string; gstin: string; sac: string; rate: number | string; prefix: string; email: string };
type AdminPayment = { id: string; email: string; kind: "plan" | "tokens"; plan_id: string | null; period: Period | null; tokens: number | null; amount: number; test: boolean; paid_at: string; invoice_no: string | null; invoice: Invoice | null };
interface Overview {
  enabled: boolean;
  free_connectors: string[];
  plans: AdminPlan[];
  without_plan: number;
  key_id: string | null;
  test: boolean;
  webhook: boolean;
  seller: Seller | null;
  company_ai: boolean;
  paid_month: number;
  payments: AdminPayment[];
}
interface Person {
  id: string;
  email: string;
  full_name: string | null;
  plan_id: string | null;
  period: Period | null;
  until: string | null;
  source: "admin" | "razorpay" | null;
  cancel_at_end: boolean | null;
  renews: boolean | null;
  window_tokens: number | null;
  monthly_tokens: number | null;
  window_hours: number;
  custom: boolean;
  used_window: number;
  weekly_tokens: number | null;
  used_week: number;
  used_month: number;
  extra_tokens: number;
}

async function rpc<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await authClient()!.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}
/** Runs a change, says how it went, and answers whether it worked */
function useRun() {
  const [busy, setBusy] = useState("");
  const run = async (id: string, what: () => Promise<unknown>, done: string) => {
    setBusy(id);
    try {
      await what();
      toast.success(done);
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    } finally {
      setBusy("");
    }
  };
  return { busy, run };
}

const Card = ({ title, sub, children, action, guide }: { title: string; guide?: GuideId; sub?: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode }) => (
  <section className="lm-card p-20 mt-16" aria-label={title}>
    <div className="flex flex-wrap items-start justify-between gap-12">
      <div className="min-w-0 flex-1">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {sub && <p className="mt-4 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">{sub}</p>}
        {guide && <LearnButton guide={guide} className="mt-10" />}
      </div>
      {action}
    </div>
    {children}
  </section>
);
const Spin = ({ on }: { on: boolean }) => (on ? <Loader2 className="w-14 h-14 animate-spin" aria-hidden /> : null);

export default function PlansAdmin() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  /** The count that is open: a plan's id, or "none" */
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(
    () => rpc<Overview>("admin_plans").then((d) => (setData(d), setError("")), (e: Error) => setError(e.message)),
    [],
  );
  useEffect(() => void load(), [load]);
  const { busy, run } = useRun();

  if (error && !data) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <div className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)]"><Spin on /> Loading plans…</div>;

  const toggle = async () => {
    const on = !data.enabled;
    const ok = await confirmDialog({
      title: on ? "Turn plans on for all customers?" : "Turn plans off?",
      message: on
        ? `From now on every customer follows their plan’s rules. ${data.without_plan} approved ${data.without_plan === 1 ? "customer has" : "customers have"} no plan: they use Core while a free trial runs, or choose a plan before they can build.`
        : "Plan rules stop and customers can build as before plans. Automatic payments at Razorpay go on: cancel those in Razorpay if you want them to stop.",
      confirmLabel: on ? "Turn on" : "Turn off",
      danger: !on,
    });
    if (ok && (await run("switch", () => rpc("admin_set_plans_on", { p_on: on }), on ? "Plans are on." : "Plans are off."))) void load();
  };
  const missing = [
    !data.company_ai && "Turn on company AI under AI setup. Without it, Core customers have no AI to build with.",
    !data.key_id && "Connect Razorpay below, so customers can pay.",
    data.test && "Your Razorpay keys are test keys: only admins can try paying. Save your live keys when you are ready.",
    data.key_id && !data.webhook && "Add the webhook secret below, so renewals are noticed on time.",
    !data.seller && "Add your GST details below. Live payments stay closed until they are saved.",
  ].filter(Boolean) as string[];

  const counts = [...data.plans.map((p) => ({ id: p.id, name: p.name, people: p.people })), { id: "none", name: "No plan", people: data.without_plan }];
  const shown = counts.find((c) => c.id === open);

  return (
    <div>
      <Card
        title={data.enabled ? "Plans are on" : "Plans are off"}
        sub={data.enabled ? "Customers follow their plan’s rules: how many tokens they have, and which features they can use. Click a number to see who is on that plan." : "Nothing changes for customers until you turn plans on. Set the prices, payments and GST details below first."}
        action={
          <button type="button" className={`lm-btn ${data.enabled ? "lm-btn-outline" : "lm-btn-dark"}`} disabled={!!busy} onClick={toggle}>
            <Spin on={busy === "switch"} /> {data.enabled ? "Turn off" : "Turn on"}
          </button>
        }
      >
        <div className="mt-16 grid gap-10 grid-cols-2 sm:grid-cols-4 text-[13px]">
          {counts.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-expanded={open === c.id}
              aria-controls={open === c.id ? "plan-clients" : undefined}
              onClick={() => setOpen(open === c.id ? null : c.id)}
              className={`rounded-10 !border !border-solid px-12 py-10 text-left transition-colors ${open === c.id ? "!border-[var(--lm-ink-2)]" : "!border-[var(--lm-line)] hover:!border-[var(--lm-ink-3)]"}`}
            >
              <span className="flex items-start justify-between gap-8 text-[12px] text-[var(--lm-ink-3)]">
                {c.name}
                <ChevronDown className={`w-14 h-14 mt-2 shrink-0 transition-transform ${open === c.id ? "rotate-180" : ""}`} aria-hidden />
              </span>
              <span className="mt-2 block text-[16px] font-semibold tabular-nums">{c.people}</span>
            </button>
          ))}
          <div className="rounded-10 border border-[var(--lm-line)] px-12 py-10">
            <div className="text-[12px] text-[var(--lm-ink-3)]">Paid this month</div>
            <div className="mt-2 text-[16px] font-semibold tabular-nums">{rupees(data.paid_month)}</div>
          </div>
        </div>
        {shown && <PlanClients key={shown.id} id={shown.id} name={shown.name} data={data} onChanged={load} onClose={() => setOpen(null)} />}
        {missing.length > 0 && (
          <ul className="mt-16 flex flex-col gap-6">
            {missing.map((m) => (
              <li key={m} className="flex gap-8 text-[13px] leading-[19px] text-[var(--lm-warn-ink)]">
                <AlertTriangle className="w-14 h-14 mt-3 shrink-0" aria-hidden /> {m}
              </li>
            ))}
          </ul>
        )}
        <a href="/billing" className="lm-btn lm-btn-ghost mt-14 !px-0 hover:!bg-transparent underline underline-offset-2">See the page customers see</a>
      </Card>

      <h2 className="mt-28 text-[17px] font-semibold">Plans</h2>
      <p className="mt-2 text-[13px] text-[var(--lm-ink-2)]">Prices include GST. A new price is for new buyers; people already paying keep their old price until they change plan.</p>
      {data.plans.map((p) => <PlanEditor key={p.id} plan={p} onSaved={load} />)}

      <People plans={data.plans} data={data} onChanged={load} />
      <RazorpayCard data={data} onChanged={load} />
      <SellerCard seller={data.seller} onSaved={load} />
      <FreeConnectors names={data.free_connectors} onSaved={load} />
      <PaymentsList data={data} />
    </div>
  );
}

// ---------------------------------------------------------------- one plan

/** "5M" or "500,000" to a number; empty: null (no limit); undefined: not understood */
const tokens = (s: string): number | null | undefined => {
  const m = s.replace(/[,\s]/g, "").match(/^(\d+(?:\.\d+)?)([kmb]?)$/i);
  if (!m) return s.trim() ? undefined : null;
  return Math.round(Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2].toLowerCase()] ?? 1));
};
const paise = (s: string) => (s.trim() ? Math.round(Number(s.replace(/[₹,\s]/g, "")) * 100) : 0);
const rupeeText = (n: number) => (n ? String(n / 100) : "");
const tokenText = (n: number | null) => (n === null ? "" : n.toLocaleString("en-IN"));

function PlanEditor({ plan, onSaved }: { plan: AdminPlan; onSaved: () => void }) {
  const start = () => ({
    name: plan.name, tagline: plan.tagline, month: rupeeText(plan.price_month), quarter: rupeeText(plan.price_quarter), half: rupeeText(plan.price_half), year: rupeeText(plan.price_year),
    monthly: tokenText(plan.monthly_tokens), weekly: tokenText(plan.weekly_tokens), window: tokenText(plan.window_tokens), hours: String(plan.window_hours),
    extra: rupeeText(plan.extra_month), extraYear: rupeeText(plan.extra_year), own_ai: plan.own_ai, all_connectors: plan.all_connectors,
    popular: plan.popular, perks: plan.year_perks.join("\n"),
  });
  const [f, setF] = useState(start);
  const [open, setOpen] = useState(false);
  const { busy, run } = useRun();
  const text = (k: "name" | "tagline" | "month" | "quarter" | "half" | "year" | "monthly" | "weekly" | "window" | "hours" | "extra" | "extraYear", label: string, placeholder = "", tip?: string) => (
    <Field label={label} tip={tip}>{(id) => <TextInput id={id} value={f[k]} placeholder={placeholder} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</Field>
  );
  const tick = (k: "own_ai" | "all_connectors" | "popular", label: string) => (
    <label className="flex items-center gap-8 text-[13px]">
      <input type="checkbox" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /> {label}
    </label>
  );
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const monthly = tokens(f.monthly);
    const win = tokens(f.window);
    const week = tokens(f.weekly);
    const hours = Number(f.hours);
    const prices = [f.month, f.quarter, f.half, f.year, f.extra, f.extraYear].map(paise);
    if (!Number.isInteger(hours) || hours < 1 || hours > 168) return void toast.error("Write the hours as a whole number from 1 to 168, like 5 or 8.");
    if (monthly === undefined || win === undefined || week === undefined) return void toast.error("Write tokens as a number, like 5,000,000 or 5M.");
    if (prices.some((x) => !Number.isFinite(x))) return void toast.error("Write prices as a number, like 1000.");
    const ok = await run("save", () => rpc("admin_save_plan", {
      p_plan: {
        id: plan.id, name: f.name, tagline: f.tagline, price_month: prices[0], price_quarter: prices[1], price_half: prices[2], price_year: prices[3], monthly_tokens: monthly, weekly_tokens: week, window_tokens: win, window_hours: hours, window_hours_year: hours,
        extra_month: prices[4], extra_year: prices[5], own_ai: f.own_ai, all_connectors: f.all_connectors,
        tiers: plan.tiers, popular: f.popular, year_perks: f.perks.split("\n").map((x) => x.trim()).filter(Boolean),
      },
    }), `${f.name} saved.`);
    if (ok) onSaved();
  };
  const prices = PERIODS.filter((p) => plan[`price_${p.id}`]).map((p) => `${rupees(plan[`price_${p.id}`])} ${p.label.toLowerCase()}`);
  return (
    <Card
      title={plan.name}
      sub={`${prices.join(" · ") || "Free, given by an admin"} · ${plan.monthly_tokens ? formatTokens(plan.monthly_tokens) : "Unlimited"} tokens a month · ${plan.weekly_tokens ? `${formatTokens(plan.weekly_tokens)} a week` : "no weekly limit"} · ${plan.window_tokens ? `${formatTokens(plan.window_tokens)} per ${plan.window_hours} hours` : "no hourly limit"}`}
      action={
        <button type="button" className="lm-btn lm-btn-outline" aria-expanded={open} onClick={() => (setF(start()), setOpen(!open))}>{open ? "Close" : "Edit"}</button>
      }
    >
      {open && (
        <form onSubmit={save} className="mt-18 flex flex-col gap-16">
          <div className="grid gap-14 sm:grid-cols-2">{text("name", "Name")}{text("tagline", "Short text under the name", "For small teams that build every week")}</div>
          {plan.for_sale && (
            <div>
              <div className="grid gap-14 grid-cols-2 sm:grid-cols-4">{text("month", "Monthly (₹)")}{text("quarter", "Quarterly (₹)")}{text("half", "Half-yearly (₹)")}{text("year", "Yearly (₹)")}</div>
              <p className="mt-6 text-[12px] text-[var(--lm-ink-3)]">Charged automatically each time. Leave a price empty to not offer it.</p>
            </div>
          )}
          <div className="grid gap-14 sm:grid-cols-2">
            {text("monthly", "Tokens a month", "No limit", "How much AI one person can use in a month. Write it like 5M or 5,000,000. A typical request uses 15,000 to 40,000 tokens.")}
            {text("weekly", "Tokens a week", "No weekly limit", "Keeps someone from using the whole month in a few days. Their week starts with their first build and lasts 7 days.")}
            {text("window", "Tokens in one usage window", "No hourly limit", "The short limit, like 1M for every 5 hours. It starts with their first build and starts again when the hours are over.")}
            {text("hours", "Hours in one usage window", "5", "How long the short limit lasts, for example 5 or 8 hours.")}
            {text("extra", "1 million extra tokens (₹)", "", "What people pay when they need more than their plan includes. Extra tokens don’t expire.")}
            {text("extraYear", "1 million extra tokens on yearly (₹)", "", "The price of extra tokens for people who pay for the plan by the year.")}
          </div>
          <div className="flex flex-col gap-8">
            {tick("own_ai", "May use their own API key or AI subscription")}
            {tick("all_connectors", "Every connector")}
            {plan.for_sale && tick("popular", "Show “Most popular”")}
          </div>
          {plan.for_sale && (
            <Field label="Extras for people who pay yearly, one on each line">
              {(id) => <textarea id={id} className="lm-input !h-auto py-10" rows={4} value={f.perks} onChange={(e) => setF({ ...f, perks: e.target.value })} />}
            </Field>
          )}
          <div><button type="submit" className="lm-btn lm-btn-dark" disabled={!!busy}><Spin on={!!busy} /> Save {plan.name}</button></div>
        </form>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- people

/** Until when someone has their plan */
const untilText = (p: Person) =>
  p.source === "razorpay" ? `${periodOf(p.period).label}, ${p.renews ? "renews" : "ends"} ${p.until ? day(p.until) : ""}` : p.until ? `Until ${day(p.until)}` : p.plan_id ? "No end date" : "";

/** The clients behind one count, opened by clicking it. Reads again whenever the counts do */
function PlanClients({ id, name, data, onChanged, onClose }: { id: string; name: string; data: Overview; onChanged: () => void; onClose: () => void }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [error, setError] = useState("");
  const [change, setChange] = useState<Person | null>(null);
  useEffect(() => {
    let live = true;
    rpc<Person[]>("admin_plan_people", { p_search: null, p_plan: id }).then((p) => live && (setPeople(p), setError("")), (e: Error) => live && setError(e.message));
    return () => void (live = false);
  }, [id, data]);
  return (
    <section id="plan-clients" aria-label={`Clients: ${name}`} className="mt-10 rounded-10 border border-[var(--lm-line)] px-14 py-12">
      <div className="flex items-center justify-between gap-12">
        <h3 className="text-[13px] font-semibold">{name}</h3>
        <button type="button" className="lm-btn lm-btn-ghost" onClick={onClose}>Close</button>
      </div>
      {error && <div className="mt-8"><ErrorNote>{error}</ErrorNote></div>}
      {!people && !error && <p className="py-14 flex justify-center text-[var(--lm-ink-3)]"><Spin on /></p>}
      {people && !people.length && <p className="py-14 text-[13px] text-[var(--lm-ink-3)]">{id === "none" ? "Every client has a plan." : "No clients on this plan yet."}</p>}
      {!!people?.length && (
        <ul className="mt-4 max-h-[420px] overflow-y-auto lm-scroll text-[13px]">
          {people.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-16 gap-y-6 border-t border-[var(--lm-line)] py-10">
              <div className="min-w-0 flex-1 basis-[200px]">
                <div className="font-medium [overflow-wrap:anywhere]">{p.full_name || p.email}</div>
                {p.full_name && <div className="text-[12px] text-[var(--lm-ink-3)] [overflow-wrap:anywhere]">{p.email}</div>}
              </div>
              <div className="text-[12px] text-[var(--lm-ink-3)] tabular-nums">
                <div>{formatTokens(p.used_month)}{p.monthly_tokens ? ` of ${formatTokens(p.monthly_tokens)}` : ""} tokens this month</div>
                <div>{untilText(p)}</div>
              </div>
              <button type="button" className="lm-btn lm-btn-outline" aria-label={`Change plan for ${p.full_name || p.email}`} onClick={() => setChange(p)}>Change plan</button>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={!!change} onClose={() => setChange(null)} labelledBy="people-change">
        {change && <ChangePeople what="plan" people={[change]} plans={data.plans} onClose={() => setChange(null)} onDone={() => (setChange(null), onChanged())} />}
      </Dialog>
    </section>
  );
}

function People({ plans, data, onChanged }: { plans: AdminPlan[]; data: Overview; onChanged: () => void }) {
  const [search, setSearch] = useState("");
  const [plan, setPlan] = useState("");
  const [people, setPeople] = useState<Person[] | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<"plan" | "limits" | "tokens" | null>(null);
  const load = useCallback(
    () => rpc<Person[]>("admin_plan_people", { p_search: search.trim() || null, p_plan: plan || null }).then((p) => (setPeople(p), setError("")), (e: Error) => setError(e.message)),
    [search, plan],
  );
  useEffect(() => {
    const t = setTimeout(() => void load(), 250);
    return () => clearTimeout(t);
  }, [load, data]); // data: a change made from the counts above shows here too
  // Only people in view can be chosen, so a change never reaches someone out of sight
  const chosen = (people ?? []).filter((p) => picked.has(p.id));
  const all = !!people?.length && chosen.length === people.length;
  const name = (id: string | null) => plans.find((p) => p.id === id)?.name ?? "No plan";
  const done = () => {
    setDialog(null);
    setPicked(new Set());
    void load();
    onChanged();
  };
  return (
    <Card title="Customers" sub="Tick one or more people to change their plan, set their own token limits, or give them extra tokens.">
      <div className="mt-14 flex flex-wrap gap-8">
        <input type="search" className="lm-input !w-auto flex-1 min-w-[180px]" placeholder="Search name or email" aria-label="Search customers" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="lm-input !w-auto" aria-label="Show one plan" value={plan} onChange={(e) => setPlan(e.target.value)}>
          <option value="">All plans</option>
          {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="none">No plan</option>
        </select>
      </div>
      <div className="mt-10 flex flex-wrap items-center gap-8 min-h-36">
        <span className="text-[13px] text-[var(--lm-ink-2)]" aria-live="polite">{chosen.length} chosen</span>
        {(["plan", "limits", "tokens"] as const).map((d) => (
          <button key={d} type="button" className="lm-btn lm-btn-outline" disabled={!chosen.length} onClick={() => setDialog(d)}>
            {d === "plan" ? "Change plan" : d === "limits" ? "Set token limits" : "Give tokens"}
          </button>
        ))}
      </div>
      {error && <div className="mt-10"><ErrorNote>{error}</ErrorNote></div>}
      <div className="mt-10 overflow-x-auto lm-scroll">
        <table className="w-full min-w-[720px] text-left text-[13px]">
          <thead className="text-[12px] text-[var(--lm-ink-3)]">
            <tr className="border-b border-[var(--lm-line)]">
              <th className="py-8 pr-10 w-24"><input type="checkbox" aria-label="Choose everyone shown" checked={all} onChange={() => setPicked(all ? new Set() : new Set(people!.map((p) => p.id)))} /></th>
              <th className="py-8 pr-12 font-medium">Customer</th>
              <th className="py-8 pr-12 font-medium">Plan</th>
              <th className="py-8 pr-12 font-medium">Now</th>
              <th className="py-8 pr-12 font-medium">This week</th>
              <th className="py-8 pr-12 font-medium">This month</th>
              <th className="py-8 font-medium">Extra tokens</th>
            </tr>
          </thead>
          <tbody>
            {(people ?? []).map((p) => (
              <tr key={p.id} className="border-b border-[var(--lm-line)] align-top">
                <td className="py-10 pr-10">
                  <input type="checkbox" aria-label={`Choose ${p.email}`} checked={picked.has(p.id)} onChange={() => setPicked((s) => { const n = new Set(s); if (!n.delete(p.id)) n.add(p.id); return n; })} />
                </td>
                <td className="py-10 pr-12"><div className="font-medium [overflow-wrap:anywhere]">{p.full_name || p.email}</div>{p.full_name && <div className="text-[12px] text-[var(--lm-ink-3)] [overflow-wrap:anywhere]">{p.email}</div>}</td>
                <td className="py-10 pr-12">
                  <div>{name(p.plan_id)}</div>
                  <div className="text-[12px] text-[var(--lm-ink-3)]">
                    {untilText(p)}
                  </div>
                </td>
                <td className="py-10 pr-12 tabular-nums">{p.window_tokens ? `${formatTokens(p.used_window)} of ${formatTokens(p.window_tokens)}` : "No limit"}<div className="text-[12px] text-[var(--lm-ink-3)]">{[p.window_tokens ? `per ${p.window_hours} hours` : "", p.custom ? "own limits" : ""].filter(Boolean).join(", ")}</div></td>
                <td className="py-10 pr-12 tabular-nums">{p.weekly_tokens ? `${formatTokens(p.used_week)} of ${formatTokens(p.weekly_tokens)}` : "No limit"}</td>
                <td className="py-10 pr-12 tabular-nums">{p.monthly_tokens ? `${formatTokens(p.used_month)} of ${formatTokens(p.monthly_tokens)}` : formatTokens(p.used_month)}</td>
                <td className="py-10 tabular-nums">{p.extra_tokens ? formatTokens(p.extra_tokens) : "None"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {people && !people.length && <p className="py-20 text-center text-[13px] text-[var(--lm-ink-3)]">Nobody matches. Try another name or email, or choose All plans.</p>}
        {!people && !error && <p className="py-20 flex justify-center text-[var(--lm-ink-3)]"><Spin on /></p>}
      </div>
      <Dialog open={!!dialog && chosen.length > 0} onClose={() => setDialog(null)} labelledBy="people-change">
        {dialog && <ChangePeople what={dialog} people={chosen} plans={plans} onClose={() => setDialog(null)} onDone={done} />}
      </Dialog>
    </Card>
  );
}

export function ChangePeople({ what, people, plans, onClose, onDone }: { what: "plan" | "limits" | "tokens"; people: Pick<Person, "id" | "email" | "full_name" | "plan_id" | "window_tokens" | "window_hours" | "weekly_tokens" | "monthly_tokens">[]; plans: Pick<Plan, "id" | "name">[]; onClose: () => void; onDone: () => void }) {
  const first = people[0];
  const [plan, setPlan] = useState(first.plan_id ?? plans[0].id);
  const [until, setUntil] = useState("");
  const [own, setOwn] = useState(true);
  const [win, setWin] = useState(tokenText(first.window_tokens));
  const [week, setWeek] = useState(tokenText(first.weekly_tokens));
  const [month, setMonth] = useState(tokenText(first.monthly_tokens));
  const [millions, setMillions] = useState("1");
  const [note, setNote] = useState("");
  const { busy, run } = useRun();
  const who = people.length === 1 ? first.full_name || first.email : `${people.length} customers`;
  const ids = people.map((p) => p.id);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    let ok = false;
    if (what === "plan") {
      ok = await run("save", () => rpc("admin_set_people_plan", { p_users: ids, p_plan: plan || null, p_period: "month", p_until: until ? new Date(`${until}T23:59:59+05:30`).toISOString() : null }), `Plan changed for ${who}.`);
    } else if (what === "limits") {
      const w = tokens(win);
      const k = tokens(week);
      const m = tokens(month);
      if (own && (w === undefined || k === undefined || m === undefined)) return void toast.error("Write tokens as a number, like 500,000 or 500K.");
      ok = await run("save", () => rpc("admin_set_people_limits", own ? { p_users: ids, p_custom: true, p_window_tokens: w, p_weekly_tokens: k, p_monthly_tokens: m } : { p_users: ids, p_custom: false }), `Token limits changed for ${who}.`);
    } else {
      const n = Math.round(Number(millions) * 1_000_000);
      if (!Number.isFinite(n) || !n) return void toast.error("Write how many million tokens, like 1 or 0.5.");
      ok = await run("save", () => rpc("admin_add_tokens", { p_users: ids, p_tokens: n, p_note: note }), `${n > 0 ? "Tokens given to" : "Tokens taken from"} ${who}.`);
    }
    if (ok) onDone();
  };
  return (
    <form onSubmit={save} className="flex flex-col gap-14">
      <h2 id="people-change" className="text-[17px] font-semibold">{what === "plan" ? "Change plan" : what === "limits" ? "Set token limits" : "Give tokens"}: {who}</h2>
      {what === "plan" && (
        <>
          <Field label="Plan">
            {(id) => (
              <select id={id} className="lm-input !h-42" value={plan} onChange={(e) => setPlan(e.target.value)}>
                {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                <option value="">No plan</option>
              </select>
            )}
          </Field>
          {plan && <Field label="Until (empty: no end date)">{(id) => <TextInput id={id} type="date" value={until} onChange={(e) => setUntil(e.target.value)} />}</Field>}
          <p className="text-[12px] leading-[18px] text-[var(--lm-ink-3)]">{plan ? "They get it without paying. If they have a free trial, it is marked as paid." : "With plans on, they choose a plan before they can build again. Their projects stay safe."}</p>
        </>
      )}
      {what === "limits" && (
        <>
          <div className="lm-seg self-start" role="group" aria-label="Which limits">
            <button type="button" data-active={own} aria-pressed={own} onClick={() => setOwn(true)}>Own limits</button>
            <button type="button" data-active={!own} aria-pressed={!own} onClick={() => setOwn(false)}>Same as their plan</button>
          </div>
          {own && (
            <>
              <Field label={people.length === 1 ? `Tokens for every ${first.window_hours} hours` : "Tokens in one usage window"} hint="Write it like 500K. Empty means no hourly limit. The hours are those of their plan.">{(id) => <TextInput id={id} value={win} placeholder="No hourly limit" onChange={(e) => setWin(e.target.value)} />}</Field>
              <Field label="Tokens a week" hint="Write it like 2.5M. Empty means no weekly limit.">{(id) => <TextInput id={id} value={week} placeholder="No weekly limit" onChange={(e) => setWeek(e.target.value)} />}</Field>
              <Field label="Tokens a month" hint="Write it like 5M. Empty means no limit.">{(id) => <TextInput id={id} value={month} placeholder="No limit" onChange={(e) => setMonth(e.target.value)} />}</Field>
            </>
          )}
        </>
      )}
      {what === "tokens" && (
        <>
          <Field label="Million tokens for each person">{(id) => <TextInput id={id} inputMode="decimal" placeholder="1" value={millions} onChange={(e) => setMillions(e.target.value)} />}</Field>
          <Field label="Note for the audit log (optional)">{(id) => <TextInput id={id} value={note} maxLength={200} placeholder="Thank you for waiting" onChange={(e) => setNote(e.target.value)} />}</Field>
          <p className="text-[12px] leading-[18px] text-[var(--lm-ink-3)]">They don’t expire. A minus number, like -1, takes tokens back, for example after a refund.</p>
        </>
      )}
      <div className="mt-6 flex justify-end gap-8">
        <button type="button" className="lm-btn lm-btn-ghost" onClick={onClose}>Cancel</button>
        <button type="submit" className="lm-btn lm-btn-dark" disabled={!!busy}><Spin on={!!busy} /> Save</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- Razorpay and GST

function RazorpayCard({ data, onChanged }: { data: Overview; onChanged: () => void }) {
  const [keyId, setKeyId] = useState("");
  const [secret, setSecret] = useState("");
  const [hook, setHook] = useState("");
  const { busy, run } = useRun();
  const url = `${LUMEN_AUTH_URL}/functions/v1/lumen-billing`;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await run("save", () => billingCall("admin_save_keys", { key_id: keyId, key_secret: secret, webhook_secret: hook }), "Razorpay is connected.")) {
      setKeyId("");
      setSecret("");
      setHook("");
      onChanged();
    }
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: "Disconnect Razorpay?", message: "Customers can’t pay any more, and renewals are no longer noticed here. Automatic payments at Razorpay go on until you cancel them there.", confirmLabel: "Disconnect", danger: true }))) return;
    if (await run("remove", () => billingCall("admin_remove_keys"), "Razorpay is disconnected.")) onChanged();
  };
  return (
    <Card
      title="Razorpay"
      guide="admin-razorpay"
      sub={data.key_id ? `Connected with ${data.key_id}${data.test ? " (test mode)" : ""}. Money goes straight to this Razorpay account.` : "Connect your Razorpay account so customers pay you directly. Automatic payments need Subscriptions to be switched on in your Razorpay account."}
      action={data.key_id && <button type="button" className="lm-btn lm-btn-ghost" disabled={!!busy} onClick={remove}><Spin on={busy === "remove"} /> Disconnect</button>}
    >
      <form onSubmit={save} className="mt-16 grid gap-14 sm:grid-cols-2" autoComplete="off">
        <Field label="Key ID" tip="Like a user name for your Razorpay account. Find it in Razorpay under Account and settings, API keys. It starts with rzp_live, or with rzp_test for trying out.">{(id) => <TextInput id={id} value={keyId} placeholder="rzp_live_…" spellCheck={false} onChange={(e) => setKeyId(e.target.value)} />}</Field>
        <Field label="Key Secret" tip="The password that belongs to the Key ID. Razorpay shows it only once, when you make the key. If you lost it, make a new key there.">{(id) => <PasswordInput id={id} value={secret} autoComplete="new-password" onChange={(e) => setSecret(e.target.value)} />}</Field>
        <Field label={`Webhook secret ${data.webhook ? "(saved)" : "(you choose it)"}`} tip="A password you make up yourself. Type the same one here and in Razorpay, so messages about payments can be trusted. Without it, renewals are noticed late.">{(id) => <PasswordInput id={id} value={hook} autoComplete="new-password" onChange={(e) => setHook(e.target.value)} />}</Field>
        <div className="flex items-end">
          <button type="submit" className="lm-btn lm-btn-dark !h-42" disabled={!!busy || !keyId.trim() || !secret.trim()}><Spin on={busy === "save"} /> {data.key_id ? "Replace keys" : "Check and connect"}</button>
        </div>
      </form>
      <div className="mt-16 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">
        <p>In Razorpay, under Webhooks, add this address with the same webhook secret, and tick the subscription events, order.paid and payment.captured:</p>
        <div className="mt-8 flex items-center gap-8">
          <code className="min-w-0 flex-1 rounded-8 bg-[var(--lm-chip)] px-10 py-8 text-[12px] [overflow-wrap:anywhere]">{url}</code>
          <button type="button" className="lm-btn lm-btn-outline" onClick={() => void navigator.clipboard.writeText(url).then(() => toast.success("Copied."), () => toast.error("Could not copy."))}><Copy className="w-13 h-13" /> Copy</button>
        </div>
        <p className="mt-8 text-[12px] text-[var(--lm-ink-3)]">Your secrets are kept encrypted and never shown again.</p>
      </div>
    </Card>
  );
}

function SellerCard({ seller, onSaved }: { seller: Seller | null; onSaved: () => void }) {
  const [f, setF] = useState({ name: seller?.name ?? "", address: seller?.address ?? "", gstin: seller?.gstin ?? "", sac: seller?.sac ?? "", rate: String(seller?.rate ?? 18), prefix: seller?.prefix ?? "AIS", email: seller?.email ?? "" });
  const { busy, run } = useRun();
  const gstin = f.gstin.toUpperCase().replace(/\s/g, "");
  const bad = gstin.length >= 15 && !gstinOk(gstin);
  const box = (k: keyof typeof f, label: string, placeholder = "", tip?: string) => <Field label={label} tip={tip}>{(id) => <TextInput id={id} value={f[k]} placeholder={placeholder} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</Field>;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gstinOk(gstin)) return void toast.error("This GST number isn’t right. Check all 15 letters and digits.");
    if (await run("save", () => rpc("admin_save_seller", { p_seller: { ...f, gstin } }), "GST details saved. New invoices use them.")) onSaved();
  };
  return (
    <Card title="Your GST details" sub="Printed on every invoice. Ask your accountant for the SAC code and to check the first invoice. Invoices already made don’t change.">
      <form onSubmit={save} className="mt-16 grid gap-14 sm:grid-cols-2">
        {box("name", "Business name")}
        <Field label={`GST number${gstinOk(gstin) ? ` (${GST_STATES[gstin.slice(0, 2)] ?? ""})` : ""}`} error={bad ? "This GST number isn’t right. Check all 15 letters and digits." : undefined}>
          {(id, by) => <TextInput id={id} aria-describedby={by} invalid={bad} value={f.gstin} placeholder="15 letters and digits" spellCheck={false} onChange={(e) => setF({ ...f, gstin: e.target.value })} />}
        </Field>
        {box("address", "Business address")}
        {box("email", "Email on invoices (optional)")}
        {box("sac", "SAC code", "4 to 8 digits", "The number the government uses for the kind of service you sell. It must be on GST invoices. Ask your accountant which one is yours.")}
        {box("rate", "GST rate (%)")}
        {box("prefix", "Start of invoice numbers", "AIS", "Letters in front of every invoice number, so you can tell these invoices from your others.")}
        <div className="flex items-end"><button type="submit" className="lm-btn lm-btn-dark !h-42" disabled={!!busy || bad}><Spin on={!!busy} /> Save GST details</button></div>
      </form>
    </Card>
  );
}

function FreeConnectors({ names, onSaved }: { names: string[]; onSaved: () => void }) {
  const [text, setText] = useState([...names].sort().join(", "));
  const { busy, run } = useRun();
  const save = async () => {
    if (await run("save", () => rpc("admin_set_free_connectors", { p_names: text.split(/[,\n]/) }), "Connectors saved.")) onSaved();
  };
  return (
    <Card title="Connectors in Core" sub="Names, separated by commas. Every CRM, payment, email, SMS and marketing app is included too. Anything else asks people to upgrade to Pro.">
      <textarea className="lm-input !h-auto py-10 mt-14" rows={5} aria-label="Connectors in Core" value={text} onChange={(e) => setText(e.target.value)} />
      <button type="button" className="lm-btn lm-btn-dark mt-10" disabled={!!busy} onClick={save}><Spin on={!!busy} /> Save connectors</button>
    </Card>
  );
}

function PaymentsList({ data }: { data: Overview }) {
  const name = (id: string | null) => data.plans.find((p) => p.id === id)?.name ?? "Plan";
  return (
    <Card title="Latest payments" sub={data.payments.length ? undefined : "No payments yet. Each one shows here as soon as a customer pays, with its invoice."}>
      {data.payments.some((p) => !p.invoice_no) && <div className="mt-12"><InfoNote>Payments made before your GST details were saved have no invoice.</InfoNote></div>}
      <ul className="mt-10 divide-y divide-[var(--lm-line)]">
        {data.payments.map((p) => (
          <li key={p.id} className="py-10 flex flex-wrap items-center justify-between gap-10 text-[13px]">
            <div className="min-w-0">
              <div className="font-medium [overflow-wrap:anywhere]">{p.email}</div>
              <div className="text-[12px] text-[var(--lm-ink-3)]">
                {p.kind === "tokens" ? `${formatTokens(p.tokens ?? 0)} extra tokens` : `${name(p.plan_id)}, ${periodOf(p.period).label.toLowerCase()}`} · {day(p.paid_at)}{p.test ? " · Test" : ""}{p.invoice_no ? ` · ${p.invoice_no}` : ""}
              </div>
            </div>
            <div className="flex items-center gap-10">
              <span className="font-medium tabular-nums">{rupees(p.amount)}</span>
              {p.invoice_no && p.invoice && <button type="button" className="lm-btn lm-btn-outline !h-30" onClick={() => downloadInvoice(p.invoice_no!, p.invoice!)} aria-label={`Download invoice ${p.invoice_no}`}><Download className="w-13 h-13" /></button>}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
