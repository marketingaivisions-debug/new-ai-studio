"use client";

import LearnButton from '@/components/lovable/guide/LearnButton';
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Download, ExternalLink, FolderOpen, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, ErrorNote } from "@/components/auth/AuthUI";
import { formatTokens } from "@/lib/ai/company-ai";
import { authClient, timeAgo } from "@/lib/auth/browser";
import { downloadInvoice } from "@/lib/invoice-pdf";
import { day, periodOf, rupees, type Invoice, type Period, type Plan, type PlanInfo } from "@/lib/plans";
import { ChangePeople } from "./PlansAdmin";
import { Switch } from "./more/ui";

/**
 * Admin -> User management -> one account: its plan and tokens, which features it has, its limits, projects, payments,
 * sign-in and history. Changes are checked and written to the audit log by the database
 * (supabase/migrations/20261226100000_accounts.sql).
 */

const FEATURES = [
  { group: "AI", key: "own_ai", name: "Own AI key or subscription", hint: "They can build with their own API key or AI plan. When off, they build with AI STUDIO CORE only." },
  { group: "Websites", key: "publish", name: "Publishing", hint: "Put projects online and change their address. Websites that are already online stay online." },
  { group: "Websites", key: "domains", name: "Own domains", hint: "Connect a domain they bought. Domains that are already connected keep working." },
  { group: "Websites", key: "download", name: "Code download", hint: "Download a project as a ZIP file." },
  { group: "Connections", key: "connectors", name: "Connectors", hint: "Connect outside services, such as Google Sheets or WhatsApp. When off, services they connected stop working in their apps until you turn this on again." },
  { group: "Connections", key: "all_connectors", name: "Every connector", hint: "When off, only the basic list (websites, funnels, payments, marketing and CRM)." },
  { group: "Connections", key: "github", name: "GitHub", hint: "Send the code of their projects to GitHub." },
  { group: "Inside their apps", key: "cloud", name: "Cloud", hint: "A database, sign-in and file storage for new apps. Apps that have it keep it." },
  { group: "Inside their apps", key: "payments", name: "Payments", hint: "Turn on taking money in an app, and add products and payment keys. Apps that already take payments keep doing so." },
  { group: "Inside their apps", key: "chat", name: "Chat widgets", hint: "Add and change chat widgets. Widgets on their websites stay, and they can still answer." },
] as const;
type Feature = (typeof FEATURES)[number]["key"];

const CAPS = [
  { key: "projects", name: "Projects", hint: "Saved projects" },
  { key: "sites", name: "Websites", hint: "Published websites" },
  { key: "domains", name: "Own domains", hint: "Domains on all their websites together" },
  { key: "backends", name: "Cloud backends", hint: "Apps with their own database and sign-in" },
] as const;
type Cap = (typeof CAPS)[number]["key"];

interface Account {
  person: { id: string; email: string; full_name: string | null; role: string; status: string; created_at: string; last_login_at: string | null; ai_paused: boolean; ai_paused_reason: string | null };
  plans_on: boolean;
  /** Null while plans are off */
  plan: PlanInfo | null;
  member: { plan_id: string; name: string; period: Period | null; until: string | null; source: "admin" | "razorpay"; cancel_at_end: boolean; renews: boolean } | null;
  usage: { window_tokens: number | null; monthly_tokens: number | null; custom: boolean; window_hours: number; used_window: number; weekly_tokens: number | null; used_week: number; window_ends: string | null; week_ends: string | null; used_month: number; month_ends: string; extra_tokens: number };
  /** Only what an admin changed */
  changes: Partial<Record<Feature, boolean>>;
  caps: Partial<Record<Cap, number>>;
  defaults: Record<Feature, boolean>;
  counts: Record<Cap, number>;
  projects: { id: string; name: string; updated_at: string; url: string | null; address: string | null; site_status: string | null }[];
  /** Null: this admin's role doesn't see money, or the audit log */
  payments: { id: string; kind: "plan" | "tokens"; plan_id: string | null; period: Period | null; tokens: number | null; amount: number; test: boolean; paid_at: string; invoice_no: string | null; invoice: Invoice | null }[] | null;
  log: AccountLogRow[] | null;
}
export type AccountLogRow = { id: string; actor_email: string | null; action: string; target_email: string | null; details: Record<string, unknown> | null; created_at: string };

type Section = "overview" | "plan" | "features" | "limits" | "projects" | "payments" | "security" | "activity";

const Box = ({ title, sub, action, children }: { title: string; sub?: React.ReactNode; action?: React.ReactNode; children?: React.ReactNode }) => (
  <section className="lm-card p-20" aria-label={title}>
    <div className="flex flex-wrap items-start justify-between gap-12">
      <div className="min-w-0 flex-1">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {sub && <p className="mt-4 text-[13px] leading-[19px] text-[var(--lm-ink-2)]">{sub}</p>}
      </div>
      {action}
    </div>
    {children}
  </section>
);

/** "Tue, 5 Jan, 4:00 pm" in India */
const moment = (iso: string) => new Date(iso).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

function Use({ label, used, limit, note }: { label: string; used: number; limit: number | null; note?: string }) {
  const share = limit ? Math.min(100, (used / limit) * 100) : 0;
  return (
    <div>
      <div className="flex flex-wrap justify-between gap-x-12 text-[13px]">
        <span className="text-[var(--lm-ink-2)]">{label}</span>
        <span className="font-medium tabular-nums">{formatTokens(used)}{limit !== null ? ` of ${formatTokens(limit)}` : ""}</span>
      </div>
      {limit !== null && (
        <div className="mt-6 h-6 rounded-full bg-[var(--lm-chip)] overflow-hidden" role="img" aria-label={`${Math.round(share)}% used`}>
          <div className={`h-full rounded-full ${share >= 90 ? "bg-[var(--lm-warn-ink)]" : "bg-[var(--lm-brand)]"}`} style={{ width: `${share}%` }} />
        </div>
      )}
      <p className="mt-4 text-[12px] text-[var(--lm-ink-3)]">{limit === null ? "No limit" : note}</p>
    </div>
  );
}

export default function AccountAdmin({
  id,
  revision,
  can,
  onBack,
  onChanged,
  actions,
  security,
  log,
}: {
  id: string;
  /** Changes when something about the person changed elsewhere on the page */
  revision: unknown;
  can: (p: string) => boolean;
  onBack: () => void;
  onChanged: () => void;
  /** "Switch to account" */
  actions?: React.ReactNode;
  /** Status, role, sign-in help, AI plan and login history */
  security: React.ReactNode;
  log: (rows: AccountLogRow[]) => React.ReactNode;
}) {
  const [a, setA] = useState<Account | null>(null);
  const [error, setError] = useState("");
  const [section, setSection] = useState<Section>("overview");
  const [busy, setBusy] = useState("");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [dialog, setDialog] = useState<"plan" | "limits" | "tokens" | null>(null);
  const manage = can("settings.manage");

  const load = useCallback(async () => {
    const { data, error } = await authClient()!.rpc("admin_account", { p_user: id });
    if (error) return setError(error.message);
    setError("");
    setA(data as Account);
  }, [id]);
  useEffect(() => void load(), [load, revision]);
  useEffect(() => {
    if (manage) void authClient()!.rpc("admin_plans").then(({ data }) => setPlans((data as { plans?: Plan[] } | null)?.plans ?? []));
  }, [manage]);

  const back = (
    <button type="button" className="lm-btn lm-btn-ghost !px-0 hover:!bg-transparent" onClick={onBack}>
      <ArrowLeft className="w-14 h-14" aria-hidden /> All accounts
    </button>
  );
  if (!a) {
    return (
      <div className="max-w-[960px] mx-auto">
        {back}
        <div className="mt-16">{error ? <ErrorNote>{error}</ErrorNote> : <p className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)]"><Loader2 className="w-14 h-14 animate-spin" aria-hidden /> Opening the account…</p>}</div>
      </div>
    );
  }

  const p = a.person;
  const who = p.full_name || p.email;
  const customer = p.role === "customer";
  const save = async (key: string, features: Partial<Record<Feature, boolean | null>>, caps: Partial<Record<Cap, number | null>>, done: string) => {
    setBusy(key);
    const { error } = await authClient()!.rpc("admin_set_account", { p_user: id, p_features: features, p_caps: caps });
    if (error) toast.error(error.message);
    else {
      toast.success(done);
      await load();
    }
    setBusy("");
    return !error;
  };
  const on = (f: Feature) => a.changes[f] ?? a.defaults[f];
  const planName = a.member?.name ?? "No plan";
  const planNote = !a.member
    ? a.plans_on ? "They choose a plan before they can build." : "Plans are off, so nothing changes for them yet."
    : a.member.source === "razorpay"
      ? `${periodOf(a.member.period).label}, ${a.member.renews ? "renews" : "ends"} ${a.member.until ? day(a.member.until) : ""}`
      : a.member.until ? `Given by an admin until ${day(a.member.until)}` : "Given by an admin, no end date";

  const sections: { id: Section; label: string }[] = [
    { id: "overview", label: "Overview" },
    ...(customer
      ? ([
          { id: "plan", label: "Plan & tokens" },
          { id: "features", label: "Features" },
          { id: "limits", label: "Limits" },
        ] as const)
      : []),
    { id: "projects", label: "Projects" },
    ...(a.payments && customer ? [{ id: "payments" as const, label: "Payments" }] : []),
    { id: "security", label: "Sign-in & AI access" },
    ...(a.log ? [{ id: "activity" as const, label: "Activity" }] : []),
  ];

  const usage = (
    <div className="mt-16 grid gap-18 sm:grid-cols-3">
      <Use label={`These ${a.usage.window_hours} hours`} used={a.usage.used_window} limit={a.usage.window_tokens} note={a.usage.window_ends ? `Starts again ${moment(a.usage.window_ends)}` : 'Starts with their next build'} />
      <Use label="This week" used={a.usage.used_week} limit={a.usage.weekly_tokens} note={a.usage.week_ends ? `Starts again ${moment(a.usage.week_ends)}` : 'Starts with their next build'} />
      <Use label="This month" used={a.usage.used_month} limit={a.usage.monthly_tokens} note={`A new month starts ${day(a.usage.month_ends)}`} />
    </div>
  );
  const changedCount = FEATURES.filter((f) => a.changes[f.key] !== undefined).length;

  return (
    <div className="max-w-[960px] mx-auto">
      {back}
      <div className="mt-10 flex flex-wrap items-center justify-between gap-14">
        <div className="min-w-0">
          <h1 className="text-[22px] leading-[28px] font-semibold tracking-tight [overflow-wrap:anywhere]">{who}</h1>
          <p className="mt-2 text-[13px] text-[var(--lm-ink-2)] [overflow-wrap:anywhere]">{p.full_name ? p.email : ""}</p>
          <LearnButton guide="admin-account" className="mt-10" />
        </div>
        {actions}
      </div>

      <div className="mt-18 border-b border-[var(--lm-line)] flex gap-4 overflow-x-auto lm-scroll" role="tablist" aria-label={`Account of ${who}`}>
        {sections.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            id={`account-tab-${s.id}`}
            aria-selected={section === s.id}
            aria-controls="account-section"
            onClick={(e) => {
              setSection(s.id);
              e.currentTarget.scrollIntoView({ block: "nearest", inline: "center" });
            }}
            className={`h-38 px-12 text-[13px] whitespace-nowrap ${section === s.id ? "shadow-[inset_0_-2px_0_var(--lm-brand)] font-medium text-[var(--lm-ink)]" : "text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)]"}`}
          >
            {s.label}
          </button>
        ))}
      </div>
      {error && <div className="mt-14"><ErrorNote>{error}</ErrorNote></div>}

      <div id="account-section" role="tabpanel" aria-labelledby={`account-tab-${section}`} className="mt-18 flex flex-col gap-16">
        {section === "overview" && (
          <>
            {p.ai_paused && <p role="status" className="rounded-10 border border-[var(--lm-warn-line)] bg-[var(--lm-warn-bg)] px-14 py-10 text-[13px] text-[var(--lm-warn-ink)]">AI is paused for this account.{p.ai_paused_reason ? ` Reason: ${p.ai_paused_reason}` : ""} Resume it under Sign-in &amp; AI access.</p>}
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-12">
              {[
                ["Plan", customer ? planName : "Admin, no plan"],
                ["Projects", a.counts.projects],
                ["Websites", a.counts.sites],
                ["Last sign-in", timeAgo(p.last_login_at)],
              ].map(([label, value]) => (
                <div key={label} className="lm-card px-16 py-14">
                  <dt className="text-[12px] text-[var(--lm-ink-3)]">{label}</dt>
                  <dd className="mt-4 text-[16px] font-semibold [overflow-wrap:anywhere]">{value}</dd>
                </div>
              ))}
            </dl>
            <Box title="Tokens" sub={customer ? undefined : "Super Admins have no token limits."}>{usage}</Box>
            {customer && (
              <Box title="Changed for this account" sub={changedCount || Object.keys(a.caps).length ? undefined : "Nothing. This account follows its plan."}>
                {(changedCount > 0 || Object.keys(a.caps).length > 0) && (
                  <ul className="mt-10 flex flex-col gap-6 text-[13px]">
                    {FEATURES.filter((f) => a.changes[f.key] !== undefined).map((f) => <li key={f.key}>{f.name}: <span className="font-medium">{a.changes[f.key] ? "on" : "off"}</span></li>)}
                    {CAPS.filter((c) => a.caps[c.key] !== undefined).map((c) => <li key={c.key}>{c.name}: <span className="font-medium">at most {a.caps[c.key]}</span></li>)}
                  </ul>
                )}
              </Box>
            )}
          </>
        )}

        {section === "plan" && (
          <>
            <Box title={planName} sub={planNote} action={manage && <button type="button" className="lm-btn lm-btn-outline" disabled={!plans.length} onClick={() => setDialog("plan")}>Change plan</button>} />
            <Box
              title="Token limits"
              sub={a.usage.custom ? "This account has its own limits." : a.plan ? "Same as their plan." : "Same as everyone."}
              action={manage && <button type="button" className="lm-btn lm-btn-outline" onClick={() => setDialog("limits")}>Set token limits</button>}
            >
              {usage}
            </Box>
            <Box
              title={`Extra tokens: ${a.usage.extra_tokens ? formatTokens(a.usage.extra_tokens) : "none"}`}
              sub="Used once the limits above are reached. They don’t expire."
              action={manage && <button type="button" className="lm-btn lm-btn-outline" onClick={() => setDialog("tokens")}>Give tokens</button>}
            />
          </>
        )}

        {section === "features" &&
          [...new Set(FEATURES.map((f) => f.group))].map((group) => (
            <Box key={group} title={group}>
              <ul className="mt-8 divide-y divide-[var(--lm-line)]">
                {FEATURES.filter((f) => f.group === group).map((f) => {
                  const own = a.changes[f.key] !== undefined;
                  // "Every connector" means nothing while connectors are off
                  const idle = f.key === "all_connectors" && !on("connectors");
                  return (
                    <li key={f.key} className="py-12 flex items-start justify-between gap-16">
                      <div className="min-w-0">
                        <div className="text-[14px] font-medium">{f.name}</div>
                        <p className="mt-2 text-[12px] leading-[18px] text-[var(--lm-ink-2)]">{f.hint}</p>
                        <p className="mt-4 text-[12px] text-[var(--lm-ink-3)]">
                          {own ? "Changed for this account." : a.plan ? "Follows their plan." : "On for everyone."}{" "}
                          {own && manage && (
                            <button type="button" className="font-medium text-[var(--lm-ink)] underline underline-offset-2" disabled={!!busy} onClick={() => void save(f.key, { [f.key]: null }, {}, `${f.name} is back to the usual setting.`)}>
                              Undo
                            </button>
                          )}
                        </p>
                      </div>
                      <Switch on={on(f.key)} label={f.name} disabled={!manage || !!busy || idle} onChange={(next) => void save(f.key, { [f.key]: next === a.defaults[f.key] ? null : next }, {}, `${f.name} is ${next ? "on" : "off"} for ${who}.`)} />
                    </li>
                  );
                })}
              </ul>
            </Box>
          ))}

        {section === "limits" && <Limits key={JSON.stringify(a.caps)} caps={a.caps} counts={a.counts} disabled={!manage || !!busy} busy={busy === "caps"} onSave={(caps) => save("caps", {}, caps, `Limits saved for ${who}.`)} />}

        {section === "projects" && (
          <Box title={a.counts.projects === 1 ? "1 project" : `${a.counts.projects} projects`} sub={a.counts.projects > a.projects.length ? `The newest ${a.projects.length} are shown.` : a.projects.length ? undefined : "Nothing built yet."}>
            {a.projects.length > 0 && (
              <ul className="mt-8 divide-y divide-[var(--lm-line)]">
                {a.projects.map((x) => (
                  <li key={x.id} className="py-10 flex items-center gap-12 text-[13px]">
                    <FolderOpen className="w-16 h-16 shrink-0 text-[var(--lm-ink-3)]" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium [overflow-wrap:anywhere]">{x.name}</div>
                      <div className="text-[12px] text-[var(--lm-ink-3)]">Changed {timeAgo(x.updated_at)}{x.site_status ? "" : ", not published"}</div>
                    </div>
                    {x.url && x.site_status === "live" && (
                      <a href={x.url} target="_blank" rel="noopener noreferrer" className="lm-btn lm-btn-outline !h-30 shrink-0" aria-label={`Open the website of ${x.name}`}>
                        <ExternalLink className="w-14 h-14" aria-hidden /> Website
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Box>
        )}

        {section === "payments" && a.payments && (
          <Box title="Payments" sub={a.payments.length ? undefined : "No payments yet."}>
            {a.payments.length > 0 && (
              <ul className="mt-8 divide-y divide-[var(--lm-line)]">
                {a.payments.map((x) => (
                  <li key={x.id} className="py-10 flex items-center gap-12 text-[13px]">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">
                        {x.kind === "tokens" ? `${formatTokens(x.tokens ?? 0)} extra tokens` : `${plans.find((q) => q.id === x.plan_id)?.name ?? "Plan"}, ${periodOf(x.period).label.toLowerCase()}`}
                        {x.test ? " (test)" : ""}
                      </div>
                      <div className="text-[12px] text-[var(--lm-ink-3)]">{day(x.paid_at)}{x.invoice_no ? `, invoice ${x.invoice_no}` : ""}</div>
                    </div>
                    <span className="tabular-nums font-medium">{rupees(x.amount)}</span>
                    {x.invoice && x.invoice_no && (
                      <button type="button" className="lm-btn lm-btn-ghost lm-icon-btn" aria-label={`Download invoice ${x.invoice_no}`} title="Download invoice" onClick={() => void downloadInvoice(x.invoice_no!, x.invoice!)}>
                        <Download className="w-14 h-14" aria-hidden />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Box>
        )}

        {section === "security" && security}
        {section === "activity" && a.log && <Box title="Activity" sub={a.log.length ? "What was changed on this account, and by whom." : "Nothing has been changed on this account yet."}>{a.log.length > 0 && log(a.log)}</Box>}
      </div>

      <Dialog open={!!dialog} onClose={() => setDialog(null)} labelledBy="people-change">
        {dialog && (
          <ChangePeople
            what={dialog}
            people={[{ id, email: p.email, full_name: p.full_name, plan_id: a.member?.plan_id ?? null, window_tokens: a.usage.window_tokens, window_hours: a.usage.window_hours, weekly_tokens: a.usage.weekly_tokens, monthly_tokens: a.usage.monthly_tokens }]}
            plans={plans}
            onClose={() => setDialog(null)}
            onDone={() => {
              setDialog(null);
              void load();
              onChanged();
            }}
          />
        )}
      </Dialog>
    </div>
  );
}

function Limits({ caps, counts, disabled, busy, onSave }: { caps: Account["caps"]; counts: Account["counts"]; disabled: boolean; busy: boolean; onSave: (caps: Partial<Record<Cap, number | null>>) => Promise<boolean> }) {
  const [f, setF] = useState(() => Object.fromEntries(CAPS.map((c) => [c.key, caps[c.key]?.toString() ?? ""])) as Record<Cap, string>);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (CAPS.some((c) => f[c.key].trim() && !/^\d{1,4}$/.test(f[c.key].trim()))) return void toast.error("Write a whole number from 0 to 9999, or leave it empty for no limit.");
    void onSave(Object.fromEntries(CAPS.map((c) => [c.key, f[c.key].trim() ? Number(f[c.key]) : null])));
  };
  return (
    <Box title="How much they can have" sub="Leave a box empty for no limit of their own. A lower limit never deletes anything: they just can’t add more.">
      <form onSubmit={submit} className="mt-16 grid gap-16 sm:grid-cols-2">
        {CAPS.map((c) => (
          <label key={c.key} className="flex flex-col gap-6">
            <span className="text-[13px] font-medium">{c.name}</span>
            <input className="lm-input" inputMode="numeric" placeholder="No limit" value={f[c.key]} disabled={disabled} aria-describedby={`cap-${c.key}`} onChange={(e) => setF({ ...f, [c.key]: e.target.value })} />
            <span id={`cap-${c.key}`} className="text-[12px] text-[var(--lm-ink-3)]">{c.hint}. They have {counts[c.key]} now.</span>
          </label>
        ))}
        <div className="sm:col-span-2">
          <button type="submit" className="lm-btn lm-btn-dark" disabled={disabled}>{busy && <Loader2 className="w-14 h-14 animate-spin" aria-hidden />} Save limits</button>
        </div>
      </form>
    </Box>
  );
}

/** The words of the audit log for a change made here */
export function accountChangeText(d: Record<string, unknown>): string[] {
  const names = Object.fromEntries([...FEATURES, ...CAPS].map((x) => [x.key, x.name])) as Record<string, string>;
  const before = (d.before ?? {}) as { caps?: Record<string, unknown> };
  const caps = Object.entries((d.caps ?? {}) as Record<string, unknown>).filter(([k, v]) => (before.caps?.[k] ?? null) !== v);
  return [
    ...Object.entries((d.features ?? {}) as Record<string, unknown>).map(([k, v]) => `${names[k] ?? k}: ${v === null ? "same as their plan" : v ? "on" : "off"}`),
    ...caps.map(([k, v]) => `${k === "domains" ? "Own domains" : names[k] ?? k}: ${v === null ? "no limit" : `at most ${String(v)}`}`),
  ];
}
