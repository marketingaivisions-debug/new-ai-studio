"use client";

import type { GuideId } from '@/lib/guide/guides';
import LearnButton from '@/components/lovable/guide/LearnButton';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  Download,
  LogIn,
  Gift,
  Globe,
  KeyRound,
  LayoutDashboard,
  Loader2,
  LogOut,
  MailCheck,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Rocket,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from "lucide-react";
import Logo from "@/components/lovable/Logo";
import AccountMenu from "@/components/lovable/AccountMenu";
import HostingCard from "@/components/lovable/HostingCard";
import FreeAiAdminCard from "@/components/lovable/FreeAiAdminCard";
import PlansAdmin from "@/components/lovable/PlansAdmin";
import CompanyAiAdminCard from "@/components/lovable/CompanyAiAdminCard";
import { rupees } from "@/lib/plans";
import { formatWhen, trialLength, type TrialUnit } from "@/lib/trials";
import { TrialChip, TrialsTab, UserTrialSection, useTrialsFor } from "@/components/lovable/TrialsAdmin";
import { usePlanMode } from "@/components/lovable/usePlanMode";
import { Dialog, ErrorNote, PasswordChecklist, TextInput } from "@/components/auth/AuthUI";
import { appConfig, modelAccessName, OTHER_MODELS, STUDIO_MODELS } from "@/config/app.config";
import { brand } from "@/config/brand";
import AccountAdmin, { accountChangeText, type AccountLogRow } from "@/components/lovable/AccountAdmin";
import { adminCall, generatePassword } from "@/lib/auth/admin-client";
import { switchToAccount } from "@/lib/auth/visit";
import { authClient, describeDevice, passwordIsStrong, timeAgo, useLumenProfile } from "@/lib/auth/browser";
import { ROLE_LABEL, type LumenRole, type LumenStatus } from "@/lib/auth/config";

type Tab = "overview" | "users" | "trials" | "plans" | "ai" | "audit" | "settings";
type Stats = Record<
  | "total"
  | "pending"
  | "approved"
  | "suspended"
  | "rejected"
  | "new_7d"
  | "signed_in_now"
  | "logins_24h"
  | "admins"
  | "claude_connected"
  | "ai_paused"
  | "ai_assigned"
  | "ai_shared"
  | "builds_7d"
  | "sites_live"
  | "custom_domains",
  number
>;
type AdminUser = {
  id: string;
  email: string;
  full_name: string | null;
  role: LumenRole;
  status: LumenStatus;
  status_reason: string | null;
  email_verified: boolean;
  created_at: string;
  approved_at: string | null;
  last_login_at: string | null;
  signed_in: boolean;
  device: string | null;
  ai_paused: boolean;
  ai_paused_reason: string | null;
  claude_state: ClaudeState | null;
  claude_email: string | null;
  claude_plan: string | null;
  claude_checked_at: string | null;
  claude_builds: number;
  claude_last_build_at: string | null;
  /** The AI account (plan login email) linked to them: the one they connected themselves, one person per account */
  assigned_ai_email: string | null;
  /** How many other people have the same AI account connected */
  ai_shared: number;
  /** An admin lets them build with the workspace AI key (Super Admins always may, without this) */
  workspace_ai: boolean;
  /** Their monthly build limit with the workspace AI key; null means no limit */
  workspace_ai_limit: number | null;
  /** Their builds with the workspace AI key this month (UTC) */
  workspace_ai_builds: number;
  workspace_ai_last_build_at: string | null;
  must_change_password: boolean;
  created_by_email: string | null;
  total_count: number;
};
type ClaudeState = "connected" | "signed_out" | "not_installed" | "api_key";
const CLAUDE_LABEL: Record<ClaudeState | "never", string> = {
  connected: "Connected",
  signed_out: "Signed out",
  not_installed: "Not installed",
  api_key: "Uses an API key",
  never: "Not connected",
};
const planLabel = (p: string | null) => {
  const name = p?.replace(/^claude[\s_-]*/i, "").replace(/_/g, " ").trim();
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : null;
};
type AuditRow = { id: string; actor_email: string | null; action: string; target_email: string | null; details: Record<string, unknown>; created_at: string };
type LoginRow = { event: string; ip: string | null; user_agent: string | null; created_at: string };

const PAGE_SIZE = 20;
const STATUS_STYLE: Record<LumenStatus, string> = {
  pending: "bg-[var(--lm-warn-bg)] text-[var(--lm-warn-ink)]",
  approved: "bg-[var(--lm-ok-bg)] text-[var(--lm-ok-ink)]",
  suspended: "bg-[var(--lm-danger-bg)] text-[var(--lm-danger-ink)]",
  rejected: "bg-[var(--lm-chip)] text-[var(--lm-ink-2)]",
};
const STATUS_LABEL: Record<LumenStatus, string> = { pending: "Pending", approved: "Approved", suspended: "Suspended", rejected: "Rejected" };
const EVENT_LABEL: Record<string, string> = {
  login: "Signed in",
  logout: "Signed out",
  replaced_other_device: "Signed in, earlier sign-in logged out",
  signed_out_by_other_device: "Logged out by a newer sign-in",
  blocked_pending: "Sign-in blocked: waiting for approval",
  blocked_rejected: "Sign-in blocked: not approved",
  blocked_suspended: "Sign-in blocked: suspended",
  signed_out_by_admin: "Signed out by an admin",
  password_changed: "Chose their own password",
};
const AUDIT_LABEL: Record<string, string> = {
  "user.created": "Added account",
  "user.approved": "Approved account",
  "user.rejected": "Rejected account",
  "user.suspended": "Suspended account",
  "user.reactivated": "Reactivated account",
  "user.role_changed": "Changed role",
  "user.signed_out": "Signed user out",
  "user.deleted": "Deleted account",
  "user.password_set": "Set a temporary password",
  "user.email_verified": "Marked email as verified",
  "user.ai_paused": "Paused AI",
  "user.ai_resumed": "Resumed AI",
  "user.ai_account_assigned": "Assigned AI account",
  "user.ai_account_linked": "Connected their own AI account",
  "user.ai_account_released": "Freed AI account",
  "user.ai_plan_signed_out": "Signed out AI plan on the server",
  "settings.ai_account_removed": "Removed a saved AI account",
  "user.workspace_ai": "Changed workspace AI key access",
  "user.trial_granted": "Gave a free trial",
  "user.trial_extended": "Extended a free trial",
  "user.trial_shortened": "Shortened a free trial",
  "user.trial_expiry_changed": "Changed a free trial's end date",
  "user.trial_revoked": "Revoked a free trial",
  "user.trial_converted": "Marked a trial user as paid",
  "settings.workspace_ai_key": "Changed the workspace AI key",
  "settings.free_ai_key": "Changed the Free AI OpenRouter key",
  "settings.free_ai": "Changed Free AI",
  "settings.company_ai_key": "Changed a company AI key",
  "settings.company_ai": "Changed company AI or its token limits",
  "user.company_ai_limit": "Changed someone's company AI token limits",
  "settings.company_ai_payg": "Changed company AI pay-per-use",
  "settings.company_ai_team": "Changed company-wide AI limits",
  "user.company_ai_payg": "Changed someone's pay-per-use access",
  "user.company_ai_payment": "Recorded a company AI pay-per-use payment",
  "settings.require_claude_code": "Changed the own AI plan rule",
  "settings.require_assigned_ai": "Changed the assigned AI account rule",
  "settings.auto_link_ai": "Changed automatic AI account linking",
  "settings.ai_accounts_self_service": "Let everyone connect their own AI plan",
  "settings.model_access": "Changed which models each role can use",
  "settings.hosting_connected": "Connected the workspace's hosting",
  "settings.hosting_removed": "Disconnected the workspace's hosting",
  "settings.sites_domain": "Changed the domain for site addresses",
  "settings.plans": "Turned plans on or off",
  "settings.plan": "Changed a plan",
  "settings.plan_connectors": "Changed the connectors in Core",
  "settings.razorpay": "Changed the Razorpay account",
  "settings.invoice_details": "Changed the GST details for invoices",
  "user.account_rules": "Changed an account's features or limits",
  "user.plan": "Changed someone's plan",
  "user.extra_tokens": "Gave or took extra tokens",
  "billing.plan_paid": "Paid for a plan",
  "billing.plan_cancelled": "A plan stopped renewing",
  "billing.tokens_bought": "Bought extra tokens",
  "guest.started": "Switched to a customer's account",
  "guest.extended": "Added time in a customer's account",
  "guest.opened_project": "Opened a customer's project",
  "guest.changed": "Changed something in a customer's account",
  "guest.ended": "Left a customer's account",
};
/** What was changed in a visit; anything else is a server action, named by its own words */
const GUEST_CHANGE: Record<string, string> = {
  project_created: "Created a project",
  project_saved: "Saved a project's code",
  project_renamed: "Renamed a project",
  project_deleted: "Deleted a project",
  project_pinned: "Pinned or unpinned a project",
  project_linked: "Changed what a project is connected to",
  project_chat_cleared: "Cleared a project's chat",
  site_details: "Changed a site",
  account_name: "Changed the account's name",
  publish: "Published a site",
  unpublish: "Took a site offline",
  delete_site: "Deleted a site",
  create_site: "Created a site",
  set_address: "Changed a site's address",
  add_domain: "Added a domain",
  remove_domain: "Removed a domain",
  set_connector: "Connected a service",
  remove_connector: "Disconnected a service",
  remove_secret: "Removed a stored key",
  host_connect: "Connected hosting",
  host_disconnect: "Disconnected hosting",
};
function guestChange(what: string) {
  const plain = what.replace(/^owner\./, "").replace(/_/g, " ");
  return GUEST_CHANGE[what] || plain.charAt(0).toUpperCase() + plain.slice(1);
}
const GUEST_END: Record<string, string> = {
  left: "Left the account",
  time_limit: "Time limit reached",
  signed_out: "The admin signed out",
  new_visit: "Opened another account",
  access_removed: "Access was removed",
};

function rpcError(e: { message: string } | null) {
  return e?.message?.replace(/^.*?: /, "") || "Something went wrong.";
}

// ---------------------------------------------------------------- workspace settings (app_settings)

/** Roles whose models can be turned off. Super Admins always keep every model. */
type ModelRole = "customer" | "support_admin" | "finance_admin";
const MODEL_ROLES: ModelRole[] = ["customer", "support_admin", "finance_admin"];
/** Turned-off models per role, by modelAccessKey ("claude-fable-5-2", "openai/gpt-5") */
type BlockedModels = Record<ModelRole, string[]>;
type AppSettings = {
  require_claude_code: boolean;
  blocked_models: BlockedModels;
};

const toBlocked = (raw: unknown): BlockedModels => {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return { customer: list(src.customer), support_admin: list(src.support_admin), finance_admin: list(src.finance_admin) };
};

let settingsRequest: Promise<AppSettings> | null = null;

/** The workspace settings, loaded once and shared by the admin screens (force: read them again). */
function loadAppSettings(force = false): Promise<AppSettings> {
  if (!settingsRequest || force) {
    const request = Promise.resolve(
      authClient()!.from("app_settings").select("require_claude_code, blocked_models").single(),
    ).then(({ data, error }) => {
      if (error || !data) throw new Error(rpcError(error));
      return {
        require_claude_code: !!data.require_claude_code,
        blocked_models: toBlocked(data.blocked_models),
      };
    });
    settingsRequest = request;
    // A failed load is tried again next time
    request.catch(() => {
      if (settingsRequest === request) settingsRequest = null;
    });
  }
  return settingsRequest;
}

const rememberSettings = (s: AppSettings) => {
  settingsRequest = Promise.resolve(s);
};

// ---------------------------------------------------------------- workspace AI key (app/api/admin/workspace-ai-key)

type WorkspaceKeyStatus = {
  connected: boolean;
  /** The key's last 4 characters, so admins can tell keys apart */
  hint: string | null;
  added_by: string | null;
  added_at: string | null;
  checked_at: string | null;
  check_ok: boolean | null;
  /** People other than Super Admins who may use it */
  members: number;
  builds_month: number;
  /** Members who have used all their builds this month */
  at_limit: number;
  /** Whether this server has the secret it encrypts the key with */
  encryption: "ready" | "missing" | "too_short";
  encryptionEnv: string;
  /** Whether this server can read the saved key (null when this admin can't check) */
  readable: boolean | null;
  /** The server also has its own Anthropic key, which people who aren't allowed here can still use */
  serverKey: boolean;
};

/** Calls the workspace AI key route. A refused call can still bring the latest status. The key itself never comes back. */
async function workspaceKeyCall(
  method: "GET" | "POST" | "DELETE",
  body?: Record<string, unknown>,
): Promise<{ status: WorkspaceKeyStatus | null; error: string | null }> {
  try {
    const res = await fetch("/api/admin/workspace-ai-key", {
      method,
      cache: "no-store",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => null);
    const status = data && typeof data.connected === "boolean" ? (data as WorkspaceKeyStatus) : null;
    return { status, error: res.ok && data?.success ? null : String(data?.error || "Something went wrong. Try again.") };
  } catch {
    return { status: null, error: `Couldn't reach ${brand.shortName}. Check your connection and try again.` };
  }
}

/** Whether a workspace AI key is connected (null while loading, or when this admin can't see it). */
function useWorkspaceKeyConnected() {
  const [connected, setConnected] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    workspaceKeyCall("GET").then(({ status }) => alive && setConnected(status ? status.connected : null));
    return () => {
      alive = false;
    };
  }, []);
  return connected;
}

// ---------------------------------------------------------------- page

function AdminDashboard() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = (["overview", "users", "trials", "plans", "ai", "audit", "settings"].includes(params.get("tab") || "") ? params.get("tab") : "overview") as Tab;
  const { profile } = useLumenProfile();
  const [perms, setPerms] = useState<Set<string>>(new Set());
  const [stats, setStats] = useState<Stats | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!profile) return;
    authClient()!
      .from("role_permissions")
      .select("permission")
      .eq("role", profile.role)
      .then(({ data }) => setPerms(new Set((data || []).map((r: { permission: string }) => r.permission))));
  }, [profile]);

  useEffect(() => {
    authClient()!
      .rpc("admin_stats")
      .then(({ data, error }) => {
        if (error) toast.error(rpcError(error));
        else setStats(data as Stats);
      });
  }, [refreshKey]);

  const go = (t: Tab, extra?: Record<string, string>) => {
    const q = new URLSearchParams({ tab: t, ...(extra || {}) });
    router.push(`${pathname}?${q.toString()}`);
  };
  // Sent back here because the time in a customer's account was over
  const visitEnded = params.get("visit") === "ended";
  useEffect(() => {
    if (!visitEnded) return;
    toast.info("Your time in the customer's account is over. You are back in your own.");
    router.replace(`${pathname}?tab=users`);
  }, [visitEnded, router, pathname]);
  const refresh = () => setRefreshKey((k) => k + 1);
  const can = (p: string) => perms.has(p);

  // A customer never sees this page, even when their role changes while it is open
  const notAdmin = !!profile && profile.role === "customer";
  useEffect(() => {
    if (notAdmin) router.replace("/");
  }, [notAdmin, router]);

  const nav: { id: Tab; label: string; icon: React.ReactNode; badge?: number; show: boolean }[] = [
    { id: "overview", label: "Overview", icon: <LayoutDashboard className="w-16 h-16" />, show: true },
    { id: "users", label: "User management", icon: <Users className="w-16 h-16" />, badge: stats?.pending || 0, show: can("users.view") },
    { id: "trials", label: "Free trials", icon: <Gift className="w-16 h-16" />, show: can("users.view") },
    { id: "plans", label: "Plans & payments", icon: <CreditCard className="w-16 h-16" />, show: can("settings.manage") },
    { id: "ai", label: "AI setup", icon: <Sparkles className="w-16 h-16" />, show: can("settings.manage") },
    { id: "audit", label: "Security & audit log", icon: <ScrollText className="w-16 h-16" />, show: can("audit.view") },
    { id: "settings", label: "Settings", icon: <Settings className="w-16 h-16" />, show: can("settings.manage") },
  ];

  if (notAdmin) return null;

  return (
    <div className="lm-app min-h-screen flex flex-col">
      <header className="h-60 border-b border-[var(--lm-line)] bg-[var(--lm-glass)] backdrop-blur sticky top-0 z-30">
        <div className="h-full px-16 sm:px-20 flex items-center justify-between gap-12">
          <div className="flex items-center gap-12 min-w-0">
            <Logo />
            <span className="hidden sm:inline-flex items-center gap-6 h-24 px-10 rounded-full lm-badge text-[12px] font-medium">
              <ShieldCheck className="w-12 h-12" /> Admin
            </span>
          </div>
          <div className="flex items-center gap-6">
            <Link href="/" className="lm-btn lm-btn-ghost">
              <ArrowLeft className="w-14 h-14" />
              <span className="hidden sm:inline">Back to workspace</span>
            </Link>
            <AccountMenu />
          </div>
        </div>
      </header>

      <div className="flex-1 flex flex-col md:flex-row">
        <aside className="md:w-[232px] shrink-0 border-b md:border-b-0 md:border-r border-[var(--lm-line)] bg-[var(--lm-glass-soft)]">
          <nav className="flex md:flex-col gap-2 p-8 md:p-12 overflow-x-auto md:sticky md:top-60" aria-label="Admin sections">
            {nav
              .filter((n) => n.show)
              .map((n) => (
                <button
                  key={n.id}
                  onClick={() => go(n.id)}
                  aria-current={tab === n.id ? "page" : undefined}
                  className={`flex items-center gap-10 h-36 px-12 rounded-[var(--lm-r-btn)] text-[13px] font-medium whitespace-nowrap transition-colors ${
                    tab === n.id ? "bg-[var(--lm-tab-on)] text-[var(--lm-ink)] shadow-[inset_0_0_0_1px_var(--lm-line-2),0_1px_2px_rgba(16,16,16,0.05)]" : "text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)] hover:text-[var(--lm-ink)]"
                  }`}
                >
                  {n.icon}
                  <span className="flex-1 text-left">{n.label}</span>
                  {!!n.badge && (
                    <span className={`min-w-20 h-20 px-6 rounded-full text-[11px] flex items-center justify-center ${tab === n.id ? "bg-[var(--lm-ink)] text-[var(--lm-on-ink)]" : "lm-badge"}`}>
                      {n.badge}
                    </span>
                  )}
                </button>
              ))}
          </nav>
        </aside>

        <main className="flex-1 min-w-0 p-16 sm:p-28">
          {tab === "overview" && <Overview stats={stats} can={can} onChanged={refresh} go={go} />}
          {tab === "users" && can("users.view") && (
            <UsersTab
              can={can}
              me={profile?.id}
              myRole={profile?.role}
              onChanged={refresh}
              initialStatus={params.get("status") || ""}
              initialRole={params.get("role") || ""}
              initialClaude={params.get("claude") || ""}
              openAdd={params.get("add") === "1"}
              account={params.get("account") || ""}
              onOpen={(id) => go("users", id ? { account: id } : undefined)}
            />
          )}
          {tab === "trials" && can("users.view") && <TrialsTab canManage={can("users.trials")} />}
          {tab === "audit" && can("audit.view") && <AuditTab />}
          {tab === "plans" && can("settings.manage") && (
            <div className="max-w-[920px] mx-auto">
              <PageTitle title="Plans & payments" guide="admin-plans" sub="Set what each plan costs and includes, see who is on it, and connect Razorpay so customers can pay you. Payments go straight to your own Razorpay account." />
              <PlansAdmin />
            </div>
          )}
          {tab === "ai" && can("settings.manage") && <AiSetupTab go={go} />}
          {tab === "settings" && can("settings.manage") && (
            <div className="max-w-[760px] mx-auto">
              <PageTitle title="Settings" guide="admin-hosting" sub="Choose where the apps people build go online. Without hosting here, people can only publish to a Vercel account of their own." />
              <HostingCard />
            </div>
          )}
          {perms.size > 0 && tab !== "overview" && !nav.find((n) => n.id === tab)?.show && (
            <EmptyState icon={<ShieldCheck className="w-20 h-20" />} title="Not available for your role" text="Ask a Super Admin if you need access to this section." />
          )}
        </main>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- overview

function Overview({ stats, can, onChanged, go }: { stats: Stats | null; can: (p: string) => boolean; onChanged: () => void; go: (t: Tab, extra?: Record<string, string>) => void }) {
  const [pending, setPending] = useState<AdminUser[] | null>(null);
  const [activity, setActivity] = useState<AuditRow[] | null>(null);

  const loadPending = useCallback(() => {
    if (!can("users.view")) return;
    authClient()!
      .rpc("admin_list_users", { p_status: "pending", p_limit: 5, p_offset: 0 })
      .then(({ data }) => setPending((data as AdminUser[]) || []));
  }, [can]);

  useEffect(() => {
    loadPending();
    if (can("audit.view")) {
      authClient()!
        .rpc("admin_audit_log", { p_limit: 6, p_offset: 0 })
        .then(({ data }) => setActivity((data as AuditRow[]) || []));
    }
  }, [loadPending, can, stats]);

  const cards: { label: string; value?: number; icon: React.ReactNode; hint: string; onClick?: () => void; accent?: boolean }[] = [
    { label: "Total users", value: stats?.total, icon: <Users className="w-16 h-16" />, hint: "All accounts" },
    { label: "Pending approval", value: stats?.pending, icon: <Clock className="w-16 h-16" />, hint: "Waiting for review", onClick: () => go("users", { status: "pending" }), accent: !!stats?.pending },
    { label: "Approved", value: stats?.approved, icon: <UserCheck className="w-16 h-16" />, hint: "Can sign in" },
    { label: "Signed in now", value: stats?.signed_in_now, icon: <Activity className="w-16 h-16" />, hint: "Active device sessions" },
    { label: "New registrations", value: stats?.new_7d, icon: <UserPlus className="w-16 h-16" />, hint: "Last 7 days" },
    { label: "Sign-ins", value: stats?.logins_24h, icon: <LogOut className="w-16 h-16 rotate-180" />, hint: "Last 24 hours" },
    { label: "Suspended", value: stats?.suspended, icon: <UserX className="w-16 h-16" />, hint: "Blocked from signing in", onClick: () => go("users", { status: "suspended" }) },
    { label: "Admins", value: stats?.admins, icon: <ShieldCheck className="w-16 h-16" />, hint: "Super, Support, Finance" },
    { label: "AI plan connected", value: stats?.claude_connected, icon: <Sparkles className="w-16 h-16" />, hint: "Using their own AI plan", onClick: () => go("users", { claude: "connected" }) },
    {
      label: "Shared AI accounts",
      value: stats?.ai_shared,
      icon: <Users className="w-16 h-16" />,
      hint: "Same account on 2+ people",
      onClick: () => go("users", { claude: "shared" }),
      accent: !!stats?.ai_shared,
    },
    { label: "AI paused", value: stats?.ai_paused, icon: <PauseCircle className="w-16 h-16" />, hint: "Can sign in, can't build", onClick: () => go("users", { claude: "paused" }) },
    { label: "Sites live", value: stats?.sites_live, icon: <Rocket className="w-16 h-16" />, hint: "Published with Studio Cloud" },
    { label: "Custom domains", value: stats?.custom_domains, icon: <Globe className="w-16 h-16" />, hint: "Connected and working" },
  ];

  return (
    <div className="max-w-[1120px] mx-auto">
      <PageTitle
        title="Overview"
        guide="admin-overview"
        sub="See at a glance how many people use the platform, who is waiting for approval and what admins changed last. Start here each day."
        action={
          can("users.create") ? (
            <button className="lm-btn lm-btn-dark" onClick={() => go("users", { add: "1" })}>
              <UserPlus className="w-14 h-14" /> Add user
            </button>
          ) : null
        }
      />
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-12">
        {cards.map((c) => (
          <button
            key={c.label}
            onClick={c.onClick}
            disabled={!c.onClick}
            className={`lm-card text-left p-16 transition-shadow ${c.onClick ? "hover:shadow-md cursor-pointer" : "cursor-default"} ${c.accent ? "!border-[var(--lm-warn-line)]" : ""}`}
          >
            <div className="flex items-center justify-between text-[var(--lm-ink-3)]">
              <span className="text-[12px] font-medium">{c.label}</span>
              {c.icon}
            </div>
            <div className="mt-10 text-[28px] leading-[32px] font-semibold tracking-[-0.02em] tabular-nums">
              {c.value === undefined ? <span className="inline-block w-40 h-24 rounded-6 bg-[var(--lm-chip)] animate-pulse" /> : c.value}
            </div>
            <div className="mt-4 text-[12px] text-[var(--lm-ink-3)]">{c.hint}</div>
          </button>
        ))}
      </div>

      <div className="mt-20 grid grid-cols-1 lg:grid-cols-2 gap-12">
        {can("users.view") && (
          <section className="lm-card p-0 overflow-hidden">
            <div className="flex items-center justify-between px-16 h-52 border-b border-[var(--lm-line)]">
              <h2 className="text-[14px] font-semibold">Pending approvals</h2>
              <button className="lm-btn lm-btn-ghost !h-28" onClick={() => go("users", { status: "pending" })}>
                View all
              </button>
            </div>
            {pending === null ? (
              <ListSkeleton rows={3} />
            ) : pending.length === 0 ? (
              <EmptyState compact icon={<Check className="w-18 h-18" />} title="All caught up" text="No sign-ups are waiting. New ones show here for you to approve or refuse." />
            ) : (
              <ul>
                {pending.map((u) => (
                  <PendingRow key={u.id} user={u} canApprove={can("users.approve")} onDone={() => { loadPending(); onChanged(); }} />
                ))}
              </ul>
            )}
          </section>
        )}
        {can("audit.view") && (
          <section className="lm-card p-0 overflow-hidden">
            <div className="flex items-center justify-between px-16 h-52 border-b border-[var(--lm-line)]">
              <h2 className="text-[14px] font-semibold">Recent admin activity</h2>
              <button className="lm-btn lm-btn-ghost !h-28" onClick={() => go("audit")}>
                View log
              </button>
            </div>
            {activity === null ? (
              <ListSkeleton rows={3} />
            ) : activity.length === 0 ? (
              <EmptyState compact icon={<ScrollText className="w-18 h-18" />} title="Nothing yet" text="Approvals, suspensions and role changes show up here." />
            ) : (
              <ul className="divide-y divide-[var(--lm-line)]">
                {activity.map((a) => (
                  <li key={a.id} className="px-16 py-10 text-[13px]">
                    <span className="font-medium">{a.actor_email || "System"}</span>{" "}
                    <span className="text-[var(--lm-ink-2)]">{(AUDIT_LABEL[a.action] || a.action).replace(/^./, (c) => c.toLowerCase())}</span>{" "}
                    {a.target_email && <span className="font-medium">{a.target_email}</span>}
                    <div className="text-[12px] text-[var(--lm-ink-3)]">{timeAgo(a.created_at)}</div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function PendingRow({ user, canApprove, onDone }: { user: AdminUser; canApprove: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState<"approve" | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const approve = async () => {
    setBusy("approve");
    const { error } = await authClient()!.rpc("admin_set_status", { p_user: user.id, p_status: "approved", p_reason: null });
    setBusy(null);
    if (error) toast.error(rpcError(error));
    else {
      toast.success(`${user.email} approved. They can sign in now.`);
      onDone();
    }
  };
  return (
    <li className="flex items-center gap-12 px-16 py-10 border-b last:border-b-0 border-[var(--lm-line)]">
      <Avatar user={user} />
      <div className="flex-1 min-w-0">
        <div className="text-[13px] font-medium truncate">{user.full_name || user.email}</div>
        <div className="text-[12px] text-[var(--lm-ink-3)] truncate">
          {user.email} · {timeAgo(user.created_at)}
          {!user.email_verified && " · email not verified"}
        </div>
      </div>
      {canApprove && (
        <div className="flex gap-6 shrink-0">
          <button className="lm-btn lm-btn-outline !h-30" onClick={() => setRejecting(true)} disabled={!!busy}>
            Reject
          </button>
          <button className="lm-btn lm-btn-dark !h-30" onClick={approve} disabled={!!busy}>
            {busy === "approve" ? <Loader2 className="w-14 h-14 animate-spin" /> : <Check className="w-14 h-14" />} Approve
          </button>
        </div>
      )}
      <ReasonDialog
        open={rejecting}
        title={`Reject ${user.email}?`}
        text="They won't be able to sign in. You can approve the account later from User management."
        confirm="Reject account"
        onClose={() => setRejecting(false)}
        onConfirm={async (reason) => {
          const { error } = await authClient()!.rpc("admin_set_status", { p_user: user.id, p_status: "rejected", p_reason: reason });
          if (error) return rpcError(error);
          toast.success(`${user.email} rejected.`);
          setRejecting(false);
          onDone();
        }}
      />
    </li>
  );
}

// ---------------------------------------------------------------- users

function UsersTab({
  can,
  me,
  myRole,
  onChanged,
  initialStatus,
  initialRole,
  initialClaude,
  openAdd,
  account,
  onOpen,
}: {
  can: (p: string) => boolean;
  me?: string;
  myRole?: LumenRole;
  onChanged: () => void;
  initialStatus: string;
  initialRole: string;
  initialClaude: string;
  openAdd: boolean;
  /** The id of the account that is open, from the address, so the browser's Back button closes it */
  account: string;
  onOpen: (id: string | null) => void;
}) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState(initialStatus);
  const [role, setRole] = useState(initialRole);
  const [claude, setClaude] = useState(initialClaude);
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<AdminUser[] | null>(null);
  const [error, setError] = useState("");
  const [found, setSelected] = useState<AdminUser | null>(null);
  const selected = account && found?.id === account ? found : null;
  const [missing, setMissing] = useState(false);
  const open = (u: AdminUser) => {
    setSelected(u);
    onOpen(u.id);
  };
  // Opened from a link, or with Forward: look the person up
  useEffect(() => {
    if (!account || found?.id === account) return;
    let cancelled = false;
    setMissing(false);
    void (async () => {
      const sb = authClient()!;
      const { data } = await sb.rpc("admin_account", { p_user: account });
      const email = (data as { person?: { email: string } } | null)?.person?.email;
      const list = email && (await sb.rpc("admin_list_users", { p_search: email, p_status: null, p_role: null, p_limit: PAGE_SIZE, p_offset: 0, p_claude: null })).data;
      const person = ((list as AdminUser[]) || []).find((r) => r.id === account);
      if (cancelled) return;
      if (person) setSelected(person);
      else setMissing(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [account, found]);
  const [reload, setReload] = useState(0);
  const trialIds = useMemo(() => (rows || []).filter((u) => u.role === "customer").map((u) => u.id).join(","), [rows]);
  const trials = useTrialsFor(trialIds ? trialIds.split(",") : [], reload);
  const [adding, setAdding] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => setStatus(initialStatus), [initialStatus]);
  useEffect(() => setRole(initialRole), [initialRole]);
  useEffect(() => setClaude(initialClaude), [initialClaude]);
  // "Add user" on the Overview links here with ?add=1: open the form once, when permissions have loaded
  const openedFromLink = useRef(false);
  useEffect(() => {
    if (openAdd && !openedFromLink.current && can("users.create")) {
      openedFromLink.current = true;
      setAdding(true);
    }
  }, [openAdd, can]);

  /** Every account matching the current search and filters, as a CSV file. */
  const exportCsv = async () => {
    setExporting(true);
    const all: AdminUser[] = [];
    try {
      for (let offset = 0; offset < 5000; offset += 100) {
        const { data, error } = await authClient()!.rpc("admin_list_users", {
          p_search: query || null,
          p_status: status || null,
          p_role: role || null,
          p_limit: 100,
          p_offset: offset,
          p_claude: claude || null,
        });
        if (error) throw new Error(rpcError(error));
        const batch = (data as AdminUser[]) || [];
        all.push(...batch);
        if (batch.length < 100) break;
      }
      const cols: [string, (u: AdminUser) => unknown][] = [
        ["Name", (u) => u.full_name],
        ["Email", (u) => u.email],
        ["Role", (u) => ROLE_LABEL[u.role]],
        ["Status", (u) => STATUS_LABEL[u.status]],
        ["Email verified", (u) => (u.email_verified ? "Yes" : "No")],
        ["Joined", (u) => u.created_at],
        ["Last sign-in", (u) => u.last_login_at],
        ["Added by", (u) => u.created_by_email],
        ["Connected AI account", (u) => u.claude_email],
        ["AI plan", (u) => planLabel(u.claude_plan)],
        ["AI paused", (u) => (u.ai_paused ? "Yes" : "No")],
        ["Builds", (u) => u.claude_builds],
        ["Workspace AI key", (u) => (u.role === "super_admin" ? "Always" : u.workspace_ai ? "Yes" : "No")],
        ["Workspace key monthly limit", (u) => (u.workspace_ai && u.role !== "super_admin" ? u.workspace_ai_limit ?? "No limit" : "")],
        ["Workspace key builds this month", (u) => u.workspace_ai_builds],
      ];
      const cell = (v: unknown) => {
        let s = v === null || v === undefined ? "" : String(v);
        // Names are typed by the people themselves: a leading ' keeps a spreadsheet from running one as a formula
        if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const csv = [cols.map(([h]) => h).join(","), ...all.map((u) => cols.map(([, f]) => cell(f(u))).join(","))].join("\n");
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `ai-studio-users-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${all.length} ${all.length === 1 ? "account" : "accounts"}.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Export failed.");
    } finally {
      setExporting(false);
    }
  };
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    setError("");
    authClient()!
      .rpc("admin_list_users", {
        p_search: query || null,
        p_status: status || null,
        p_role: role || null,
        p_limit: PAGE_SIZE,
        p_offset: page * PAGE_SIZE,
        p_claude: claude || null,
      })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) return setError(rpcError(error));
        const list = (data as AdminUser[]) || [];
        // The last person on this page is gone (approved, deleted, …): show the page before it
        if (!list.length && page > 0) return setPage(page - 1);
        setRows(list);
      });
    return () => {
      cancelled = true;
    };
  }, [query, status, role, claude, page, reload]);

  const total = rows?.[0]?.total_count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const changed = () => {
    setReload((r) => r + 1);
    onChanged();
  };

  useEffect(() => {
    if (!selected || !rows) return;
    const update = (fresh: AdminUser) => setSelected((now) => (now?.id === fresh.id ? fresh : now));
    const fresh = rows.find((r) => r.id === selected.id);
    if (fresh) return update(fresh);
    // Their change took them out of this list (approved while it shows Pending, say): look them up on their own
    let cancelled = false;
    authClient()!
      .rpc("admin_list_users", { p_search: selected.email, p_status: null, p_role: null, p_limit: PAGE_SIZE, p_offset: 0, p_claude: null })
      .then(({ data }) => {
        const found = ((data as AdminUser[]) || []).find((r) => r.id === selected.id);
        if (found && !cancelled) update(found);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  if (account && !selected) {
    return (
      <div className="max-w-[960px] mx-auto">
        <button type="button" className="lm-btn lm-btn-ghost !px-0 hover:!bg-transparent" onClick={() => onOpen(null)}>
          <ArrowLeft className="w-14 h-14" aria-hidden /> All accounts
        </button>
        {missing ? <EmptyState icon={<Users className="w-20 h-20" />} title="Account not found" text="It may have been deleted. Go back to all accounts and search for the email." /> : <ListSkeleton rows={4} />}
      </div>
    );
  }
  if (selected) {
    return (
      <AccountAdmin
        key={selected.id}
        id={selected.id}
        revision={selected}
        can={can}
        onBack={() => onOpen(null)}
        onChanged={changed}
        actions={can("users.guest") && canSwitch(selected) ? <SwitchButton user={selected} className="lm-btn-dark" /> : undefined}
        security={<UserPanel user={selected} me={me} myRole={myRole} can={can} onClose={() => onOpen(null)} onChanged={changed} />}
        log={(entries) => <AccountLog rows={entries} />}
      />
    );
  }

  return (
    <div className="max-w-[1120px] mx-auto">
      <PageTitle
        title="User management"
        guide="admin-users"
        sub="Open an account to manage its plan, tokens, features and limits. Add people, approve sign-ups, help them sign in, manage roles and AI access."
        action={
          <div className="flex gap-8">
            <button className="lm-btn lm-btn-outline" onClick={exportCsv} disabled={exporting} title="Download the accounts that match your filters">
              {exporting ? <Loader2 className="w-14 h-14 animate-spin" /> : <Download className="w-14 h-14" />}
              <span className="hidden sm:inline">Export CSV</span>
            </button>
            {can("users.create") && (
              <button className="lm-btn lm-btn-dark" onClick={() => setAdding(true)}>
                <UserPlus className="w-14 h-14" /> Add user
              </button>
            )}
          </div>
        }
      />

      <div className="flex flex-col lg:flex-row lg:items-center gap-10 mb-12">
        <div className="relative flex-1 min-w-0">
          <Search className="w-14 h-14 absolute left-12 top-1/2 -translate-y-1/2 text-[var(--lm-ink-3)]" />
          <input className="lm-input !pl-[36px]" placeholder="Search by name, email or AI account" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search users" />
        </div>
        <div className="lm-seg overflow-x-auto" role="tablist" aria-label="Filter by status">
          {[
            ["", "All"],
            ["pending", "Pending"],
            ["approved", "Approved"],
            ["suspended", "Suspended"],
            ["rejected", "Rejected"],
          ].map(([v, l]) => (
            <button key={v} data-active={status === v} onClick={() => { setStatus(v); setPage(0); }} role="tab" aria-selected={status === v}>
              {l}
            </button>
          ))}
        </div>
        <select className="lm-input !w-auto lg:!w-[170px]" value={role} onChange={(e) => { setRole(e.target.value); setPage(0); }} aria-label="Filter by role">
          <option value="">All roles</option>
          {Object.entries(ROLE_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <select className="lm-input !w-auto lg:!w-[190px]" value={claude} onChange={(e) => { setClaude(e.target.value); setPage(0); }} aria-label="Filter by AI plan">
          <option value="">Any AI plan</option>
          <option value="connected">AI plan connected</option>
          <option value="not_connected">Not connected</option>
          <option value="shared">Shared AI account</option>
          <option value="paused">AI paused</option>
          <option value="workspace">Can use the workspace AI key</option>
        </select>
        <button className="lm-btn lm-btn-outline !h-38" onClick={() => setReload((r) => r + 1)} aria-label="Refresh">
          <RefreshCw className="w-14 h-14" />
        </button>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}

      <div className="lm-card p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-left text-[12px] text-[var(--lm-ink-3)] border-b border-[var(--lm-line)] bg-[var(--lm-bg)]">
                <th className="font-medium px-16 h-40">User</th>
                <th className="font-medium px-12">Role</th>
                <th className="font-medium px-12">Status</th>
                <th className="font-medium px-12 whitespace-nowrap">AI plan</th>
                <th className="font-medium px-12">Device</th>
                <th className="font-medium px-12 whitespace-nowrap">Joined</th>
                <th className="font-medium px-12 whitespace-nowrap">Last sign-in</th>
                {can("users.guest") && <th className="lm-pin px-12"><span className="sr-only">Switch to account</span></th>}
              </tr>
            </thead>
            <tbody>
              {rows === null ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="border-b border-[var(--lm-line)]">
                    <td colSpan={can("users.guest") ? 8 : 7} className="px-16 py-12">
                      <div className="h-20 rounded-6 bg-[var(--lm-chip)] animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={can("users.guest") ? 8 : 7}>
                    <EmptyState icon={<Users className="w-20 h-20" />} title="No users found" text={query || status || role || claude ? "Try a different search, or clear the filters to see everyone." : "Everyone who signs up shows here, waiting for your approval. You can also add someone yourself with Add user."} />
                  </td>
                </tr>
              ) : (
                rows.map((u) => (
                  <tr
                    key={u.id}
                    onClick={() => open(u)}
                    onKeyDown={(e) => e.key === "Enter" && open(u)}
                    tabIndex={0}
                    className={`border-b last:border-b-0 border-[var(--lm-line)] cursor-pointer hover:bg-[var(--lm-bg)] focus:outline-none focus:bg-[var(--lm-bg)]`}
                  >
                    <td className="px-16 py-10">
                      <div className="flex items-center gap-10 min-w-[220px]">
                        <Avatar user={u} />
                        <div className="min-w-0">
                          <div className="font-medium truncate">
                            {u.full_name || "—"} {u.id === me && <span className="text-[11px] text-[var(--lm-ink-3)]">(you)</span>}
                          </div>
                          <div className="text-[12px] text-[var(--lm-ink-3)] truncate">{u.email}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-12 whitespace-nowrap">{ROLE_LABEL[u.role]}</td>
                    <td className="px-12">
                      <span className="inline-flex flex-wrap items-center gap-4">
                        <StatusPill status={u.status} />
                        {trials[u.id] && <TrialChip trial={trials[u.id]} />}
                      </span>
                    </td>
                    <td className="px-12 whitespace-nowrap">
                      <span className="inline-flex items-center gap-6">
                        <ClaudeCell user={u} />
                        {u.workspace_ai && u.role !== "super_admin" && <WorkspaceChip user={u} />}
                      </span>
                    </td>
                    <td className="px-12 whitespace-nowrap">
                      {u.signed_in ? (
                        <span className="inline-flex items-center gap-6">
                          <span className="lm-dot bg-[var(--lm-ok)]" /> {describeDevice(u.device)}
                        </span>
                      ) : (
                        <span className="text-[var(--lm-ink-3)]">Signed out</span>
                      )}
                    </td>
                    <td className="px-12 whitespace-nowrap text-[var(--lm-ink-2)]">{new Date(u.created_at).toLocaleDateString()}</td>
                    <td className="px-12 whitespace-nowrap text-[var(--lm-ink-2)]">{timeAgo(u.last_login_at)}</td>
                    {can("users.guest") && <td className="lm-pin px-12 text-right">{canSwitch(u) && <SwitchButton user={u} className="lm-btn-outline !h-30" />}</td>}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {rows && total > 0 && (
          <div className="flex items-center justify-between px-16 h-48 border-t border-[var(--lm-line)] text-[12px] text-[var(--lm-ink-2)]">
            <span>
              {page * PAGE_SIZE + 1}–{Math.min(total, (page + 1) * PAGE_SIZE)} of {total}
            </span>
            <div className="flex gap-4">
              <button className="lm-btn lm-btn-ghost !h-28 !px-8" disabled={page === 0} onClick={() => setPage((p) => p - 1)} aria-label="Previous page">
                <ChevronLeft className="w-14 h-14" />
              </button>
              <button className="lm-btn lm-btn-ghost !h-28 !px-8" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
                <ChevronRight className="w-14 h-14" />
              </button>
            </div>
          </div>
        )}
      </div>

      <AddUserDialog
        open={adding}
        canAssignRoles={can("users.roles") && myRole === "super_admin"}
        onClose={() => setAdding(false)}
        onCreated={(email) => {
          setSearch(email);
          setStatus("");
          setRole("");
          setClaude("");
          changed();
        }}
      />
    </div>
  );
}

const canSwitch = (u: AdminUser) => u.role === "customer" && u.status === "approved" && u.email_verified;

/** Opens the customer's own account with full access (lib/auth/visit.ts) */
function SwitchButton({ user, className = "" }: { user: AdminUser; className?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={`lm-btn whitespace-nowrap ${className}`}
      disabled={busy || !canSwitch(user)}
      aria-label={`Switch to the account of ${user.full_name || user.email}`}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={async (e) => {
        e.stopPropagation(); // in the list, the row itself opens the details
        setBusy(true);
        toast.error(await switchToAccount(user.id));
        setBusy(false);
      }}
    >
      {busy ? <Loader2 className="w-14 h-14 animate-spin" /> : <LogIn className="w-14 h-14" />} Switch to account
    </button>
  );
}

/** The person's status, role, sign-in, AI access and login history, inside their account's page */
function UserPanel({ user, me, myRole, can, onClose, onChanged }: { user: AdminUser; me?: string; myRole?: LumenRole; can: (p: string) => boolean; onClose: () => void; onChanged: () => void }) {
  const [history, setHistory] = useState<LoginRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "reject" | "suspend" | "delete" | "pause" | "password">(null);
  const isMe = user.id === me;
  const adminTarget = user.role !== "customer";
  const canTouch = !isMe && (!adminTarget || myRole === "super_admin");
  // AI plans connect inside AI Studio, each in a private folder on its server: admins can sign one out there
  const plansOnServer = usePlanMode()?.mode === "server";
  const planSignedIn = user.claude_state === "connected" || user.claude_state === "api_key";
  const [confirmPlanOut, setConfirmPlanOut] = useState(false);
  const signOutPlan = async () => {
    const res = await fetch("/api/admin/ai-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: user.id }),
    }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    setConfirmPlanOut(false);
    return { error: res?.ok && json.success ? null : { message: json.error || "Couldn't sign out their AI plan. Try again." } };
  };

  const confirmEmail = async () => {
    setBusy("confirm");
    try {
      await adminCall("confirm_email", { user_id: user.id });
      toast.success(`${user.email} is marked as verified.`);
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    setHistory(null);
    authClient()!
      .rpc("admin_login_history", { p_user: user.id, p_limit: 15 })
      .then(({ data }) => setHistory((data as LoginRow[]) || []));
  }, [user.id, user.status, user.signed_in]);

  const run = async (key: string, fn: () => PromiseLike<{ error: { message: string } | null }>, ok: string) => {
    setBusy(key);
    const { error } = await fn();
    setBusy(null);
    if (error) toast.error(rpcError(error));
    else {
      toast.success(ok);
      onChanged();
    }
  };
  const sb = authClient()!;
  const setStatus = (s: LumenStatus, reason: string | null = null) => sb.rpc("admin_set_status", { p_user: user.id, p_status: s, p_reason: reason });

  return (
    <div className="lm-card p-20">
      <div className="max-w-[640px]">
          <dl className="grid grid-cols-2 gap-x-12 gap-y-12 text-[13px]">
            <Detail label="Status">
              <StatusPill status={user.status} />
            </Detail>
            <Detail label="Role">
              {can("users.roles") && !isMe ? (
                <select
                  className="lm-input !h-30 !text-[13px]"
                  value={user.role}
                  disabled={busy === "role"}
                  onChange={(e) => {
                    const r = e.target.value;
                    run("role", () => sb.rpc("admin_set_role", { p_user: user.id, p_role: r }), `Role changed to ${ROLE_LABEL[r as LumenRole]}.`);
                  }}
                >
                  {Object.entries(ROLE_LABEL).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              ) : (
                ROLE_LABEL[user.role]
              )}
            </Detail>
            <Detail label="Email">{user.email_verified ? "Verified" : "Not verified"}</Detail>
            <Detail label="Joined">{new Date(user.created_at).toLocaleDateString()}</Detail>
            <Detail label="Approved">{user.approved_at ? new Date(user.approved_at).toLocaleDateString() : "—"}</Detail>
            <Detail label="Last sign-in">{timeAgo(user.last_login_at)}</Detail>
            <Detail label="Device" wide>
              {user.signed_in ? `${describeDevice(user.device)} (signed in now)` : "Signed out"}
            </Detail>
            {user.created_by_email && (
              <Detail label="Added by" wide>
                {user.created_by_email}
              </Detail>
            )}
            {user.status_reason && (
              <Detail label="Reason" wide>
                {user.status_reason}
              </Detail>
            )}
          </dl>

          {!isMe && !adminTarget && can("users.guest") && !canSwitch(user) && (
            <p className="mt-18 text-[12px] leading-[17px] text-[var(--lm-ink-3)]">
              To switch to their account, {user.status !== "approved" ? "approve or reactivate it first." : "mark their email as verified first."}
            </p>
          )}

          {!isMe && (
            <UserTrialSection
              key={user.id + user.status + user.role}
              person={{ id: user.id, email: user.email, full_name: user.full_name, role: user.role, status: user.status }}
              canManage={can("users.trials")}
              onChanged={onChanged}
            />
          )}

          {canTouch && (
            <div className="mt-20 flex flex-wrap gap-8">
              {user.status === "pending" && can("users.approve") && (
                <>
                  <button className="lm-btn lm-btn-dark" disabled={!!busy} onClick={() => run("approve", () => setStatus("approved"), `${user.email} approved.`)}>
                    {busy === "approve" ? <Loader2 className="w-14 h-14 animate-spin" /> : <Check className="w-14 h-14" />} Approve
                  </button>
                  <button className="lm-btn lm-btn-outline" disabled={!!busy} onClick={() => setDialog("reject")}>
                    Reject
                  </button>
                </>
              )}
              {user.status === "approved" && can("users.suspend") && (
                <button className="lm-btn lm-btn-outline !text-[var(--lm-danger-ink)]" disabled={!!busy} onClick={() => setDialog("suspend")}>
                  <UserX className="w-14 h-14" /> Suspend
                </button>
              )}
              {(user.status === "suspended" || user.status === "rejected") && can("users.suspend") && (
                <button className="lm-btn lm-btn-dark" disabled={!!busy} onClick={() => run("reactivate", () => setStatus("approved"), `${user.email} can sign in again.`)}>
                  {busy === "reactivate" ? <Loader2 className="w-14 h-14 animate-spin" /> : <UserCheck className="w-14 h-14" />} {user.status === "rejected" ? "Approve" : "Reactivate"}
                </button>
              )}
              {user.signed_in && can("sessions.revoke") && (
                <button className="lm-btn lm-btn-outline" disabled={!!busy} onClick={() => run("signout", () => sb.rpc("admin_sign_out_user", { p_user: user.id }), `${user.email} was signed out.`)}>
                  {busy === "signout" ? <Loader2 className="w-14 h-14 animate-spin" /> : <LogOut className="w-14 h-14" />} Sign out of device
                </button>
              )}
              {can("users.delete") && user.role !== "super_admin" && (
                <button className="lm-btn lm-btn-ghost !text-[var(--lm-danger-ink)]" disabled={!!busy} onClick={() => setDialog("delete")}>
                  <Trash2 className="w-14 h-14" /> Delete account
                </button>
              )}
            </div>
          )}
          {isMe && <p className="mt-16 text-[12px] text-[var(--lm-ink-3)]">This is your account. Another admin has to change its status or role.</p>}
          {!isMe && adminTarget && myRole !== "super_admin" && <p className="mt-16 text-[12px] text-[var(--lm-ink-3)]">Only a Super Admin can change another admin&apos;s account.</p>}

          {can("users.access") && canTouch && (
            <>
              <h3 className="mt-28 text-[13px] font-semibold">Sign-in help</h3>
              <div className="mt-8 rounded-12 border border-[var(--lm-line)] p-12 text-[13px]">
                <p className="leading-[19px] text-[var(--lm-ink-2)]">
                  For someone who can&apos;t get in, for example when the verification or password reset email doesn&apos;t reach them.
                </p>
                {user.must_change_password && (
                  <p className="mt-8 text-[12px] leading-[18px] text-[var(--lm-warn-ink)]">
                    They have a temporary password and will choose their own the next time they sign in.
                  </p>
                )}
                <div className="mt-10 flex flex-wrap gap-8">
                  {!user.email_verified && (
                    <button className="lm-btn lm-btn-outline !h-32" disabled={!!busy} onClick={confirmEmail}>
                      {busy === "confirm" ? <Loader2 className="w-14 h-14 animate-spin" /> : <MailCheck className="w-14 h-14" />} Mark email as verified
                    </button>
                  )}
                  <button className="lm-btn lm-btn-outline !h-32" disabled={!!busy} onClick={() => setDialog("password")}>
                    <KeyRound className="w-14 h-14" /> Set a temporary password
                  </button>
                </div>
                {user.status === "pending" && (
                  <p className="mt-8 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">They also need to be approved (above) before they can sign in.</p>
                )}
              </div>
            </>
          )}

          <h3 className="mt-28 text-[13px] font-semibold">AI plan</h3>
          <div className="mt-8 rounded-12 border border-[var(--lm-line)] p-12 text-[13px]">
            <div className="flex items-center justify-between gap-8">
              <ClaudeCell user={user} />
              {user.ai_paused ? (
                <span className="inline-flex items-center h-22 px-8 rounded-full text-[12px] font-medium bg-[var(--lm-warn-bg)] text-[var(--lm-warn-ink)]">AI paused</span>
              ) : (
                <span className="inline-flex items-center h-22 px-8 rounded-full text-[12px] font-medium bg-[var(--lm-ok-bg)] text-[var(--lm-ok-ink)]">AI allowed</span>
              )}
            </div>
            {user.ai_shared > 0 && (
              <p role="alert" className="mt-10 flex gap-6 text-[12px] leading-[18px] text-[var(--lm-warn-ink)]">
                <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
                <span>
                  {user.ai_shared === 1 ? "1 other person has" : `${user.ai_shared} other people have`} connected the same AI account (
                  {user.claude_email}). Each AI account belongs to one person at a time:{" "}
                  {!!user.assigned_ai_email && user.assigned_ai_email.toLowerCase() === user.claude_email?.toLowerCase()
                    ? "this one is linked to them, so the others need to connect their own."
                    : "the first of them to use it keeps it, so the others need to connect their own."}
                </span>
              </p>
            )}
            <dl className="mt-10 grid grid-cols-2 gap-x-12 gap-y-8">
              <Detail label="Connected account">{user.claude_email || "—"}</Detail>
              <Detail label="Plan">{planLabel(user.claude_plan) || "—"}</Detail>
              <Detail label="Last checked">{timeAgo(user.claude_checked_at)}</Detail>
              <Detail label="Builds">
                {user.claude_builds}
                {user.claude_last_build_at ? ` · last ${timeAgo(user.claude_last_build_at)}` : ""}
              </Detail>
              {user.ai_paused && user.ai_paused_reason && (
                <Detail label="Pause reason" wide>
                  {user.ai_paused_reason}
                </Detail>
              )}
            </dl>
            {user.claude_state === "api_key" && (
              <p className="mt-8 text-[12px] text-[var(--lm-warn-ink)]">Their AI program is signed in with an API key, not a subscription plan.</p>
            )}
            {can("ai.manage") && canTouch && plansOnServer && planSignedIn && (
              <div className="mt-12 rounded-10 bg-[var(--lm-chip)] px-12 py-10 text-[12px] leading-[18px] text-[var(--lm-ink-2)]">
                {confirmPlanOut ? (
                  <>
                    <p>
                      Sign out {user.claude_email || "their AI plan"} on the server? They can&apos;t build with their own AI plan until they connect
                      it again themselves.
                    </p>
                    <div className="mt-8 flex gap-8">
                      <button
                        className="lm-btn lm-btn-dark !h-30 !px-10"
                        disabled={!!busy}
                        onClick={() => run("planout", signOutPlan, `AI plan signed out for ${user.email}.`)}
                      >
                        {busy === "planout" ? <Loader2 className="w-14 h-14 animate-spin" /> : <LogOut className="w-14 h-14" />} Sign out AI plan
                      </button>
                      <button className="lm-btn lm-btn-outline !h-30 !px-10" disabled={!!busy} onClick={() => setConfirmPlanOut(false)}>
                        Keep it
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center justify-between gap-8">
                    <span>
                      Their AI plan is connected on this server. You can sign it out, which also frees their AI account; only they can connect
                      it again.
                    </span>
                    <button className="lm-btn lm-btn-outline !h-30 !px-10 shrink-0" disabled={!!busy} onClick={() => setConfirmPlanOut(true)}>
                      <LogOut className="w-14 h-14" /> Sign out AI plan
                    </button>
                  </div>
                )}
              </div>
            )}
            {can("ai.manage") && canTouch && (
              <div className="mt-12 flex gap-8">
                {user.ai_paused ? (
                  <button
                    className="lm-btn lm-btn-dark !h-32"
                    disabled={!!busy}
                    onClick={() => run("resume", () => sb.rpc("admin_set_ai_paused", { p_user: user.id, p_paused: false, p_reason: null }), `AI resumed for ${user.email}.`)}
                  >
                    {busy === "resume" ? <Loader2 className="w-14 h-14 animate-spin" /> : <PlayCircle className="w-14 h-14" />} Resume AI
                  </button>
                ) : (
                  <button className="lm-btn lm-btn-outline !h-32" disabled={!!busy} onClick={() => setDialog("pause")}>
                    <PauseCircle className="w-14 h-14" /> Pause AI
                  </button>
                )}
              </div>
            )}
          </div>

          <WorkspaceAccess
            user={user}
            editable={can("ai.manage") && canTouch && user.role !== "super_admin"}
            viewerIsSuperAdmin={myRole === "super_admin"}
            onChanged={onChanged}
          />

          <h3 className="mt-28 text-[13px] font-semibold">Login history</h3>
          {history === null ? (
            <ListSkeleton rows={3} />
          ) : history.length === 0 ? (
            <p className="mt-8 text-[13px] text-[var(--lm-ink-3)]">No sign-ins yet.</p>
          ) : (
            <ul className="mt-8 divide-y divide-[var(--lm-line)] border border-[var(--lm-line)] rounded-12">
              {history.map((h, i) => (
                <li key={i} className="px-12 py-8 text-[12px]">
                  <div className="font-medium text-[var(--lm-ink)]">{EVENT_LABEL[h.event] || h.event}</div>
                  <div className="text-[var(--lm-ink-3)]">
                    {new Date(h.created_at).toLocaleString()} · {describeDevice(h.user_agent)}
                    {h.ip ? ` · ${h.ip}` : ""}
                  </div>
                </li>
              ))}
            </ul>
          )}
      </div>

      <ReasonDialog
        open={dialog === "reject" || dialog === "suspend"}
        title={dialog === "suspend" ? `Suspend ${user.email}?` : `Reject ${user.email}?`}
        text={dialog === "suspend" ? "They are signed out right away and can't sign in until you reactivate the account." : "They won't be able to sign in. You can approve the account later."}
        confirm={dialog === "suspend" ? "Suspend account" : "Reject account"}
        onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          const { error } = await setStatus(dialog === "suspend" ? "suspended" : "rejected", reason);
          if (error) return rpcError(error);
          toast.success(dialog === "suspend" ? `${user.email} suspended.` : `${user.email} rejected.`);
          setDialog(null);
          onChanged();
        }}
      />
      <ReasonDialog
        open={dialog === "pause"}
        title={`Pause AI for ${user.email}?`}
        text={`They can still sign in and see their projects, but ${brand.shortName} won't build or edit anything for them until you resume AI.`}
        confirm="Pause AI"
        reasonLabel="Reason (shown to them when they try to build)"
        onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          const { error } = await sb.rpc("admin_set_ai_paused", { p_user: user.id, p_paused: true, p_reason: reason });
          if (error) return rpcError(error);
          toast.success(`AI paused for ${user.email}.`);
          setDialog(null);
          onChanged();
        }}
      />
      <TempPasswordDialog open={dialog === "password"} user={user} onClose={() => setDialog(null)} onDone={onChanged} />
      <DeleteDialog
        open={dialog === "delete"}
        email={user.email}
        onClose={() => setDialog(null)}
        onConfirm={async (typed) => {
          const { error } = await sb.rpc("admin_delete_user", { p_user: user.id, p_confirm_email: typed });
          if (error) return rpcError(error);
          toast.success(`${user.email} deleted.`);
          setDialog(null);
          onClose();
          onChanged();
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------- audit

function AuditTab() {
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [page, setPage] = useState(0);
  const size = 30;
  useEffect(() => {
    setRows(null);
    authClient()!
      .rpc("admin_audit_log", { p_limit: size + 1, p_offset: page * size })
      .then(({ data, error }) => {
        if (error) toast.error(rpcError(error));
        setRows((data as AuditRow[]) || []);
      });
  }, [page]);
  const more = (rows?.length || 0) > size;
  return (
    <div className="max-w-[1120px] mx-auto">
      <PageTitle title="Security & audit log" guide="admin-audit" sub="Every admin action on an account, with who did it and when. Use it to find out why something changed, or to check who opened a client’s account." />
      <div className="lm-card p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-left text-[12px] text-[var(--lm-ink-3)] border-b border-[var(--lm-line)] bg-[var(--lm-bg)]">
                <th className="font-medium px-16 h-40 whitespace-nowrap">When</th>
                <th className="font-medium px-12">Admin</th>
                <th className="font-medium px-12">Action</th>
                <th className="font-medium px-12">Account</th>
                <th className="font-medium px-12">Details</th>
              </tr>
            </thead>
            <tbody>
              {rows === null ? (
                <tr>
                  <td colSpan={5}>
                    <ListSkeleton rows={4} />
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <EmptyState icon={<ScrollText className="w-20 h-20" />} title="No admin actions yet" text="Approvals, suspensions, role changes and deletions are recorded here." />
                  </td>
                </tr>
              ) : (
                rows.slice(0, size).map((a) => (
                  <tr key={a.id} className="border-b last:border-b-0 border-[var(--lm-line)]">
                    <td className="px-16 py-10 whitespace-nowrap text-[var(--lm-ink-2)]">{new Date(a.created_at).toLocaleString()}</td>
                    <td className="px-12">{a.actor_email || "System"}</td>
                    <td className="px-12 whitespace-nowrap font-medium">{AUDIT_LABEL[a.action] || a.action}</td>
                    <td className="px-12">{a.target_email || String(a.details?.email || "—")}</td>
                    <td className="px-12 py-10 min-w-[280px] text-[var(--lm-ink-2)]">{auditDetails(a)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {rows && (page > 0 || more) && (
          <div className="flex justify-end gap-4 px-16 h-48 border-t border-[var(--lm-line)]">
            <button className="lm-btn lm-btn-ghost !h-28 self-center" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
              <ChevronLeft className="w-14 h-14" /> Newer
            </button>
            <button className="lm-btn lm-btn-ghost !h-28 self-center" disabled={!more} onClick={() => setPage((p) => p + 1)}>
              Older <ChevronRight className="w-14 h-14" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function AccountLog({ rows }: { rows: AccountLogRow[] }) {
  return (
    <ul className="mt-10 divide-y divide-[var(--lm-line)]">
      {rows.map((r) => {
        const details = auditDetails(r as AuditRow);
        return (
          <li key={r.id} className="py-10 text-[13px]">
            <div className="font-medium">{AUDIT_LABEL[r.action] || r.action}</div>
            {details !== "—" && <div className="mt-2 text-[var(--lm-ink-2)] [overflow-wrap:anywhere]">{details}</div>}
            <div className="mt-2 text-[12px] text-[var(--lm-ink-3)]">
              {r.actor_email || "System"}, {new Date(r.created_at).toLocaleString()}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function auditDetails(a: AuditRow) {
  const d = a.details || {};
  const parts: string[] = [];
  if (a.action.startsWith("user.trial_")) {
    const when = (v: unknown) => (v ? formatWhen(String(v)) : "—");
    if (typeof d.amount === "number" && d.unit) parts.push(trialLength(d.amount, d.unit as TrialUnit));
    if (a.action === "user.trial_granted") parts.push(`Starts ${when(d.starts_at)}, ends ${when(d.new_expires_at)}`);
    else if (a.action === "user.trial_revoked" || a.action === "user.trial_converted") parts.push(`Was to end ${when(d.old_expires_at)}`);
    else parts.push(`End: ${when(d.old_expires_at)} → ${when(d.new_expires_at)}`);
  } else if (a.action === "user.ai_account_assigned" || a.action === "user.ai_account_linked") {
    parts.push(`${d.from ? String(d.from) : "None"} → ${d.to ? String(d.to) : "None"}`);
    if (d.auto) parts.push("Linked automatically when they connected it");
  } else if (a.action === "user.ai_account_released") {
    if (d.from) parts.push(`${String(d.from)} is free to connect again`);
  } else if (a.action === "settings.ai_accounts_self_service") {
    parts.push("Admins no longer assign AI accounts. Each AI account belongs to the one person who connected it.");
  } else if (a.action === "user.ai_plan_signed_out") {
    if (d.account) parts.push(`AI account: ${String(d.account)}`);
  } else if (a.action === "settings.auto_link_ai") {
    parts.push(`${d.from ? "On" : "Off"} → ${d.to ? "On" : "Off"}`);
  } else if (a.action === "settings.model_access") {
    const blocked = toBlocked(d.blocked);
    for (const r of MODEL_ROLES) {
      const off = blocked[r].map(modelAccessName);
      parts.push(`${ROLE_LABEL[r]}: ${off.length ? `${off.join(", ")} turned off` : "every model on"}`);
    }
  } else if (a.action === "user.workspace_ai") {
    const access = (v: unknown) => {
      const o = (v && typeof v === "object" ? v : {}) as { allowed?: unknown; limit?: unknown };
      if (!o.allowed) return "Not allowed";
      return typeof o.limit === "number" ? `Allowed, ${o.limit} builds a month` : "Allowed, no limit";
    };
    parts.push(`${access(d.from)} → ${access(d.to)}`);
  } else if (a.action === "settings.workspace_ai_key") {
    const key = (hint: unknown) => (hint ? `key ending in ${String(hint)}` : "a key");
    parts.push(
      d.change === "removed" ? `Removed ${key(d.hint)}` : d.change === "replaced" ? `Replaced ${key(d.from_hint)} with ${key(d.hint)}` : `Connected ${key(d.hint)}`,
    );
  } else if (a.action === "settings.company_ai_key") {
    const which = d.key === "backup" ? "Backup key" : "Main key";
    parts.push(`${which} ${String(d.change || "changed")}${d.hint ? `, ending in ${String(d.hint)}` : ""}`);
  } else if (a.action === "settings.company_ai" || a.action === "user.company_ai_limit") {
    const t = (v: unknown) => (typeof v === "number" ? v.toLocaleString() : "no limit");
    if ("enabled" in d) parts.push(d.enabled ? "On" : "Off");
    if ("custom" in d && !d.custom) parts.push("Back to everyone's limits");
    else parts.push(`${t(d.window_tokens)} tokens in one usage window, ${"weekly_tokens" in d ? `${t(d.weekly_tokens)} a week, ` : ""}${t(d.monthly_tokens)} a month`);
  } else if (a.action === "settings.plans") {
    parts.push(d.on ? "On" : "Off");
  } else if (a.action === "settings.plan") {
    const [was, now] = [d.before, d.after].map((x) => (x && typeof x === "object" ? x : {}) as Record<string, unknown>);
    const changed = Object.keys(now).filter((k) => JSON.stringify(was[k]) !== JSON.stringify(now[k]));
    parts.push(String(now.name ?? d.plan), changed.length ? `Changed: ${changed.join(", ").replace(/_/g, " ")}` : "Nothing changed");
  } else if (a.action === "settings.razorpay") {
    parts.push(d.connected ? `Connected${d.test ? " in test mode" : ""}` : "Disconnected");
  } else if (a.action === "settings.invoice_details") {
    parts.push(`${String(d.name)}, ${String(d.gstin)}`);
  } else if (a.action === "user.account_rules") {
    parts.push(...accountChangeText(d));
  } else if (a.action === "user.plan") {
    parts.push(d.plan ? `Plan: ${String(d.plan)}` : "No plan", d.until ? `Until ${formatWhen(String(d.until))}` : "");
  } else if (a.action === "user.extra_tokens") {
    parts.push(`${Number(d.tokens).toLocaleString()} tokens`, d.note ? String(d.note) : "");
  } else if (a.action.startsWith("billing.")) {
    if (d.plan) parts.push(`Plan: ${String(d.plan)}`);
    if (d.tokens) parts.push(`${Number(d.tokens).toLocaleString()} tokens`);
    if (d.amount) parts.push(rupees(Number(d.amount)));
    if (d.until) parts.push(`Until ${formatWhen(String(d.until))}`);
    if (d.by) parts.push(d.by === "customer" ? "Cancelled by the customer" : "Stopped at Razorpay");
    if (d.test) parts.push("Test");
  } else if (a.action === "settings.company_ai_payg") {
    const pro = d.price_pro != null && d.price_pro !== d.price_per_million ? `, PRO ${String(d.price_pro)}` : "";
    parts.push(d.enabled ? `On at ${String(d.price_per_million)} per million extra tokens${pro}` : "Off");
  } else if (a.action === "settings.company_ai_team") {
    const t = (v: unknown) => (typeof v === "number" ? v.toLocaleString() : "no limit");
    parts.push(`Everyone together: ${t(d.window_tokens)} tokens a day, ${t(d.monthly_tokens)} a month, spend stop ${d.budget_usd != null ? "$" + String(d.budget_usd) : "none"}`);
  } else if (a.action === "user.company_ai_payg") {
    parts.push(d.allowed ? `Allowed pay-per-use${d.cap_usd != null ? `, credit limit ${String(d.cap_usd)}` : ""}` : "Not allowed pay-per-use");
  } else if (a.action === "user.company_ai_payment") {
    parts.push(`Recorded $${String(d.amount_usd)}`);
  } else if (a.action === "settings.ai_account_removed") {
    if (d.email) parts.push(String(d.email));
  } else if (a.action === "guest.opened_project") {
    if (d.project) parts.push(String(d.project));
  } else if (a.action === "guest.changed") {
    parts.push(guestChange(String(d.what)));
    const on = d.project || d.site || d.app;
    if (on) parts.push(String(on));
    if (d.was) parts.push(`Was: ${String(d.was)}`);
    if (d.now) parts.push(`Now: ${String(d.now)}`);
    if (d.failed) parts.push("Did not work");
  } else if (a.action === "guest.extended") {
    parts.push(`Until ${formatWhen(String(d.expires_at), true, true)}`);
  } else if (a.action === "guest.ended") {
    parts.push(GUEST_END[String(d.ended)] || String(d.ended));
    const minutes = Math.round((+new Date(String(d.ended_at)) - +new Date(String(d.started_at))) / 60_000);
    if (Number.isFinite(minutes)) parts.push(minutes < 1 ? "Lasted under a minute" : `Lasted ${minutes} minute${minutes === 1 ? "" : "s"}`);
    parts.push(`Started ${formatWhen(String(d.started_at), true, true)}, ended ${formatWhen(String(d.ended_at), true, true)}`);
  } else if (a.action === "settings.hosting_connected") {
    if (d.account) parts.push(`Vercel account: ${String(d.account)}`);
  } else if (a.action === "settings.sites_domain") {
    parts.push(`${d.from ? String(d.from) : "None"} → ${d.to ? String(d.to) : "None"}`);
  } else if ("from" in d && "to" in d) {
    const label = (v: unknown) =>
      typeof v === "boolean" || v === null ? (v ? "Required" : "Not required") : ROLE_LABEL[v as LumenRole] || STATUS_LABEL[v as LumenStatus] || String(v);
    parts.push(`${label(d.from)} → ${label(d.to)}`);
  }
  if (a.action === "user.created") {
    if (d.role) parts.push(ROLE_LABEL[d.role as LumenRole] || String(d.role));
    if (d.ai_email) parts.push(`AI account: ${String(d.ai_email)}`);
  }
  if ((a.action === "user.created" || a.action === "user.password_set") && d.must_change_password) parts.push("Chooses own password at sign-in");
  if (a.action === "user.password_set" && d.confirmed_email) parts.push("Email marked as verified");
  if (d.reason) parts.push(`Reason: ${String(d.reason)}`);
  return parts.filter(Boolean).join(" · ") || "—";
}

// ---------------------------------------------------------------- AI setup

function AiSetupTab({ go }: { go: (t: Tab, extra?: Record<string, string>) => void }) {
  const planMode = usePlanMode();
  const plansOnServer = planMode?.mode === "server";
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState<"claude" | null>(null);

  useEffect(() => {
    loadAppSettings(true).then(setSettings, (e: Error) => setLoadError(e.message));
  }, []);

  const update = (next: AppSettings) => {
    setSettings(next);
    rememberSettings(next);
  };

  const saveOwnPlan = async (value: boolean) => {
    if (!settings) return;
    setSaving("claude");
    const { error } = await authClient()!.rpc("admin_set_settings", { p_require_claude_code: value });
    setSaving(null);
    if (error) return void toast.error(rpcError(error));
    update({ ...settings, require_claude_code: value });
    toast.success(value ? "Customers now build with their own AI plan." : "Customers can use any AI option again.");
  };

  return (
    <div className="max-w-[760px] mx-auto">
      <PageTitle title="AI setup" guide="admin-ai" sub="The AI your workspace offers, and which models people may use. One way for customers to build is enough. What each customer gets is set by their plan, under Plans & payments." />
      {loadError && (
        <div className="mb-16">
          <ErrorNote>{loadError}</ErrorNote>
        </div>
      )}

      <WorkspaceKeyCard go={go} />

      <div className="mt-28">
        <CompanyAiAdminCard />
      </div>

      <FreeAiAdminCard />

      <section className="lm-card p-20 mt-16" aria-labelledby="set-own-plan">
        <div className="flex items-start justify-between gap-16">
          <div>
            <h2 id="set-own-plan" className="text-[15px] font-semibold">
              Customers build with their own AI plan
            </h2>
            <p className="mt-4 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">
              When on, customers can only build with their own AI plan,{" "}
              {plansOnServer ? "connected under More, in AI, with their own account" : "signed in on their own computer"}, or with their own API
              keys, which they add under More, in AI. The server&apos;s shared keys are hidden from them and refused by the server. Admin roles keep
              every option.
            </p>
            <LearnButton guide="admin-own-ai" className="mt-10" />
          </div>
          <ToggleSwitch
            checked={settings ? settings.require_claude_code : null}
            label="Require customers to use their own AI plan"
            busy={saving === "claude"}
            onChange={saveOwnPlan}
          />
        </div>
        <p className="mt-14 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
          {plansOnServer ? (
            <>
              Each person connects their own AI plan under More, in AI: they sign in on the official sign-in page, and the sign-in stays in a
              private folder on this server that only their builds use. {brand.shortName} never sees their password and never reads the sign-in.
              Each AI account belongs to the one person who connected it, so an account already connected to someone else is refused. To
              stop one person from building, open them in User management and choose Pause AI, or Sign out AI plan.
            </>
          ) : (
            <>
              A customer&apos;s AI plan only works when they run {brand.shortName} on their own computer. {brand.shortName} records which AI account and plan
              they connected, and never stores their login. Each AI account belongs to the one person who connected it, so an account already
              connected to someone else is refused. To stop one person from building, open them in User management and choose Pause AI.
            </>
          )}
        </p>
        {plansOnServer && planMode && !planMode.lasting && (
          <p role="status" className="mt-10 flex gap-6 text-[12px] leading-[18px] text-[var(--lm-warn-ink)]">
            <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
            <span>
              Connected AI plans are kept in a temporary folder, so everyone has to connect again after each update or restart. Add a lasting
              folder to the server (on Railway, a volume) and set AI_STUDIO_DATA_DIR to it.
            </span>
          </p>
        )}
      </section>

      {settings ? (
        <ModelAccessCard
          saved={settings.blocked_models}
          ownPlanOnly={settings.require_claude_code}
          onSaved={(blocked) => update({ ...settings, blocked_models: blocked })}
        />
      ) : (
        !loadError && (
          <section className="lm-card p-20 mt-16 flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)]">
            <Loader2 className="w-14 h-14 animate-spin" aria-hidden /> Loading model access…
          </section>
        )
      )}
    </div>
  );
}

/** Same check as looksLikeApiKey in lib/ai/workspace-key.ts, so a mistyped key never leaves the browser */
const looksLikeApiKey = (k: string) => /^sk-ant-[A-Za-z0-9_-]{20,400}$/.test(k);

/**
 * The workspace AI key: one Anthropic API key that people an admin chooses can build with. The server checks it
 * with Anthropic, encrypts it and keeps only the encrypted copy; this page never receives the key back.
 */
function WorkspaceKeyCard({ go }: { go: (t: Tab, extra?: Record<string, string>) => void }) {
  const [status, setStatus] = useState<WorkspaceKeyStatus | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState<"connect" | "test" | "remove" | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [keyInput, setKeyInput] = useState("");
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removeError, setRemoveError] = useState("");

  useEffect(() => {
    let alive = true;
    workspaceKeyCall("GET").then((r) => {
      if (!alive) return;
      if (r.status) setStatus(r.status);
      else setLoadError(r.error || "Couldn't load the workspace AI key.");
    });
    return () => {
      alive = false;
    };
  }, []);

  const connect = async () => {
    const key = keyInput.trim();
    setError("");
    if (!looksLikeApiKey(key)) {
      setError("That doesn't look like an Anthropic API key. It starts with sk-ant-.");
      return;
    }
    const replaced = !!status?.connected;
    setBusy("connect");
    const r = await workspaceKeyCall("POST", { action: "connect", key });
    setBusy(null);
    if (r.error) return void setError(r.error);
    setKeyInput("");
    setReplacing(false);
    if (r.status) setStatus(r.status);
    toast.success(replaced ? "Workspace AI key replaced." : "Workspace AI key connected.");
  };

  const test = async () => {
    setBusy("test");
    const r = await workspaceKeyCall("POST", { action: "test" });
    setBusy(null);
    if (r.status) setStatus(r.status);
    if (r.error) toast.error(r.error);
    else toast.success("The workspace AI key works.");
  };

  const remove = async () => {
    setRemoveError("");
    setBusy("remove");
    const r = await workspaceKeyCall("DELETE");
    setBusy(null);
    if (r.error) return void setRemoveError(r.error);
    if (r.status) setStatus(r.status);
    setConfirmRemove(false);
    setReplacing(false);
    toast.success("Workspace AI key removed.");
  };

  const ready = status?.encryption === "ready";
  const showForm = !!status && (!status.connected || replacing);
  // "no_secret" is explained by the setup steps shown above the key
  const problem = !status?.connected
    ? null
    : !ready
      ? "no_secret"
      : status.readable === false
        ? "unreadable"
        : status.check_ok === false
          ? "rejected"
          : null;
  const warn = "mt-10 flex gap-6 text-[12px] leading-[18px] text-[var(--lm-warn-ink)]";

  return (
    <section className="lm-card p-20" aria-labelledby="set-workspace-key">
      <div className="flex items-start gap-12">
        <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">
          <KeyRound className="w-18 h-18" aria-hidden />
        </div>
        <div className="min-w-0">
          <h2 id="set-workspace-key" className="text-[15px] font-semibold">
            Workspace AI key
          </h2>
          <p className="mt-4 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">
            Connect one Anthropic API key for your workspace. The people you choose in User management can build with it, each with an
            optional monthly limit, without a key or AI plan of their own. Their builds are billed to the Anthropic account that owns the key.
          </p>
          <LearnButton guide="admin-workspace-key" className="mt-10" />
        </div>
      </div>

      {loadError && (
        <div className="mt-14">
          <ErrorNote>{loadError}</ErrorNote>
        </div>
      )}
      {!status && !loadError && (
        <p className="mt-14 flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)]">
          <Loader2 className="w-14 h-14 animate-spin" aria-hidden /> Loading…
        </p>
      )}

      {status && !ready && <EncryptionSetup envName={status.encryptionEnv} tooShort={status.encryption === "too_short"} connected={status.connected} />}

      {status?.connected && (
        <div className="mt-14 rounded-12 border border-[var(--lm-line)] p-12 text-[13px]">
          <div className="flex flex-wrap items-center gap-8">
            <span
              className={`inline-flex items-center h-22 px-8 rounded-full text-[12px] font-medium ${
                problem ? "bg-[var(--lm-warn-bg)] text-[var(--lm-warn-ink)]" : "bg-[var(--lm-ok-bg)] text-[var(--lm-ok-ink)]"
              }`}
            >
              {problem ? "Needs attention" : "Connected"}
            </span>
            <span className="font-medium">Key ending in {status.hint}</span>
          </div>
          <dl className="mt-10 grid grid-cols-2 gap-x-12 gap-y-8">
            <Detail label="Added by">{status.added_by || "—"}</Detail>
            <Detail label="Added">{timeAgo(status.added_at)}</Detail>
            <Detail label="Last checked">{status.checked_at ? `${timeAgo(status.checked_at)}${status.check_ok === false ? " (rejected)" : ""}` : "—"}</Detail>
            <Detail label="Builds this month">{status.builds_month}</Detail>
          </dl>
          {problem === "unreadable" && (
            <p role="alert" className={warn}>
              <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
              <span>
                This server can&apos;t read the saved key: it was saved by a server with a different {status.encryptionEnv}. Use the same value
                everywhere {brand.shortName} runs, or replace the key here. Until then, builds with it are refused.
              </span>
            </p>
          )}
          {problem === "rejected" && (
            <p role="alert" className={warn}>
              <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
              <span>Anthropic rejected this key at the last check, so builds with it fail. Replace it with a working key.</span>
            </p>
          )}
          <div className="mt-12 flex flex-wrap gap-8">
            <button className="lm-btn lm-btn-outline !h-32" disabled={!!busy || !ready || status.readable === false} onClick={test}>
              {busy === "test" ? <Loader2 className="w-14 h-14 animate-spin" /> : <RefreshCw className="w-14 h-14" />} Test key
            </button>
            {!replacing && (
              <button
                className="lm-btn lm-btn-outline !h-32"
                disabled={!!busy || !ready}
                onClick={() => {
                  setReplacing(true);
                  setError("");
                }}
              >
                <KeyRound className="w-14 h-14" /> Replace key
              </button>
            )}
            <button
              className="lm-btn lm-btn-ghost !h-32 !text-[var(--lm-danger-ink)]"
              disabled={!!busy}
              onClick={() => {
                setRemoveError("");
                setConfirmRemove(true);
              }}
            >
              <Trash2 className="w-14 h-14" /> Remove key
            </button>
          </div>
        </div>
      )}

      {showForm && status && (
        <form
          className="mt-14"
          onSubmit={(e) => {
            e.preventDefault();
            connect();
          }}
        >
          <label htmlFor="ws-key-input" className="text-[13px] font-medium">
            {status.connected ? "New Anthropic API key" : "Anthropic API key"}
          </label>
          <div className="mt-6 flex flex-col sm:flex-row gap-8">
            <input
              id="ws-key-input"
              className="lm-input flex-1 min-w-0 font-mono"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="sk-ant-…"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              disabled={!ready || busy === "connect"}
              aria-invalid={!!error}
              aria-describedby="ws-key-help"
            />
            <div className="flex gap-8">
              <button type="submit" className="lm-btn lm-btn-dark" disabled={!ready || !!busy || !keyInput.trim()}>
                {busy === "connect" ? <Loader2 className="w-14 h-14 animate-spin" /> : <Check className="w-14 h-14" />}{" "}
                {busy === "connect" ? "Checking…" : status.connected ? "Replace key" : "Connect key"}
              </button>
              {replacing && (
                <button
                  type="button"
                  className="lm-btn lm-btn-ghost"
                  disabled={busy === "connect"}
                  onClick={() => {
                    setReplacing(false);
                    setKeyInput("");
                    setError("");
                  }}
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
          {error && (
            <p role="alert" className="mt-6 text-[12px] text-[var(--lm-danger-ink)]">
              {error}
            </p>
          )}
          <p id="ws-key-help" className="mt-6 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
            Create a key at{" "}
            <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer" className="underline">
              console.anthropic.com
            </a>
            . {brand.shortName} checks it with Anthropic, encrypts it, and never shows it again, not even to you.
          </p>
        </form>
      )}

      {status?.connected && (
        <div className="mt-14 flex flex-wrap items-center gap-x-10 gap-y-8 rounded-10 px-12 py-10 text-[13px] bg-[var(--lm-chip)] text-[var(--lm-ink-2)]">
          <span className="flex-1 min-w-[200px]">
            {status.members === 0
              ? "Only Super Admins can use it so far."
              : `${status.members} ${status.members === 1 ? "person" : "people"} besides Super Admins can use it.`}
            {status.at_limit > 0 && ` ${status.at_limit} reached their monthly limit.`}
          </span>
          <button type="button" className="lm-btn lm-btn-outline !h-30" onClick={() => go("users", { claude: "workspace" })}>
            Manage who can use it
          </button>
        </div>
      )}

      {status?.serverKey && (
        <p className="mt-14 flex gap-6 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
          <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
          <span>
            This server also has its own Anthropic key (ANTHROPIC_API_KEY or the AI Gateway). People you haven&apos;t allowed here can still
            build with that key, except customers while they must use their own AI plan.
          </span>
        </p>
      )}

      <Dialog open={confirmRemove} onClose={busy === "remove" ? undefined : () => setConfirmRemove(false)} labelledBy="ws-remove-title">
        <h2 id="ws-remove-title" className="text-[18px] font-semibold tracking-[-0.01em]">
          Remove the workspace AI key?
        </h2>
        <p className="mt-6 text-[14px] leading-[21px] text-[var(--lm-ink-2)]">
          Nobody can build with it until a Super Admin connects a key again. Who may use it, and their limits, stay as they are. To stop the
          key working everywhere, also delete it in the Anthropic Console.
        </p>
        {removeError && (
          <div className="mt-12">
            <ErrorNote>{removeError}</ErrorNote>
          </div>
        )}
        <div className="mt-18 flex justify-end gap-8">
          <button className="lm-btn lm-btn-ghost" onClick={() => setConfirmRemove(false)} disabled={busy === "remove"}>
            Cancel
          </button>
          <button className="lm-btn lm-btn-danger" onClick={remove} disabled={busy === "remove"}>
            {busy === "remove" && <Loader2 className="w-14 h-14 animate-spin" />} Remove key
          </button>
        </div>
      </Dialog>
    </section>
  );
}

/**
 * How to add the secret the server encrypts the workspace AI key with. The random value is made in this
 * browser and only copied to the clipboard; it is never sent or saved anywhere.
 */
function EncryptionSetup({ envName, tooShort, connected }: { envName: string; tooShort: boolean; connected: boolean }) {
  const [value, setValue] = useState("");
  const [copied, setCopied] = useState(false);
  const make = async () => {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const v = btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    setValue(v);
    try {
      await navigator.clipboard.writeText(v);
      setCopied(true);
      toast.success(`Copied. Paste it as the value of ${envName}.`);
    } catch {
      setCopied(false);
    }
  };
  const code = "font-mono text-[12px] rounded-4 bg-[var(--lm-surface)] px-4 py-1 border border-[var(--lm-warn-line)]";
  return (
    <div className="mt-14 rounded-12 border border-[var(--lm-warn-line)] bg-[var(--lm-warn-bg)] p-14 text-[13px]">
      <div className="flex items-start gap-8 font-medium text-[var(--lm-ink)]">
        <AlertTriangle className="w-16 h-16 shrink-0 mt-1 text-[var(--lm-warn-ink)]" aria-hidden />
        {tooShort ? `${envName} is too short` : "One setup step first"}
      </div>
      <p className="mt-6 leading-[19px] text-[var(--lm-ink-2)]">
        {tooShort
          ? `The ${envName} on this server has fewer than 32 characters, so ${brand.shortName} doesn't use it.`
          : `${brand.shortName} encrypts the key with a secret that only your server knows, called ${envName}. This server doesn't have it yet.`}
        {connected && " Until it does, nobody can build with the saved key."}
      </p>
      <ol className="mt-10 flex flex-col gap-8 list-decimal pl-20 leading-[19px] text-[var(--lm-ink-2)]">
        <li>
          Make a random value:{" "}
          <button type="button" className="lm-btn lm-btn-outline !h-28 !px-8 ml-4 align-middle" onClick={make}>
            <Copy className="w-12 h-12" aria-hidden /> {value ? "Make another" : "Copy a random value"}
          </button>
          {value && copied && (
            <span role="status" className="ml-8 text-[12px] text-[var(--lm-ok-ink)]">
              Copied
            </span>
          )}
          {value && !copied && (
            <div className="mt-8">
              <CopyField label="Your value (copy it now: it isn't saved anywhere)" value={value} mono />
            </div>
          )}
        </li>
        <li>
          On Railway, open your service, then Variables, then New Variable. Name it <code className={code}>{envName}</code>, paste the value,
          and deploy the change.
        </li>
        <li>
          If you also run {brand.shortName} on your computer, add <code className={code}>{envName}=</code> followed by the same value to .env.local,
          then restart {brand.shortName}. Every copy of {brand.shortName} that uses this workspace needs the same value.
        </li>
        <li>Reload this page, then connect the key.</li>
      </ol>
    </div>
  );
}

function ToggleSwitch({ checked, label, busy, onChange }: { checked: boolean | null; label: string; busy: boolean; onChange: (v: boolean) => void }) {
  if (checked === null) return <Loader2 className="w-16 h-16 animate-spin shrink-0 mt-4" aria-label="Loading" />;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={busy}
      onClick={() => onChange(!checked)}
      className={`relative shrink-0 w-[44px] h-[26px] rounded-full transition-colors ${checked ? "bg-[var(--lm-ink)]" : "bg-[var(--lm-line-2,#d4d4d4)]"} disabled:opacity-60`}
    >
      <span className={`absolute top-[3px] w-[20px] h-[20px] rounded-full shadow transition-all ${checked ? "left-[21px] bg-[var(--lm-bg)]" : "left-[3px] bg-white"}`} />
    </button>
  );
}

const MODEL_GROUPS: { key: "latest" | "earlier" | "other"; title: string; rows: { key: string; name: string; note: string }[] }[] = [
  { key: "latest", title: "Latest models", rows: STUDIO_MODELS.filter((m) => m.latest).map((m) => ({ key: m.id, name: m.name, note: m.blurb })) },
  { key: "earlier", title: "Earlier versions", rows: STUDIO_MODELS.filter((m) => !m.latest).map((m) => ({ key: m.id, name: m.name, note: m.blurb })) },
  {
    key: "other",
    title: "Other providers",
    rows: OTHER_MODELS.map((m) => ({ key: m.id, name: appConfig.ai.modelDisplayNames[m.id] || m.id, note: m.note })),
  },
];
const EARLIER_KEYS = MODEL_GROUPS[1].rows.map((r) => r.key);
const sameKeys = (a: string[], b: string[]) => a.length === b.length && a.every((k) => b.includes(k));

/** Which models each role may pick: a checked box means the role can use that model. */
function ModelAccessCard({ saved, ownPlanOnly, onSaved }: { saved: BlockedModels; ownPlanOnly: boolean; onSaved: (b: BlockedModels) => void }) {
  const [draft, setDraft] = useState<BlockedModels>(saved);
  const [busy, setBusy] = useState(false);
  const [showEarlier, setShowEarlier] = useState(() => MODEL_ROLES.some((r) => saved[r].some((k) => EARLIER_KEYS.includes(k))));
  useEffect(() => setDraft(saved), [saved]);

  const dirty = MODEL_ROLES.some((r) => !sameKeys(draft[r], saved[r]));
  const toggle = (r: ModelRole, key: string) =>
    setDraft((d) => ({ ...d, [r]: d[r].includes(key) ? d[r].filter((k) => k !== key) : [...d[r], key] }));
  const earlierOff = MODEL_ROLES.reduce((n, r) => n + draft[r].filter((k) => EARLIER_KEYS.includes(k)).length, 0);

  // Roles left with nothing to build with (customers on their own plan only use the Anthropic models)
  const stuck = MODEL_ROLES.filter((r) => {
    const studioOn = STUDIO_MODELS.some((m) => !draft[r].includes(m.id));
    const otherOn = OTHER_MODELS.some((m) => !draft[r].includes(m.id));
    return r === "customer" && ownPlanOnly ? !studioOn : !studioOn && !otherOn;
  });

  const save = async () => {
    setBusy(true);
    const { error } = await authClient()!.rpc("admin_set_model_access", { p_blocked: draft });
    setBusy(false);
    if (error) return void toast.error(rpcError(error));
    onSaved(draft);
    toast.success("Model access saved. It applies from the next build.");
  };

  return (
    <section className="lm-card p-20 mt-16" aria-labelledby="set-models">
      <h2 id="set-models" className="text-[15px] font-semibold">
        Models by role
      </h2>
      <p className="mt-4 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">
        Choose which models each role can use. Turned-off models are hidden from their model menu and refused by the server, whether they
        pay with their own AI plan or an API key. Super Admins can always use every model.
      </p>
      <LearnButton guide="admin-models" className="mt-10" />

      <div className="mt-14 -mx-20 px-20 overflow-x-auto">
        <table className="w-full min-w-[440px] text-[13px] border-collapse">
          <caption className="sr-only">Models each role can use. A checked box means the role can use that model.</caption>
          <thead>
            <tr className="text-[12px] text-[var(--lm-ink-3)]">
              <th scope="col" className="pb-8 text-left font-medium">
                Model
              </th>
              {MODEL_ROLES.map((r) => (
                <th key={r} scope="col" className="pb-8 w-[96px] text-center font-medium">
                  {ROLE_LABEL[r]}
                </th>
              ))}
            </tr>
          </thead>
          {MODEL_GROUPS.map((g) => (
            <tbody key={g.key}>
              <tr>
                <th
                  scope="colgroup"
                  colSpan={MODEL_ROLES.length + 1}
                  className="pt-14 pb-6 text-left text-[11px] font-semibold uppercase tracking-wide text-[var(--lm-ink-3)] border-b border-[var(--lm-line)]"
                >
                  {g.key === "earlier" ? (
                    <button
                      type="button"
                      onClick={() => setShowEarlier((s) => !s)}
                      aria-expanded={showEarlier}
                      className="inline-flex items-center gap-4 uppercase tracking-wide hover:text-[var(--lm-ink)]"
                    >
                      <ChevronRight className={`w-12 h-12 transition-transform ${showEarlier ? "rotate-90" : ""}`} aria-hidden />
                      {g.title} ({g.rows.length})
                      {!showEarlier && earlierOff > 0 && <span className="normal-case tracking-normal font-medium"> · {earlierOff} turned off</span>}
                    </button>
                  ) : (
                    g.title
                  )}
                </th>
              </tr>
              {(g.key !== "earlier" || showEarlier) &&
                g.rows.map((m) => (
                  <tr key={m.key} className="border-b border-[var(--lm-line)]">
                    <th scope="row" className="py-8 pr-12 text-left font-normal">
                      <span className="block font-medium text-[var(--lm-ink)]">{m.name}</span>
                      <span className="block text-[12px] text-[var(--lm-ink-3)]">{m.note}</span>
                    </th>
                    {MODEL_ROLES.map((r) => (
                      <td key={r} className="py-8 text-center">
                        <input
                          type="checkbox"
                          className="w-16 h-16 align-middle cursor-pointer accent-[var(--lm-ink)] disabled:cursor-not-allowed"
                          checked={!draft[r].includes(m.key)}
                          onChange={() => toggle(r, m.key)}
                          disabled={busy}
                          aria-label={`${m.name} for ${ROLE_LABEL[r]}`}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          ))}
        </table>
      </div>

      {ownPlanOnly && (
        <p className="mt-12 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
          Customers build with their own AI plan right now: they can use the other providers only with their own keys.
        </p>
      )}
      {stuck.length > 0 && (
        <p role="alert" className="mt-12 flex gap-6 text-[12px] leading-[18px] text-[var(--lm-warn-ink)]">
          <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
          <span>
            {stuck.map((r) => ROLE_LABEL[r]).join(" and ")} accounts have no model they can use, so they can&apos;t build. Turn on at least one
            model for them.
          </span>
        </p>
      )}

      <div className="mt-16 flex flex-wrap items-center justify-end gap-8">
        {dirty && <span className="mr-auto text-[12px] text-[var(--lm-ink-3)]">You have unsaved changes.</span>}
        <button type="button" className="lm-btn lm-btn-ghost" disabled={!dirty || busy} onClick={() => setDraft(saved)}>
          Discard
        </button>
        <button type="button" className="lm-btn lm-btn-dark" disabled={!dirty || busy} onClick={save}>
          {busy && <Loader2 className="w-14 h-14 animate-spin" aria-hidden />}
          Save changes
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- shared bits

function ClaudeCell({ user }: { user: AdminUser }) {
  const state = user.claude_state || "never";
  const tone = state === "connected" ? "bg-[var(--lm-ok)]" : state === "api_key" || state === "signed_out" ? "bg-[var(--lm-warn)]" : "bg-[var(--lm-ink-3)]";
  const warning = user.ai_shared > 0 ? "Shared" : null;
  return (
    <span className="inline-flex items-center gap-6" title={user.claude_email || undefined}>
      <span className={`lm-dot ${tone}`} />
      <span className={state === "connected" ? "" : "text-[var(--lm-ink-3)]"}>
        {CLAUDE_LABEL[state]}
        {state === "connected" && user.claude_plan ? ` · ${planLabel(user.claude_plan)}` : ""}
      </span>
      {warning && (
        <span className="inline-flex items-center gap-4 h-20 px-6 rounded-full text-[11px] font-medium bg-[var(--lm-warn-bg)] text-[var(--lm-warn-ink)]">
          <AlertTriangle className="w-12 h-12" aria-hidden /> {warning}
        </span>
      )}
    </span>
  );
}

/** A value to hand to someone (a temporary password, sign-in details) with a copy button. */
function CopyField({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <div className="text-[12px] text-[var(--lm-ink-3)]">{label}</div>
      <div className="mt-4 flex items-center gap-6">
        <code className={`flex-1 min-w-0 truncate rounded-8 bg-[var(--lm-chip)] px-10 py-7 text-[13px] select-all ${mono ? "font-mono" : "font-sans"}`}>{value}</code>
        <button
          type="button"
          className="lm-btn lm-btn-outline !h-32 shrink-0"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            } catch {
              toast.error("Couldn't copy. Select the text and copy it instead.");
            }
          }}
          aria-label={`Copy ${label.toLowerCase()}`}
        >
          {copied ? <Check className="w-14 h-14" /> : <Copy className="w-14 h-14" />}
        </button>
      </div>
    </div>
  );
}

/** Temporary password input: generated for you, editable, with the sign-up rules shown. */
function TempPasswordField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-col gap-6">
      <span className="text-[13px] font-medium">Temporary password</span>
      <div className="flex gap-6">
        <input className="lm-input flex-1 min-w-0 font-mono" value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" spellCheck={false} aria-label="Temporary password" />
        <button type="button" className="lm-btn lm-btn-outline shrink-0" onClick={() => onChange(generatePassword())} title="Make a new strong password">
          <RefreshCw className="w-14 h-14" /> <span className="hidden sm:inline">New</span>
        </button>
      </div>
      {!passwordIsStrong(value) && <PasswordChecklist password={value} />}
    </div>
  );
}

function signInDetails(email: string, password: string, mustChange: boolean) {
  return [
    `Sign in to ${brand.name}`,
    `Email: ${email}`,
    `Temporary password: ${password}`,
    mustChange ? "You'll choose your own password the first time you sign in." : "",
  ]
    .filter(Boolean)
    .join("\n");
}

const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

function AddUserDialog({
  open,
  canAssignRoles,
  onClose,
  onCreated,
}: {
  open: boolean;
  canAssignRoles: boolean;
  onClose: () => void;
  onCreated: (email: string) => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<LumenRole>("customer");
  const [password, setPassword] = useState("");
  const [mustChange, setMustChange] = useState(true);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ email: string; password: string; mustChange: boolean } | null>(null);

  useEffect(() => {
    if (open) {
      setName("");
      setEmail("");
      setRole("customer");
      setPassword(generatePassword());
      setMustChange(true);
      setTouched(false);
      setError("");
      setDone(null);
    }
  }, [open]);

  const problems = {
    name: !name.trim() ? "Enter their name." : "",
    email: !isEmail(email) ? "Enter a valid email address." : "",
    password: !passwordIsStrong(password) ? "The password doesn't meet all the rules yet." : "",
  };
  const show = (k: keyof typeof problems) => (touched ? problems[k] : "");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setError("");
    if (Object.values(problems).some(Boolean)) return;
    setBusy(true);
    try {
      await adminCall("create_user", {
        full_name: name.trim(),
        email: email.trim(),
        role,
        password,
        must_change_password: mustChange,
      });
      setDone({ email: email.trim().toLowerCase(), password, mustChange });
      onCreated(email.trim().toLowerCase());
    } catch (err) {
      setError(err instanceof Error ? err.message : "The account could not be created.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} labelledBy="add-user-title">
      {done ? (
        <div>
          <div className="w-40 h-40 rounded-full bg-[var(--lm-ok-bg)] text-[var(--lm-ok-ink)] flex items-center justify-center">
            <Check className="w-20 h-20" />
          </div>
          <h2 id="add-user-title" className="mt-12 text-[18px] font-semibold tracking-[-0.01em]">
            Account ready
          </h2>
          <p className="mt-6 text-[14px] leading-[21px] text-[var(--lm-ink-2)]">
            <b className="text-[var(--lm-ink)]">{done.email}</b> is approved and can sign in now. Send them these details privately, for example in a
            direct message. This is the only time the password is shown.
          </p>
          <div className="mt-14 flex flex-col gap-10">
            <CopyField label="Email" value={done.email} />
            <CopyField label="Temporary password" value={done.password} mono />
            <CopyField label="Sign-in details to send" value={signInDetails(done.email, done.password, done.mustChange).replace(/\n/g, " · ")} />
          </div>
          <div className="mt-18 flex justify-end">
            <button className="lm-btn lm-btn-dark" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} noValidate>
          <h2 id="add-user-title" className="text-[18px] font-semibold tracking-[-0.01em]">
            Add a user
          </h2>
          <p className="mt-6 text-[14px] leading-[21px] text-[var(--lm-ink-2)]">
            The account is approved and its email counts as verified, so they can sign in right away with the temporary password, even if
            emails don&apos;t reach them.
          </p>
          <div className="mt-14 flex flex-col gap-12">
            <label className="flex flex-col gap-6">
              <span className="text-[13px] font-medium">Full name</span>
              <TextInput value={name} onChange={(e) => setName(e.target.value)} invalid={!!show("name")} autoComplete="off" maxLength={100} autoFocus />
              {show("name") && <span className="text-[12px] text-[var(--lm-danger-ink)]">{show("name")}</span>}
            </label>
            <label className="flex flex-col gap-6">
              <span className="text-[13px] font-medium">Email</span>
              <TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} invalid={!!show("email")} autoComplete="off" placeholder="name@company.com" />
              {show("email") && <span className="text-[12px] text-[var(--lm-danger-ink)]">{show("email")}</span>}
            </label>
            <label className="flex flex-col gap-6">
              <span className="text-[13px] font-medium">Role</span>
              <select className="lm-input" value={role} onChange={(e) => setRole(e.target.value as LumenRole)} disabled={!canAssignRoles}>
                {(canAssignRoles ? (Object.keys(ROLE_LABEL) as LumenRole[]) : (["customer"] as LumenRole[])).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </select>
              {!canAssignRoles && <span className="text-[12px] text-[var(--lm-ink-3)]">Only a Super Admin can add another admin.</span>}
            </label>
            <TempPasswordField value={password} onChange={setPassword} />
            <label className="flex items-start gap-8 text-[13px]">
              <input type="checkbox" className="mt-3" checked={mustChange} onChange={(e) => setMustChange(e.target.checked)} />
              <span>Ask them to choose their own password the first time they sign in (recommended)</span>
            </label>
            <p className="text-[12px] text-[var(--lm-ink-3)]">They connect their own AI plan themselves, under More in AI, after they sign in.</p>
          </div>
          {error && (
            <div className="mt-12">
              <ErrorNote>{error}</ErrorNote>
            </div>
          )}
          <div className="mt-18 flex justify-end gap-8">
            <button type="button" className="lm-btn lm-btn-ghost" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="lm-btn lm-btn-dark" disabled={busy}>
              {busy ? <Loader2 className="w-14 h-14 animate-spin" /> : <UserPlus className="w-14 h-14" />} Add user
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/** Give an existing account a new temporary password (when they can't sign in or reset it themselves). */
function TempPasswordDialog({ open, user, onClose, onDone }: { open: boolean; user: AdminUser; onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [mustChange, setMustChange] = useState(true);
  const [confirmEmail, setConfirmEmail] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (open) {
      setPassword(generatePassword());
      setMustChange(true);
      setConfirmEmail(!user.email_verified);
      setError("");
      setDone(false);
    }
  }, [open, user.email_verified]);

  const save = async () => {
    setError("");
    if (!passwordIsStrong(password)) {
      setError("The password doesn't meet all the rules yet.");
      return;
    }
    setBusy(true);
    try {
      await adminCall("set_password", { user_id: user.id, password, must_change_password: mustChange, confirm_email: confirmEmail });
      setDone(true);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The password could not be set.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} labelledBy="temp-password-title">
      <h2 id="temp-password-title" className="text-[18px] font-semibold tracking-[-0.01em] break-words">
        {done ? "New password set" : `Set a temporary password for ${user.email}?`}
      </h2>
      {done ? (
        <>
          <p className="mt-6 text-[14px] leading-[21px] text-[var(--lm-ink-2)]">
            Send them these details privately. This is the only time the password is shown.
          </p>
          <div className="mt-14 flex flex-col gap-10">
            <CopyField label="Temporary password" value={password} mono />
            <CopyField label="Sign-in details to send" value={signInDetails(user.email, password, mustChange).replace(/\n/g, " · ")} />
          </div>
          <div className="mt-18 flex justify-end">
            <button className="lm-btn lm-btn-dark" onClick={onClose}>
              Done
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="mt-6 text-[14px] leading-[21px] text-[var(--lm-ink-2)]">
            Use this when they can&apos;t sign in and the reset email doesn&apos;t reach them. Their old password stops working and they are signed
            out everywhere.
          </p>
          <div className="mt-14 flex flex-col gap-12">
            <TempPasswordField value={password} onChange={setPassword} />
            <label className="flex items-start gap-8 text-[13px]">
              <input type="checkbox" className="mt-3" checked={mustChange} onChange={(e) => setMustChange(e.target.checked)} />
              <span>Ask them to choose their own password when they next sign in (recommended)</span>
            </label>
            {!user.email_verified && (
              <label className="flex items-start gap-8 text-[13px]">
                <input type="checkbox" className="mt-3" checked={confirmEmail} onChange={(e) => setConfirmEmail(e.target.checked)} />
                <span>Also mark their email as verified (their verification email never arrived)</span>
              </label>
            )}
          </div>
          {error && (
            <div className="mt-12">
              <ErrorNote>{error}</ErrorNote>
            </div>
          )}
          <div className="mt-18 flex justify-end gap-8">
            <button className="lm-btn lm-btn-ghost" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button className="lm-btn lm-btn-dark" onClick={save} disabled={busy}>
              {busy ? <Loader2 className="w-14 h-14 animate-spin" /> : <KeyRound className="w-14 h-14" />} Set password
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}

/** In the user list: this person may build with the workspace AI key, and how many builds they used this month. */
function WorkspaceChip({ user }: { user: AdminUser }) {
  const limit = user.workspace_ai_limit;
  const usedUp = limit != null && user.workspace_ai_builds >= limit;
  return (
    <span
      className={`inline-flex items-center gap-4 h-20 px-6 rounded-full text-[11px] font-medium ${
        usedUp ? "bg-[var(--lm-warn-bg)] text-[var(--lm-warn-ink)]" : "bg-[var(--lm-chip)] text-[var(--lm-ink-2)]"
      }`}
      title={`Can build with the workspace AI key: ${user.workspace_ai_builds}${limit != null ? ` of ${limit}` : ""} builds this month`}
    >
      <KeyRound className="w-12 h-12" aria-hidden /> Workspace key{limit != null ? ` ${user.workspace_ai_builds}/${limit}` : ""}
    </span>
  );
}

/** Whether this person may build with the workspace AI key, their monthly limit, and their builds this month. */
function WorkspaceAccess({
  user,
  editable,
  viewerIsSuperAdmin,
  onChanged,
}: {
  user: AdminUser;
  editable: boolean;
  viewerIsSuperAdmin: boolean;
  onChanged: () => void;
}) {
  const connected = useWorkspaceKeyConnected();
  const [busy, setBusy] = useState<"toggle" | "limit" | null>(null);
  const [limit, setLimit] = useState(user.workspace_ai_limit?.toString() || "");
  const [error, setError] = useState("");
  const superAdmin = user.role === "super_admin";
  const allowed = superAdmin || user.workspace_ai;
  const limitId = `ws-limit-${user.id}`;

  useEffect(() => {
    setLimit(user.workspace_ai_limit?.toString() || "");
    setError("");
  }, [user.id, user.workspace_ai_limit]);

  const save = async (nextAllowed: boolean, nextLimit: number | null, what: "toggle" | "limit") => {
    setError("");
    setBusy(what);
    const { error } = await authClient()!.rpc("admin_set_workspace_ai", { p_user: user.id, p_allowed: nextAllowed, p_limit: nextLimit });
    setBusy(null);
    if (error) return void setError(rpcError(error));
    toast.success(
      !nextAllowed
        ? `${user.email} can no longer build with the workspace AI key.`
        : what === "toggle"
          ? `${user.email} can build with the workspace AI key.`
          : nextLimit
            ? `${user.email} can make ${nextLimit} ${nextLimit === 1 ? "build" : "builds"} a month with the workspace AI key.`
            : `${user.email} has no monthly limit on the workspace AI key.`,
    );
    onChanged();
  };

  const saveLimit = () => {
    const text = limit.trim();
    if (!text) return void save(true, null, "limit");
    const n = Number(text);
    if (!Number.isInteger(n) || n < 1 || n > 100000) {
      setError("Enter a monthly limit from 1 to 100000 builds, or leave it empty for no limit.");
      return;
    }
    save(true, n, "limit");
  };
  const limitChanged = limit.trim() !== (user.workspace_ai_limit?.toString() || "");
  const usedUp = !superAdmin && user.workspace_ai && user.workspace_ai_limit != null && user.workspace_ai_builds >= user.workspace_ai_limit;
  const warn = "mt-10 flex gap-6 text-[12px] leading-[18px] text-[var(--lm-warn-ink)]";

  return (
    <>
      <h3 className="mt-28 text-[13px] font-semibold">Workspace AI key</h3>
      <div className="mt-8 rounded-12 border border-[var(--lm-line)] p-12 text-[13px]">
        {superAdmin ? (
          <p className="leading-[19px] text-[var(--lm-ink-2)]">Super Admins can always build with the workspace AI key, with no monthly limit.</p>
        ) : (
          <div className="flex items-start justify-between gap-12">
            <div>
              <div className="font-medium">Can build with the workspace AI key</div>
              <p className="mt-2 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
                Their builds with API-key models use the key connected in AI setup
                {user.role === "customer" ? ", even while customers must use their own AI plan" : ""}.
              </p>
            </div>
            {editable ? (
              <ToggleSwitch
                checked={user.workspace_ai}
                label={`Let ${user.email} build with the workspace AI key`}
                busy={busy !== null}
                onChange={(v) => save(v, v ? user.workspace_ai_limit : null, "toggle")}
              />
            ) : (
              <span className="shrink-0 text-[var(--lm-ink-2)]">{user.workspace_ai ? "Yes" : "No"}</span>
            )}
          </div>
        )}

        {user.workspace_ai && !superAdmin && (
          <div className="mt-12">
            <label htmlFor={limitId} className="text-[12px] text-[var(--lm-ink-3)]">
              Monthly build limit
            </label>
            {editable ? (
              <>
                <div className="mt-4 flex gap-6">
                  <input
                    id={limitId}
                    className="lm-input !h-32 !text-[13px] !w-[140px]"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={100000}
                    step={1}
                    placeholder="No limit"
                    value={limit}
                    onChange={(e) => setLimit(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && limitChanged) saveLimit();
                    }}
                    aria-invalid={!!error}
                    aria-describedby={`${limitId}-help`}
                  />
                  <button className="lm-btn lm-btn-dark !h-32" disabled={busy !== null || !limitChanged} onClick={saveLimit}>
                    {busy === "limit" && <Loader2 className="w-12 h-12 animate-spin" />} Save
                  </button>
                </div>
                <p id={`${limitId}-help`} className="mt-4 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
                  Leave it empty for no limit. Each message that builds or changes their app counts as one build. Counts start again on the 1st
                  of each month.
                </p>
              </>
            ) : (
              <div className="mt-2">{user.workspace_ai_limit ? `${user.workspace_ai_limit} builds` : "No limit"}</div>
            )}
          </div>
        )}

        {error && (
          <p role="alert" className="mt-8 text-[12px] text-[var(--lm-danger-ink)]">
            {error}
          </p>
        )}

        {allowed && (
          <dl className="mt-10 grid grid-cols-2 gap-x-12 gap-y-8">
            <Detail label="Builds this month">
              {user.workspace_ai_builds}
              {!superAdmin && user.workspace_ai_limit != null ? ` of ${user.workspace_ai_limit}` : ""}
            </Detail>
            <Detail label="Last build">{user.workspace_ai_last_build_at ? timeAgo(user.workspace_ai_last_build_at) : "—"}</Detail>
          </dl>
        )}

        {usedUp && (
          <p role="status" className={warn}>
            <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
            <span>They&apos;ve used all their builds this month. Raise the limit to let them keep building with the key.</span>
          </p>
        )}
        {connected === false && allowed && (
          <p role="status" className={warn}>
            <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
            <span>
              No workspace AI key is connected yet, so they can&apos;t build with it.{" "}
              {viewerIsSuperAdmin ? "Connect one in AI setup." : "A Super Admin connects it in AI setup."}
            </span>
          </p>
        )}
      </div>
    </>
  );
}

function ReasonDialog({
  open,
  title,
  text,
  confirm,
  reasonLabel = "Reason (shown to them when they try to sign in)",
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  text: string;
  confirm: string;
  reasonLabel?: string;
  onClose: () => void;
  onConfirm: (reason: string | null) => Promise<string | void>;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (open) {
      setReason("");
      setError("");
    }
  }, [open]);
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} labelledBy="reason-title">
      <h2 id="reason-title" className="text-[18px] font-semibold tracking-[-0.01em] break-words">
        {title}
      </h2>
      <p className="mt-6 text-[14px] leading-[21px] text-[var(--lm-ink-2)]">{text}</p>
      <label className="mt-14 flex flex-col gap-6">
        <span className="text-[13px] font-medium">{reasonLabel}</span>
        <textarea className="lm-input !h-80 py-8 resize-none" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Optional" />
      </label>
      {error && (
        <div className="mt-12">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      <div className="mt-18 flex justify-end gap-8">
        <button className="lm-btn lm-btn-ghost" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button
          className="lm-btn lm-btn-danger"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const err = await onConfirm(reason.trim() || null);
            setBusy(false);
            if (err) setError(err);
          }}
        >
          {busy && <Loader2 className="w-14 h-14 animate-spin" />} {confirm}
        </button>
      </div>
    </Dialog>
  );
}

function DeleteDialog({ open, email, onClose, onConfirm }: { open: boolean; email: string; onClose: () => void; onConfirm: (typed: string) => Promise<string | void> }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (open) {
      setTyped("");
      setError("");
    }
  }, [open]);
  const matches = typed.trim().toLowerCase() === email.toLowerCase();
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} labelledBy="delete-title">
      <h2 id="delete-title" className="text-[18px] font-semibold tracking-[-0.01em]">
        Delete this account permanently?
      </h2>
      <p className="mt-6 text-[14px] leading-[21px] text-[var(--lm-ink-2)]">
        This removes the account, its profile and its sign-in history. It can&apos;t be undone. The deletion is recorded in the audit log.
      </p>
      <label className="mt-14 flex flex-col gap-6">
        <span className="text-[13px] font-medium">
          Type <b>{email}</b> to confirm
        </span>
        <TextInput value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
      </label>
      {error && (
        <div className="mt-12">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      <div className="mt-18 flex justify-end gap-8">
        <button className="lm-btn lm-btn-ghost" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button
          className="lm-btn lm-btn-danger"
          disabled={!matches || busy}
          onClick={async () => {
            setBusy(true);
            const err = await onConfirm(typed.trim());
            setBusy(false);
            if (err) setError(err);
          }}
        >
          {busy && <Loader2 className="w-14 h-14 animate-spin" />} Delete account
        </button>
      </div>
    </Dialog>
  );
}

function PageTitle({ title, sub, action, guide }: { title: string; sub: string; action?: React.ReactNode; guide?: GuideId }) {
  return (
    <div className="mb-18 flex flex-wrap items-end justify-between gap-12">
      <div className="min-w-0 max-w-[680px]">
        <h1 className="text-[22px] leading-[28px] font-semibold tracking-[-0.02em]">{title}</h1>
        <p className="mt-4 text-[13px] leading-[19px] text-[var(--lm-ink-2)]">{sub}</p>
        {guide && <LearnButton guide={guide} className="mt-10" />}
      </div>
      {action}
    </div>
  );
}

function StatusPill({ status }: { status: LumenStatus }) {
  return <span className={`inline-flex items-center h-22 px-8 rounded-full text-[12px] font-medium whitespace-nowrap ${STATUS_STYLE[status]}`}>{STATUS_LABEL[status]}</span>;
}

function Avatar({ user, size = 32 }: { user: { email: string; full_name: string | null }; size?: number }) {
  const letter = (user.full_name || user.email).trim().charAt(0).toUpperCase();
  const hue = useMemo(() => [...user.email].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7), [user.email]);
  return (
    <span
      aria-hidden
      className="shrink-0 rounded-full flex items-center justify-center font-semibold text-white"
      style={{ width: size, height: size, fontSize: size * 0.4, background: `hsl(${hue} 55% 52%)` }}
    >
      {letter}
    </span>
  );
}

function Detail({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "col-span-2" : ""}>
      <dt className="text-[12px] text-[var(--lm-ink-3)]">{label}</dt>
      <dd className="mt-2 text-[var(--lm-ink)]">{children}</dd>
    </div>
  );
}

function EmptyState({ icon, title, text, compact }: { icon: React.ReactNode; title: string; text: string; compact?: boolean }) {
  return (
    <div className={`flex flex-col items-center text-center ${compact ? "py-28" : "py-48"} px-20`}>
      <div className="w-40 h-40 rounded-full bg-[var(--lm-chip)] flex items-center justify-center text-[var(--lm-ink-2)]">{icon}</div>
      <div className="mt-10 text-[14px] font-semibold">{title}</div>
      <div className="mt-2 max-w-[420px] text-[13px] leading-[19px] text-[var(--lm-ink-3)]">{text}</div>
    </div>
  );
}

function ListSkeleton({ rows }: { rows: number }) {
  return (
    <div className="p-16 flex flex-col gap-10">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-18 rounded-6 bg-[var(--lm-chip)] animate-pulse" />
      ))}
    </div>
  );
}

export default function AdminPage() {
  return (
    <Suspense fallback={<div className="lm-app min-h-screen flex items-center justify-center"><Loader2 className="w-20 h-20 animate-spin" /></div>}>
      <AdminDashboard />
    </Suspense>
  );
}
