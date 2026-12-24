// Lumen Cloud: publishes apps built in Lumen, gives each one its own address, manages custom
// domains and connector secrets, and keeps the hosting accounts the sites live in.
//
// Runs centrally on Supabase because a hosting token can't live in a browser. A site is hosted
// either in the workspace's hosting account (an admin connects it once, for everyone) or in its
// owner's own Vercel account (they connect it themselves). The tokens are kept in Vault through
// the database's hosting_account_* functions, which only this function's service role may run;
// a token is never sent back to a browser.
//
// Optional secrets (set by the platform owner, never in code), used when no workspace account
// has been saved from the admin page:
//   VERCEL_TOKEN       - access token of the workspace's hosting account
//   VERCEL_TEAM_ID     - the team that owns published sites (optional for a personal account)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { decodeBase64 } from "jsr:@std/encoding@1/base64";
import { encodeHex } from "jsr:@std/encoding@1/hex";

const API = "https://api.vercel.com";
const ENV_TOKEN = Deno.env.get("VERCEL_TOKEN") ?? "";
const ENV_TEAM = Deno.env.get("VERCEL_TEAM_ID") ?? "";
/** A host name as typed or pasted: no scheme, no path, lower case */
const bare = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "").replace(/\.$/, "");
/** The host's own domain: every site can have a name on it without anyone owning a domain */
const FREE = "vercel.app";
/** Where DNS records point when the host doesn't name a better place */
const DNS_TARGET = "cname.vercel-dns-0.com";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const LIMITS = {
  sitesPerUser: 25,
  deploysPerHour: 20,
  files: 3000,
  bytes: 20 * 1024 * 1024,
  domainsPerSite: 10,
  valueLength: 4000,
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

class Fail extends Error {
  /** `at` is the status the host itself answered with, when the problem came from there */
  constructor(public status: number, message: string, public code?: string, public at?: number) {
    super(message);
  }
}
/** Trouble with the hosting account (or with this function), as opposed to a no to what was asked */
const accountTrouble = (e: unknown) => !(e instanceof Fail) || ["host_auth", "host_billing", "host_rate"].includes(e.code ?? "");

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// ---- Connector catalog (keep in step with lib/cloud/connectors.ts) ----
type Kind = "public" | "config" | "secret";
const CONNECTORS: Record<string, { key: string; kind: Kind; required?: boolean }[]> = {
  stripe: [
    { key: "VITE_STRIPE_PUBLISHABLE_KEY", kind: "public", required: true },
    { key: "STRIPE_SECRET_KEY", kind: "secret", required: true },
    { key: "STRIPE_WEBHOOK_SECRET", kind: "secret" },
  ],
  resend: [
    { key: "RESEND_API_KEY", kind: "secret", required: true },
    { key: "RESEND_FROM_EMAIL", kind: "config", required: true },
  ],
  anthropic: [{ key: "ANTHROPIC_API_KEY", kind: "secret", required: true }],
  openai: [{ key: "OPENAI_API_KEY", kind: "secret", required: true }],
  slack: [{ key: "SLACK_WEBHOOK_URL", kind: "secret", required: true }],
  twilio: [
    { key: "TWILIO_ACCOUNT_SID", kind: "config", required: true },
    { key: "TWILIO_AUTH_TOKEN", kind: "secret", required: true },
    { key: "TWILIO_FROM_NUMBER", kind: "config", required: true },
  ],
  airtable: [
    { key: "AIRTABLE_API_KEY", kind: "secret", required: true },
    { key: "AIRTABLE_BASE_ID", kind: "config", required: true },
  ],
  webhook: [{ key: "AUTOMATION_WEBHOOK_URL", kind: "secret", required: true }],
  google_analytics: [{ key: "VITE_GA_MEASUREMENT_ID", kind: "public", required: true }],
  google_maps: [{ key: "VITE_GOOGLE_MAPS_API_KEY", kind: "public", required: true }],
  razorpay: [
    { key: "VITE_RAZORPAY_KEY_ID", kind: "public", required: true },
    { key: "RAZORPAY_KEY_SECRET", kind: "secret", required: true },
    { key: "RAZORPAY_WEBHOOK_SECRET", kind: "secret" },
  ],
  sendgrid: [
    { key: "SENDGRID_API_KEY", kind: "secret", required: true },
    { key: "SENDGRID_FROM_EMAIL", kind: "config", required: true },
  ],
  gemini: [{ key: "GEMINI_API_KEY", kind: "secret", required: true }],
  groq: [{ key: "GROQ_API_KEY", kind: "secret", required: true }],
  deepseek: [{ key: "DEEPSEEK_API_KEY", kind: "secret", required: true }],
  whatsapp: [
    { key: "WHATSAPP_ACCESS_TOKEN", kind: "secret", required: true },
    { key: "WHATSAPP_PHONE_NUMBER_ID", kind: "config", required: true },
  ],
  telegram: [
    { key: "TELEGRAM_BOT_TOKEN", kind: "secret", required: true },
    { key: "TELEGRAM_CHAT_ID", kind: "config" },
  ],
  make: [{ key: "MAKE_WEBHOOK_URL", kind: "secret", required: true }],
  zapier: [{ key: "ZAPIER_WEBHOOK_URL", kind: "secret", required: true }],
  n8n: [{ key: "N8N_WEBHOOK_URL", kind: "secret", required: true }],
  supabase: [
    { key: "VITE_SUPABASE_URL", kind: "public", required: true },
    { key: "VITE_SUPABASE_ANON_KEY", kind: "public", required: true },
    { key: "SUPABASE_SERVICE_ROLE_KEY", kind: "secret" },
  ],
  firebase: [
    { key: "VITE_FIREBASE_API_KEY", kind: "public", required: true },
    { key: "VITE_FIREBASE_AUTH_DOMAIN", kind: "public", required: true },
    { key: "VITE_FIREBASE_PROJECT_ID", kind: "public", required: true },
    { key: "VITE_FIREBASE_APP_ID", kind: "public", required: true },
    { key: "FIREBASE_SERVICE_ACCOUNT", kind: "secret" },
  ],
  cloudinary: [
    { key: "VITE_CLOUDINARY_CLOUD_NAME", kind: "public", required: true },
    { key: "CLOUDINARY_API_KEY", kind: "config", required: true },
    { key: "CLOUDINARY_API_SECRET", kind: "secret", required: true },
  ],
};
const KEY_NAME = /^[A-Z][A-Z0-9_]{1,63}$/;
const RESERVED = /^(VERCEL|NOW|AWS|LAMBDA|NODE|PATH|HOME|TZ|LANG)(_|$)/;
const ENV_TYPE: Record<Kind, string> = { public: "plain", config: "encrypted", secret: "sensitive" };

// ---- Hosting accounts ----
type Scope = "workspace" | "own";
type Acct = {
  scope: Scope;
  /** Empty when only the workspace's domain is saved and no token */
  token: string;
  team: string;
  name: string;
  hint: string;
  /** Saved from AI Studio (in Vault); false when it comes from this function's secrets */
  saved: boolean;
  /** The workspace's own domain for site addresses, once its DNS record has been seen */
  base: string;
  /** That domain as the admin asked for it, working or not */
  wanted: string;
  /** Where its DNS record has to point, as the host last said */
  target: string;
  problem: string;
  checkedAt: string | null;
};

/** A hosting account as saved: the workspace's, or one person's own. Null when nothing is saved. */
async function account(scope: Scope, userId?: string): Promise<Acct | null> {
  const { data, error } = await db.rpc("hosting_account_get", { p_owner: scope === "own" ? userId ?? null : null });
  // PGRST202: the database is older than this function; the secrets still work
  if (error && error.code !== "PGRST202") {
    console.error("hosting_account_get:", error.message);
    throw new Fail(500, "Could not read the hosting settings.");
  }
  const row = (error ? null : data ?? null) as Record<string, any> | null;
  const wanted = scope === "workspace" ? bare(row?.base_domain) : "";
  const rest = {
    wanted,
    base: wanted && row?.base_ok ? wanted : "",
    target: String(row?.base_target ?? ""),
    problem: String(row?.base_problem ?? ""),
    checkedAt: (row?.base_checked_at as string) ?? null,
  };
  if (row?.token) return { scope, token: String(row.token), team: String(row.team_id ?? ""), name: String(row.account_name ?? ""), hint: String(row.hint ?? ""), saved: true, ...rest };
  if (scope === "workspace" && ENV_TOKEN) return { scope, token: ENV_TOKEN, team: ENV_TEAM, name: "", hint: "", saved: false, ...rest };
  return row ? { scope, token: "", team: "", name: "", hint: "", saved: false, ...rest } : null;
}
const usable = (a: Acct | null) => (a?.token ? a : null);

/** Where a new site of this person goes: their own account when they connected one, else the workspace's */
async function acctForNew(userId: string): Promise<Acct> {
  const acct = usable(await account("own", userId)) ?? usable(await account("workspace"));
  if (!acct) throw new Fail(503, "Hosting isn't set up yet. Connect your own Vercel account, or ask an admin to set up hosting for the workspace.", "not_configured");
  return acct;
}

/** The account a site already lives in */
async function acctForSite(site: any): Promise<Acct> {
  if (site.hosting === "own") {
    const acct = usable(await account("own", site.owner_id));
    if (!acct) throw new Fail(409, "This site is in your own Vercel account, which isn't connected any more. Connect it again under Publish, Hosting.", "own_host_missing");
    return acct;
  }
  const acct = usable(await account("workspace"));
  if (!acct) throw new Fail(503, "The workspace's hosting isn't connected. An admin needs to connect it again.", "not_configured");
  return acct;
}

/** Whether a name's DNS record leads to the host, asked of DNS itself */
async function pointsAtHost(name: string) {
  try {
    const names = await Deno.resolveDns(name, "CNAME");
    return names.some((n) => /(^|\.)vercel-dns(-\d+)?\.com\.?$/i.test(n));
  } catch {
    return false;
  }
}

/**
 * The host's general name among the ones it recommends. The best-ranked one can belong to a single
 * project, which doesn't suit a record that covers a whole domain.
 */
const generalTarget = (list: any) =>
  (Array.isArray(list) ? [...list] : [])
    .sort((a, b) => Number(a?.rank) - Number(b?.rank))
    .map((r) => String(r?.value ?? "").replace(/\.$/, ""))
    .find((v) => v.startsWith("cname.")) ?? "";

/** Asks the host whether names on the workspace's domain reach it, and remembers the answer */
async function checkBase(acct: Acct, domain: string): Promise<Acct> {
  const probe = `check-${hex(4)}.${domain}`;
  let cfg: any;
  try {
    cfg = await host(acct, `/v6/domains/${probe}/config`);
  } catch (e) {
    if (accountTrouble(e)) throw e;
    // The host doesn't answer for every name; the DNS record itself says the same thing
    cfg = (await pointsAtHost(probe)) ? { misconfigured: false } : { failed: (e as Fail).message };
  }
  const target = generalTarget(cfg.recommendedCNAME) || acct.target;
  const ok = cfg.misconfigured === false;
  const row = { base_ok: ok, base_target: target || null, base_problem: ok ? null : cfg.failed ? String(cfg.failed).slice(0, 300) : null, base_checked_at: new Date().toISOString() };
  await db.from("hosting_accounts").update(row).is("owner_id", null);
  return { ...acct, wanted: domain, base: ok ? domain : "", target, problem: row.base_problem ?? "", checkedAt: row.base_checked_at };
}

/** A domain the admin asked for starts working by itself once its DNS record is seen, and stops when it goes */
async function freshBase(acct: Acct): Promise<Acct> {
  if (acct.scope !== "workspace" || !acct.wanted) return acct;
  const age = acct.checkedAt ? Date.now() - new Date(acct.checkedAt).getTime() : Infinity;
  if (age < (acct.base ? 24 * 3600_000 : 10 * 60_000)) return acct;
  return checkBase(acct, acct.wanted).catch(() => acct);
}

// ---- Hosting API ----
async function host(acct: Acct, path: string, init: RequestInit & { raw?: boolean } = {}) {
  const url = new URL(API + path);
  if (acct.team) url.searchParams.set("teamId", acct.team);
  const headers: Record<string, string> = { Authorization: `Bearer ${acct.token}` };
  if (!init.raw) headers["Content-Type"] = "application/json";
  const res = await fetch(url, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
  const text = await res.text();
  let body: any = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text };
  }
  if (!res.ok) {
    const msg = body?.error?.message || `Hosting request failed (${res.status})`;
    const own = acct.scope === "own";
    if (res.status === 401 || body?.error?.invalidToken) {
      throw new Fail(502, own ? "Your Vercel token no longer works. Connect your Vercel account again under Publish, Hosting." : "The workspace's hosting token no longer works. An admin needs to connect hosting again.", "host_auth");
    }
    if (res.status === 402) throw new Fail(502, own ? "Your Vercel account needs a payment method or a plan upgrade." : "The hosting account needs a payment method or a plan upgrade.", "host_billing");
    if (res.status === 429) throw new Fail(429, "The hosting provider is rate-limiting requests. Try again in a minute.", "host_rate");
    throw new Fail(res.status === 404 || res.status === 409 ? res.status : 400, msg, body?.error?.code, res.status);
  }
  return body;
}

// ---- Who is calling ----
function claims(jwt: string): Record<string, unknown> {
  try {
    const part = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(part + "=".repeat((4 - (part.length % 4)) % 4)));
  } catch {
    return {};
  }
}


// ---- A Super Admin working inside this account ("Switch to account", migration 20261224150000)
// Their sign-in isn't the account's own device: it counts only while its visit is open. What they do is written
// to the audit log under their own name before it is done, so nothing happens without its entry.
const LOOKS = new Set([
  "status", "host_admin_status", "check_address", "deployment_status", "check_domain",
]);

/** True when this sign-in is an admin's visit. Raises when that visit is over or its entry can't be written. */
async function visitLog(session: unknown, action: string, body: Record<string, unknown>, failed = false): Promise<boolean> {
  if (typeof session !== "string") return false;
  const { data, error } = await db.rpc("guest_log", {
    p_session: session,
    p_what: LOOKS.has(action) ? null : action,
    p_details: { site_id: body.siteId ?? null, app_id: body.appId ?? null, project_id: body.projectId ?? null, failed: failed || null },
  });
  if (error) {
    if (error.code === "42501") throw new Fail(401, "Your visit to this account has ended.", "visit_ended");
    throw new Fail(500, "This could not be recorded, so it was not done. Try again.");
  }
  return data === true;
}

type Who = { id: string; role: string; visit?: unknown };

async function caller(req: Request, action: string, body: Record<string, unknown>): Promise<Who> {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) throw new Fail(401, "Sign in to use Studio Cloud.");
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data.user) throw new Fail(401, "Your session has ended. Sign in again.");
  const { data: profile } = await db
    .from("profiles")
    .select("id, role, status, active_session_id")
    .eq("id", data.user.id)
    .maybeSingle();
  if (!profile) throw new Fail(403, "Account not found.");
  if (profile.status !== "approved") throw new Fail(403, "Your account isn't approved for Studio Cloud.");
  const sid = claims(jwt).session_id;
  const visit = profile.active_session_id !== sid && (await visitLog(sid, action, body));
  if (!visit && profile.active_session_id && sid && profile.active_session_id !== sid) {
    throw new Fail(401, "You signed in on another device. Sign in again to continue here.", "session_replaced");
  }
  return { id: data.user.id as string, role: String(profile.role ?? "customer"), ...(visit ? { visit: sid } : {}) };
}

/** Stops here when an admin turned this off for the account, or its limit is reached (account_refusal in the database) */
async function included(userId: string, what: string) {
  const { data, error } = await db.rpc("account_refusal", { p_user: userId, p_what: what });
  // PGRST202: the database is older than this function, so accounts have no rules of their own yet
  if (error && error.code !== "PGRST202") throw new Fail(500, "Could not check your account. Try again in a moment.");
  if (!error && data) throw new Fail(403, data, "not_included");
}

async function can(who: Who, permission: string) {
  const { data } = await db.from("role_permissions").select("permission").eq("role", who.role).eq("permission", permission).maybeSingle();
  return !!data;
}

async function ownSite(userId: string, siteId: unknown) {
  if (typeof siteId !== "string") throw new Fail(400, "Missing site.");
  const { data } = await db.from("sites").select("*").eq("id", siteId).eq("owner_id", userId).maybeSingle();
  if (!data) throw new Fail(404, "Site not found.");
  return data;
}

// ---- Sites ----
function slugify(name: string) {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "") || "site"
  );
}

// ---- Addresses ----
// Every site has one address of its own from the moment it is made: <name>.<the workspace's domain>
// when the workspace has one that works, else <name>.vercel.app. The name is the owner's choice.
const LABEL = /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/;
const KEPT_NAMES = new Set(
  "www api app apps admin mail email smtp imap pop ftp ns ns1 ns2 mx cdn static assets files img images media status support help docs blog shop store dashboard studio login auth account accounts billing pay dev test staging preview demo vercel localhost".split(" "),
);
const hex = (n: number) => encodeHex(crypto.getRandomValues(new Uint8Array(n)));
const suffixOf = (acct: Acct) => acct.base || FREE;
const TAKEN = "That address is taken. Try another name.";

/** The name part of an address, as typed (a whole address pasted in is fine: its first part is used) */
function cleanLabel(v: unknown) {
  const s = String(v ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "").replace(/\..*$/, "");
  if (!LABEL.test(s) || s.includes("--")) {
    throw new Fail(400, "Use 3 to 48 letters, numbers or hyphens for the address. It has to start and end with a letter or number.", "address_invalid");
  }
  if (KEPT_NAMES.has(s)) throw new Fail(400, "That name is kept back. Try another one.", "address_invalid");
  return s;
}

async function addressFree(address: string, exceptSite?: unknown) {
  const { data } = await db.from("sites").select("id").eq("address", address).maybeSingle();
  if (data && data.id !== exceptSite) return false;
  const { data: custom } = await db.from("site_domains").select("id").eq("domain", address).maybeSingle();
  return !custom;
}

/**
 * Whether a free name is already somebody's site at the host: its free names are one list for all of
 * its customers. Only a plain "nothing here" counts as open; when unsure, making the site will tell.
 */
async function nameInUse(name: string) {
  try {
    const res = await fetch(`https://${name}/`, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(4000) });
    const why = res.headers.get("x-vercel-error") ?? "";
    return res.status < 400 || res.status === 401 || res.status === 403 || (!!why && why !== "DEPLOYMENT_NOT_FOUND");
  } catch {
    return false;
  }
}

type Got = {
  ok: boolean;
  verified: boolean;
  /** Not ok because somebody else has the name, so another name may do */
  taken: boolean;
  why: string;
};

/** Puts a host name on a site's project. Answers why not, instead of failing, when the name can't be had. */
async function attach(acct: Acct, pid: string, name: string): Promise<Got> {
  try {
    const added = await host(acct, `/v10/projects/${pid}/domains`, { method: "POST", body: JSON.stringify({ name }) });
    return { ok: true, verified: !!added.verified, taken: false, why: "" };
  } catch (e) {
    if (accountTrouble(e)) throw e;
    const { at, message: why } = e as Fail;
    // "Already on this project" is fine: the host gives a new project <its name>.vercel.app by itself
    let absent = false;
    const has = await host(acct, `/v9/projects/${pid}/domains/${name}`).catch((x) => {
      absent = x instanceof Fail && x.at === 404;
      return null;
    });
    if (has?.name === name) return { ok: true, verified: !!has.verified, taken: false, why: "" };
    // 409: the name is on another project. 403: it is another account's, unless this project can't be looked at either.
    return { ok: false, verified: false, taken: at === 409 || (at === 403 && absent), why };
  }
}

const detach = (acct: Acct, pid: string, name: string) => host(acct, `/v9/projects/${pid}/domains/${name}`, { method: "DELETE" }).catch(() => {});

/** A free name counts once the host has confirmed it: one it wants proof for is another account's, and would never open */
async function attachFree(acct: Acct, pid: string, name: string): Promise<Got> {
  const got = await attach(acct, pid, name);
  if (!got.ok || got.verified) return got;
  await detach(acct, pid, name);
  return { ok: false, verified: false, taken: true, why: TAKEN };
}

/** A name on the workspace's own domain only counts once the host agrees the workspace owns that domain */
async function attachOnBase(acct: Acct, pid: string, name: string): Promise<Got> {
  const got = await attach(acct, pid, name);
  if (!got.ok || got.verified) return got;
  const checked = await host(acct, `/v9/projects/${pid}/domains/${name}/verify`, { method: "POST" }).catch(() => null);
  if (checked?.verified) return { ...got, verified: true };
  await detach(acct, pid, name);
  return { ok: false, verified: false, taken: false, why: "The hosting account hasn't confirmed that it owns this domain yet." };
}

/** Why a site can't have a name, for its owner. The host also takes no new names for a site whose newest publish failed. */
function refusal(got: Got, site?: any) {
  if (got.taken) return new Fail(409, TAKEN, "address_taken");
  if (site?.last_error) return new Fail(409, "The last publish of this site failed. Publish it again first, then change the address.", "publish_failed");
  return new Fail(502, `The host didn't accept this address. It said: ${got.why}`, "address_refused");
}

/** Remembers, for the admin page, why addresses on the workspace's domain aren't working (or that they are) */
async function noteBase(problem: string | null) {
  await db.from("hosting_accounts").update({ base_problem: problem ? problem.slice(0, 300) : null }).is("owner_id", null);
}

/** Another name like the one asked for, for when that one is taken */
const another = (label: string) => `${label.slice(0, 40).replace(/-+$/, "")}-${hex(3)}`;

/** The address a new site gets: on the workspace's domain when it has one, else on the host's free one */
async function giveAddress(acct: Acct, pid: string, label: string, chosen: boolean): Promise<{ address: string; note?: string }> {
  let note: string | undefined;
  if (acct.base) {
    let name = label;
    let got = await attachOnBase(acct, pid, `${name}.${acct.base}`);
    if (got.taken && !chosen) {
      name = another(label);
      got = await attachOnBase(acct, pid, `${name}.${acct.base}`);
    }
    if (got.ok) {
      if (acct.problem) await noteBase(null);
      return { address: `${name}.${acct.base}` };
    }
    // The domain works, but another project in the hosting account uses this name on it
    if (got.taken) throw refusal(got);
    await noteBase(got.why);
    note = `Addresses on ${acct.base} aren't working yet, so this site has a ${FREE} address for now.`;
  }
  const first = `${label}.${FREE}`;
  let got: Got = (await addressFree(first)) ? await attachFree(acct, pid, first) : { ok: false, verified: false, taken: true, why: TAKEN };
  if (got.ok) return { address: first, note };
  if (chosen && !acct.base) throw refusal(got);
  for (let i = 0; i < 2; i++) {
    const other = `${another(label)}.${FREE}`;
    got = await attachFree(acct, pid, other);
    if (got.ok) return { address: other, note };
  }
  throw new Fail(502, `The host didn't give this site an address. It said: ${got.why}`, "address_refused");
}

async function createSite(userId: string, rawName: unknown, rawAddress?: unknown) {
  const name = String(rawName ?? "").trim().slice(0, 80) || "My AI Studio app";
  await included(userId, "new_site");
  const { count } = await db.from("sites").select("id", { count: "exact", head: true }).eq("owner_id", userId);
  if ((count ?? 0) >= LIMITS.sitesPerUser) throw new Fail(400, `You can have up to ${LIMITS.sitesPerUser} sites. Delete one to add another.`);
  const acct = await freshBase(await acctForNew(userId));

  // The name in the address: the one they chose, or one made from the site's name
  const chosen = typeof rawAddress === "string" && rawAddress.trim() !== "";
  let label: string;
  if (chosen) {
    label = cleanLabel(rawAddress);
    if (!(await addressFree(`${label}.${suffixOf(acct)}`))) throw new Fail(409, TAKEN, "address_taken");
  } else {
    label = slugify(name);
    if (!LABEL.test(label) || KEPT_NAMES.has(label) || !(await addressFree(`${label}.${suffixOf(acct)}`))) label = another(label);
  }

  // The project's name at the host only has to be free in that hosting account
  const make = (as: string) => host(acct, "/v11/projects", { method: "POST", body: JSON.stringify({ name: as, framework: "vite", ssoProtection: null }) });
  const { data: sameSlug } = await db.from("sites").select("id").eq("slug", label).maybeSingle();
  let slug = sameSlug ? another(label) : label;
  let project: any;
  try {
    project = await make(slug);
  } catch (e) {
    if (!(e instanceof Fail) || e.status !== 409) throw e;
    slug = another(label);
    project = await make(slug);
  }
  const dropProject = () => host(acct, `/v9/projects/${project.id}`, { method: "DELETE" }).catch(() => {});

  let given: { address: string; note?: string };
  try {
    given = await giveAddress(acct, project.id, label, chosen);
  } catch (e) {
    await dropProject();
    throw e;
  }
  const { data, error } = await db
    .from("sites")
    .insert({ owner_id: userId, name, slug, address: given.address, hosting: acct.scope, hosting_project_id: project.id })
    .select("*")
    .single();
  if (error) {
    await dropProject();
    if (error.code === "23505") throw new Fail(409, TAKEN, "address_taken");
    throw new Fail(500, "Could not save the site.");
  }
  return given.note ? { ...data, note: given.note } : data;
}

/** Whether a name can be this person's next address (asked while they type) */
async function checkAddress(userId: string, body: any) {
  const site = body.siteId ? await ownSite(userId, body.siteId) : null;
  const acct = await freshBase(site ? await acctForSite(site) : await acctForNew(userId));
  const suffix = suffixOf(acct);
  const label = cleanLabel(body.address);
  const open = async (l: string) => {
    const address = `${l}.${suffix}`;
    if (!(await addressFree(address, site?.id))) return false;
    // Names the site already holds at the host are its own to use
    return suffix !== FREE || address === site?.address || l === site?.slug || !(await nameInUse(address));
  };
  if (await open(label)) return { address: `${label}.${suffix}`, suffix, free: true };
  let suggestion: string | undefined;
  for (let i = 0; body.suggest && i < 3 && !suggestion; i++) {
    const l = `${label.slice(0, 40).replace(/-+$/, "")}-${hex(2)}`;
    if (await open(l)) suggestion = l;
  }
  return { address: `${label}.${suffix}`, suffix, free: false, suggestion };
}

/** Gives a site another name. The old address stops working. */
async function setAddress(userId: string, body: any) {
  await included(userId, "publish");
  const site = await ownSite(userId, body.siteId);
  if (site.status === "building") throw new Fail(409, "Wait until publishing has finished, then change the address.");
  const acct = await freshBase(await acctForSite(site));
  const pid = site.hosting_project_id;
  const label = cleanLabel(body.address);
  let address = `${label}.${suffixOf(acct)}`;
  let note: string | undefined;
  if (address === site.address) return { address, url: site.production_url, unchanged: true };
  if (!(await addressFree(address, site.id))) throw new Fail(409, TAKEN, "address_taken");

  if (acct.base) {
    const got = await attachOnBase(acct, pid, address);
    if (got.ok) {
      if (acct.problem) await noteBase(null);
    } else {
      // Neither of these says anything about the domain: the name is used elsewhere, or the site's last publish failed
      if (got.taken || site.last_error) throw refusal(got, site);
      // Same fallback as for a new site: a free address now, the workspace's domain once it works
      await noteBase(got.why);
      note = `Addresses on ${acct.base} aren't working yet, so this site has a ${FREE} address for now.`;
      address = `${label}.${FREE}`;
      if (address === site.address) return { address, url: site.production_url, unchanged: true, note };
      if (!(await addressFree(address, site.id))) throw new Fail(409, TAKEN, "address_taken");
      const free = await attachFree(acct, pid, address);
      if (!free.ok) throw refusal(free, site);
    }
  } else {
    const got = await attachFree(acct, pid, address);
    if (!got.ok) throw refusal(got, site);
  }
  const live = !!site.production_url;
  const url = live ? `https://${address}` : null;
  const { error } = await db.from("sites").update({ address, production_url: url, updated_at: new Date().toISOString() }).eq("id", site.id);
  if (error) {
    await detach(acct, pid, address);
    if (error.code === "23505") throw new Fail(409, TAKEN, "address_taken");
    throw new Fail(500, "Could not save the address.");
  }
  if (site.address) await detach(acct, pid, site.address);
  // The pages carry their own address (for search engines and link previews) until they are published again
  return { address, url, needsRepublish: live, note };
}

// ---- Publish ----
type InFile = { file: string; data: string };

function cleanPath(p: unknown) {
  const s = String(p ?? "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (!s || s.startsWith("/") || s.split("/").some((seg) => seg === ".." || seg === "") || s.length > 300) {
    throw new Fail(400, `Invalid file path: ${String(p).slice(0, 80)}`);
  }
  return s;
}

async function uploadAll(acct: Acct, files: { file: string; bytes: Uint8Array; sha: string }[]) {
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const f = files[next++];
      await host(acct, "/v2/files", {
        method: "POST",
        raw: true,
        headers: { "Content-Type": "application/octet-stream", "x-vercel-digest": f.sha },
        body: f.bytes,
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, files.length) }, worker));
}

async function publish(userId: string, body: any) {
  await included(userId, body.siteId ? "publish" : "new_site");
  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count: recent } = await db
    .from("site_deployments")
    .select("id", { count: "exact", head: true })
    .eq("created_by", userId)
    .gte("created_at", since);
  if ((recent ?? 0) >= LIMITS.deploysPerHour) throw new Fail(429, `You can publish up to ${LIMITS.deploysPerHour} times an hour. Try again later.`);

  const input: InFile[] = Array.isArray(body.files) ? body.files : [];
  if (!input.length) throw new Fail(400, "There are no files to publish.");
  if (input.length > LIMITS.files) throw new Fail(400, `Too many files (${input.length}). The limit is ${LIMITS.files}.`);
  if (!input.some((f) => f?.file === "package.json") || !input.some((f) => f?.file === "index.html")) {
    throw new Fail(400, "This doesn't look like a complete app (package.json or index.html is missing).");
  }

  let total = 0;
  const files: { file: string; bytes: Uint8Array; sha: string }[] = [];
  const seen = new Set<string>();
  for (const f of input) {
    const file = cleanPath(f?.file);
    if (seen.has(file)) continue;
    seen.add(file);
    const bytes = decodeBase64(String(f?.data ?? ""));
    total += bytes.length;
    if (total > LIMITS.bytes) throw new Fail(400, "The app is larger than 20 MB. Remove large images or videos and try again.");
    const sha = encodeHex(new Uint8Array(await crypto.subtle.digest("SHA-1", bytes)));
    files.push({ file, bytes, sha });
  }

  const site = body.siteId ? await ownSite(userId, body.siteId) : await createSite(userId, body.name, body.address);
  const acct = await acctForSite(site);
  const pid = site.hosting_project_id;
  if (body.name && typeof body.name === "string" && body.name.trim() && body.name.trim() !== site.name) {
    await db.from("sites").update({ name: body.name.trim().slice(0, 80) }).eq("id", site.id);
  }

  await uploadAll(acct, files);
  // A site that was taken offline is served again from this publish on
  const wasOffline = site.status === "offline";
  if (wasOffline) await host(acct, `/v1/projects/${pid}/unpause`, { method: "POST" });
  let dep: any;
  try {
    // forceNew: without it the host may hand back an earlier build of the same files, made with the old keys and address
    dep = await host(acct, "/v13/deployments?forceNew=1&skipAutoDetectionConfirmation=1", {
      method: "POST",
      body: JSON.stringify({
        name: site.slug,
        project: pid,
        target: "production",
        files: files.map((f) => ({ file: f.file, sha: f.sha, size: f.bytes.length })),
        projectSettings: { framework: "vite" },
      }),
    });
  } catch (e) {
    if (wasOffline) await host(acct, `/v1/projects/${pid}/pause`, { method: "POST" }).catch(() => {});
    if (e instanceof Fail && e.at === 404) throw new Fail(409, "This site's project isn't in Vercel any more. Delete the site on the Sites page, then publish again to make a new one.", "project_gone");
    throw e;
  }

  await db.from("site_deployments").insert({
    site_id: site.id,
    hosting_deployment_id: dep.id,
    state: "building",
    file_count: files.length,
    created_by: userId,
  });
  await db
    .from("sites")
    .update({ status: "building", last_deployment_id: dep.id, last_error: null, updated_at: new Date().toISOString() })
    .eq("id", site.id);

  return { siteId: site.id, deploymentId: dep.id, slug: site.slug, address: site.address ?? null };
}

async function buildLog(acct: Acct, depId: string) {
  try {
    const events = await host(acct, `/v3/deployments/${depId}/events?builds=1&limit=-1`);
    const list: any[] = Array.isArray(events) ? events : events?.events ?? [];
    const lines = list
      // Build tools colour their output for a terminal: those codes are noise on a page
      // deno-lint-ignore no-control-regex
      .map((e) => String(e?.payload?.text ?? e?.text ?? "").replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, ""))
      .filter((t) => t.trim())
      .slice(-25);
    return lines.join("\n").slice(-4000);
  } catch {
    return "";
  }
}

async function deploymentStatus(userId: string, body: any) {
  const site = await ownSite(userId, body.siteId);
  if (site.status === "offline") return { state: "offline", url: null };
  // The link was settled when the publish finished, or when the address was changed since
  if (site.status === "live" && site.production_url) return { state: "live", url: site.production_url };
  const depId = site.last_deployment_id;
  if (!depId) return { state: site.status, url: site.production_url };
  const acct = await acctForSite(site);
  const pid = site.hosting_project_id;
  const d = await host(acct, `/v13/deployments/${depId}`);
  const rs = String(d.readyState ?? d.status ?? "");
  const now = new Date().toISOString();

  if (rs === "READY" && d.aliasAssigned) {
    // The site's own address when the host serves it there, else the shortest free name it has
    const names: string[] = Array.isArray(d.alias) ? d.alias.map(String) : [];
    const onFree = (a: string) => a.endsWith(`.${FREE}`);
    const mine = `${site.slug}.${FREE}`;
    const free = names.filter(onFree).sort((a, b) => (a === mine ? -1 : b === mine ? 1 : a.length - b.length))[0];
    let at = site.address ?? free;
    if (free && onFree(at) && !names.includes(at)) {
      // The host's list is from when the build began. The project itself knows whether it still has the site's address.
      const has = await host(acct, `/v9/projects/${pid}/domains/${at}`).catch(() => null);
      if (has?.name !== at) at = free;
    }
    const url = at ? `https://${at}` : `https://${d.url}`;
    await db.from("sites").update({ status: "live", production_url: url, last_deployed_at: now, last_error: null, updated_at: now }).eq("id", site.id);
    await db.from("site_deployments").update({ state: "ready", url, finished_at: now }).eq("hosting_deployment_id", depId);
    // A site made before addresses existed takes the free name it already has (a clash leaves it empty)
    if (!site.address && free) await db.from("sites").update({ address: free }).eq("id", site.id);
    return { state: "live", url, readyState: rs };
  }
  // Two ends that no build log explains: the host refused the publish, or built it and couldn't put it on its address
  const stuck =
    rs === "BLOCKED"
      ? ["The host blocked this publish.", d.readyStateReason || d.errorMessage].filter(Boolean).join(" ")
      : rs === "READY" && d.aliasError
        ? `The app was built, but the host couldn't put it on its address. ${d.aliasError.message || d.aliasError.code || ""}`.trim()
        : "";
  if (rs === "ERROR" || rs === "CANCELED" || stuck) {
    let error = site.last_error as string | null;
    if (site.status !== "error") {
      error = stuck || (await buildLog(acct, depId)) || d.errorMessage || "The build failed.";
      // The site was offline before this publish, which let its older version be served again: take it back offline.
      // When that fails the site stays "building", so the next look tries again.
      const wasOffline = !site.production_url && !!site.last_deployed_at;
      if (wasOffline) await host(acct, `/v1/projects/${pid}/pause`, { method: "POST" });
      await db.from("sites").update({ status: wasOffline ? "offline" : "error", last_error: error, updated_at: now }).eq("id", site.id);
      await db
        .from("site_deployments")
        .update({ state: rs === "CANCELED" ? "canceled" : "error", error, finished_at: now })
        .eq("hosting_deployment_id", depId);
    }
    return { state: "error", error, url: site.production_url, readyState: rs };
  }
  return { state: "building", readyState: rs || "QUEUED", url: site.production_url };
}

/** Takes a published site offline. Its address, domains and keys stay; publishing again brings it back. */
async function unpublish(userId: string, body: any) {
  const site = await ownSite(userId, body.siteId);
  if (site.status === "offline") return { state: "offline" };
  if (site.status === "building") throw new Fail(409, "Wait until publishing has finished, then take the site offline.");
  if (!site.production_url) throw new Fail(400, "This site isn't published.");
  const acct = await acctForSite(site);
  await host(acct, `/v1/projects/${site.hosting_project_id}/pause`, { method: "POST" });
  const { error } = await db.from("sites").update({ status: "offline", production_url: null, updated_at: new Date().toISOString() }).eq("id", site.id);
  if (error) {
    await host(acct, `/v1/projects/${site.hosting_project_id}/unpause`, { method: "POST" }).catch(() => {});
    throw new Fail(500, "Could not take the site offline.");
  }
  return { state: "offline" };
}

// ---- Domains ----
const DOMAIN = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function cleanDomain(v: unknown) {
  const d = bare(v);
  if (!DOMAIN.test(d)) throw new Fail(400, "Enter a domain like example.com or app.example.com.");
  if (/\.(vercel\.app|vercel\.dev|now\.sh)$/.test(d)) throw new Fail(400, "That address belongs to the hosting provider. Use a domain you own.");
  return d;
}

async function refreshDomain(acct: Acct, site: any, domain: string) {
  const pid = site.hosting_project_id;
  let info: any = await host(acct, `/v9/projects/${pid}/domains/${domain}`);
  if (!info.verified) {
    try {
      info = await host(acct, `/v9/projects/${pid}/domains/${domain}/verify`, { method: "POST" });
    } catch {
      /* still waiting for the TXT record */
    }
  }
  const cfg: any = await host(acct, `/v6/domains/${domain}/config?projectIdOrName=${encodeURIComponent(pid)}`).catch(() => ({}));
  const apex: string = info.apexName || domain;
  const isApex = apex === domain;
  const records: { type: string; name: string; value: string; purpose: string }[] = [];
  if (isApex) {
    const ip = (cfg.recommendedIPv4 ?? []).find((r: any) => r.rank === 1)?.value?.[0] ?? "76.76.21.21";
    records.push({ type: "A", name: "@", value: ip, purpose: "Points your domain to the site" });
    const cname = (cfg.recommendedCNAME ?? []).find((r: any) => r.rank === 1)?.value ?? DNS_TARGET;
    records.push({ type: "CNAME", name: "www", value: String(cname).replace(/\.$/, ""), purpose: "Sends www to your domain" });
  } else {
    const cname = (cfg.recommendedCNAME ?? []).find((r: any) => r.rank === 1)?.value ?? DNS_TARGET;
    records.push({
      type: "CNAME",
      name: domain.slice(0, -(apex.length + 1)),
      value: String(cname).replace(/\.$/, ""),
      purpose: "Points this subdomain to the site",
    });
  }
  for (const v of info.verified ? [] : info.verification ?? []) {
    records.push({
      type: String(v.type || "TXT"),
      name: String(v.domain || "").endsWith(apex) ? String(v.domain).slice(0, -(apex.length + 1)) || "@" : String(v.domain),
      value: String(v.value),
      purpose: "Proves you own the domain",
    });
  }
  const row = {
    verified: !!info.verified,
    configured: cfg.misconfigured === false,
    records,
    checked_at: new Date().toISOString(),
  };
  await db.from("site_domains").update(row).eq("site_id", site.id).eq("domain", domain);
  return { domain, apex, ...row };
}

async function addDomain(userId: string, body: any) {
  await included(userId, "new_domain");
  const site = await ownSite(userId, body.siteId);
  if (site.status !== "live" && !site.production_url) throw new Fail(400, "Publish the site first, then connect a domain.");
  const domain = cleanDomain(body.domain);
  // Names on the workspace's own domain are site addresses: nobody may claim one as "their" domain
  const base = (await account("workspace"))?.wanted;
  if (base && (domain === base || domain.endsWith(`.${base}`))) {
    throw new Fail(400, `${base} is this workspace's own domain. To use another name on it, change your site's address.`, "base_domain");
  }
  const { count } = await db.from("site_domains").select("id", { count: "exact", head: true }).eq("site_id", site.id);
  if ((count ?? 0) >= LIMITS.domainsPerSite) throw new Fail(400, `A site can have up to ${LIMITS.domainsPerSite} domains.`);
  const { data: taken } = await db.from("site_domains").select("site_id").eq("domain", domain).maybeSingle();
  if (taken) throw new Fail(409, taken.site_id === site.id ? "This domain is already connected." : "This domain is connected to another site.");
  const { data: address } = await db.from("sites").select("id").eq("address", domain).maybeSingle();
  if (address) throw new Fail(409, address.id === site.id ? "This is already your site's address." : "This domain is connected to another site.");

  const acct = await acctForSite(site);
  const added = await host(acct, `/v10/projects/${site.hosting_project_id}/domains`, {
    method: "POST",
    body: JSON.stringify({ name: domain }),
  }).catch((e) => {
    // The host takes no new names for a site whose newest publish failed
    if (site.last_error && e instanceof Fail && e.at === 400) throw new Fail(409, "The last publish of this site failed. Publish it again first, then connect the domain.", "publish_failed");
    throw e;
  });
  const { error } = await db.from("site_domains").insert({ site_id: site.id, domain, verified: !!added.verified });
  if (error) throw new Fail(500, "Could not save the domain.");
  if ((added.apexName || domain) === domain) {
    // Also serve www.<domain>, redirecting to the main domain
    await host(acct, `/v10/projects/${site.hosting_project_id}/domains`, {
      method: "POST",
      body: JSON.stringify({ name: `www.${domain}`, redirect: domain, redirectStatusCode: 308 }),
    }).catch(() => {});
  }
  return refreshDomain(acct, site, domain);
}

async function checkDomain(userId: string, body: any) {
  const site = await ownSite(userId, body.siteId);
  const domain = cleanDomain(body.domain);
  const { data } = await db.from("site_domains").select("id").eq("site_id", site.id).eq("domain", domain).maybeSingle();
  if (!data) throw new Fail(404, "Domain not found.");
  return refreshDomain(await acctForSite(site), site, domain);
}

async function removeDomain(userId: string, body: any) {
  const site = await ownSite(userId, body.siteId);
  const domain = cleanDomain(body.domain);
  const { data } = await db.from("site_domains").select("id").eq("site_id", site.id).eq("domain", domain).maybeSingle();
  if (!data) throw new Fail(404, "Domain not found.");
  const acct = await acctForSite(site);
  for (const d of [domain, `www.${domain}`]) {
    await host(acct, `/v9/projects/${site.hosting_project_id}/domains/${d}`, { method: "DELETE" }).catch((e) => {
      if (d === domain && !(e instanceof Fail && e.status === 404)) throw e;
    });
  }
  await db.from("site_domains").delete().eq("site_id", site.id).eq("domain", domain);
  return { removed: domain };
}

// ---- Connectors ----
async function setConnector(userId: string, body: any) {
  const site = await ownSite(userId, body.siteId);
  const id = String(body.connector ?? "");
  const values: Record<string, unknown> = body.values && typeof body.values === "object" ? body.values : {};
  const { data: existing } = await db.from("site_connectors").select("*").eq("site_id", site.id).eq("connector", id).maybeSingle();
  // PGRST202: the database is older than this function, so there are no plans yet
  const { data: open, error: planError } = await db.rpc("plan_connector_ok", { p_owner: userId, p_slug: id });
  if (planError && planError.code !== "PGRST202") throw new Fail(500, "Could not check your plan. Try again in a moment.");
  if (!planError && open !== true) {
    await included(userId, id === "github" ? "github" : "connectors");
    await included(userId, "all_connectors");
    throw new Fail(402, "Upgrade to Pro to use this connector.", "plan_upgrade");
  }

  let fields: { key: string; kind: Kind; required?: boolean }[];
  if (id === "custom") {
    fields = Object.keys(values).map((key) => {
      if (!KEY_NAME.test(key) || RESERVED.test(key)) throw new Fail(400, `"${key}" isn't a valid name. Use capital letters, numbers and _ (for example MY_API_KEY).`);
      return { key, kind: key.startsWith("VITE_") ? "public" : "secret" };
    });
    if (!fields.length) throw new Fail(400, "Add at least one key.");
  } else {
    if (!CONNECTORS[id]) throw new Fail(400, "Unknown connector.");
    fields = CONNECTORS[id];
    for (const k of Object.keys(values)) if (!fields.some((f) => f.key === k)) throw new Fail(400, `Unexpected field ${k}.`);
  }

  const publicValues: Record<string, string> = { ...(existing?.public_values ?? {}) };
  const hints: Record<string, string> = { ...(existing?.secret_hints ?? {}) };
  const envs: { key: string; value: string; type: string; target: string[] }[] = [];
  for (const f of fields) {
    const raw = values[f.key];
    const v = typeof raw === "string" ? raw.trim() : "";
    if (v.length > LIMITS.valueLength) throw new Fail(400, `${f.key} is too long.`);
    if (!v) {
      const has = f.kind === "secret" ? !!hints[f.key] : !!publicValues[f.key];
      if (f.required && !has) throw new Fail(400, `${f.key} is required.`);
      continue;
    }
    if (f.kind === "secret") hints[f.key] = `••••${v.slice(-4)}`;
    else publicValues[f.key] = v;
    envs.push({ key: f.key, value: v, type: ENV_TYPE[f.kind], target: ["production", "preview"] });
  }

  if (envs.length) {
    const res = await host(await acctForSite(site), `/v10/projects/${site.hosting_project_id}/env?upsert=true`, {
      method: "POST",
      body: JSON.stringify(envs),
    });
    const failed = (res?.failed ?? []) as any[];
    if (failed.length) throw new Fail(400, failed[0]?.error?.message || "The host rejected a value.");
  }

  const row = { site_id: site.id, connector: id, public_values: publicValues, secret_hints: hints, updated_at: new Date().toISOString() };
  const { error } = await db.from("site_connectors").upsert(row, { onConflict: "site_id,connector" });
  if (error) throw new Fail(500, "Could not save the connector.");
  return { connector: id, public_values: publicValues, secret_hints: hints, needsRepublish: site.status === "live" };
}

async function removeConnector(userId: string, body: any) {
  const site = await ownSite(userId, body.siteId);
  const id = String(body.connector ?? "");
  const { data: row } = await db.from("site_connectors").select("*").eq("site_id", site.id).eq("connector", id).maybeSingle();
  if (!row) throw new Fail(404, "Connector not found.");
  const keys = new Set([...Object.keys(row.public_values ?? {}), ...Object.keys(row.secret_hints ?? {})]);
  const acct = await acctForSite(site);
  const list = await host(acct, `/v10/projects/${site.hosting_project_id}/env`);
  for (const e of list?.envs ?? []) {
    if (keys.has(e.key)) await host(acct, `/v9/projects/${site.hosting_project_id}/env/${e.id}`, { method: "DELETE" }).catch(() => {});
  }
  await db.from("site_connectors").delete().eq("id", row.id);
  return { removed: id };
}

/** Removes one key the owner added themselves; their other keys stay */
async function removeSecret(userId: string, body: any) {
  const site = await ownSite(userId, body.siteId);
  const key = String(body.key ?? "");
  const { data: row } = await db.from("site_connectors").select("*").eq("site_id", site.id).eq("connector", "custom").maybeSingle();
  const { [key]: open, ...publicValues } = (row?.public_values ?? {}) as Record<string, string>;
  const { [key]: hint, ...hints } = (row?.secret_hints ?? {}) as Record<string, string>;
  if (!KEY_NAME.test(key) || (open === undefined && hint === undefined)) throw new Fail(404, "This secret no longer exists.");
  const acct = await acctForSite(site);
  const list = await host(acct, `/v10/projects/${site.hosting_project_id}/env`);
  for (const e of list?.envs ?? []) {
    if (e.key !== key) continue;
    await host(acct, `/v9/projects/${site.hosting_project_id}/env/${e.id}`, { method: "DELETE" }).catch((err) => {
      if (!(err instanceof Fail && err.status === 404)) throw err;
    });
  }
  const left = Object.keys(publicValues).length + Object.keys(hints).length;
  const { error } = left
    ? await db.from("site_connectors").update({ public_values: publicValues, secret_hints: hints, updated_at: new Date().toISOString() }).eq("id", row.id)
    : await db.from("site_connectors").delete().eq("id", row.id);
  if (error) throw new Fail(500, "Could not save the change.");
  return { removed: key, needsRepublish: site.status === "live" };
}

async function deleteSite(userId: string, body: any) {
  const site = await ownSite(userId, body.siteId);
  let left = false;
  if (site.hosting_project_id) {
    // A site in the owner's own Vercel account that is no longer connected stays there for them to remove
    const acct = await acctForSite(site).catch((e) => {
      if (e instanceof Fail && e.code === "own_host_missing") return null;
      throw e;
    });
    left = !acct;
    if (acct) {
      await host(acct, `/v9/projects/${site.hosting_project_id}`, { method: "DELETE" }).catch((e) => {
        if (!(e instanceof Fail && e.status === 404)) throw e;
      });
    }
  }
  await db.from("sites").delete().eq("id", site.id);
  return { deleted: site.id, left };
}

// ---- Connecting hosting ----
const TOKEN_SHAPE = /^[A-Za-z0-9_.-]{20,300}$/;
const trial = (scope: Scope, token: string, team = ""): Acct => ({ scope, token, team, name: "", hint: "", saved: false, base: "", wanted: "", target: "", problem: "", checkedAt: null });
/** Whether an account can list its projects: the token works, in that team */
const reach = (acct: Acct) =>
  host(acct, "/v10/projects?limit=1").then(
    () => true,
    (e) => {
      if (!(e instanceof Fail) || e.code === "host_rate") throw e;
      return false;
    },
  );

type Team = { id: string; name: string };

/** The teams a token can really work in (it can be limited to one), and whether it named any at all */
async function teamsFor(scope: Scope, token: string): Promise<{ open: Team[]; named: boolean }> {
  const ask = (path: string, team = "") =>
    host(trial(scope, token, team), path).catch((e) => {
      if (!(e instanceof Fail) || e.code === "host_rate") throw e;
      return null;
    });
  const team = (t: any, id = t?.id): Team => ({ id: String(id), name: String(t?.name || t?.slug || "") });
  const reached = async (teams: Team[]) =>
    (await Promise.all(teams.map(async (t) => ((await reach(trial(scope, token, t.id))) ? t : null)))).filter((t): t is Team => !!t);

  const list = await ask("/v2/teams?limit=50");
  const listed: Team[] = (Array.isArray(list?.teams) ? list.teams : []).map((t: any) => team(t));
  const open = await reached(listed);
  if (open.length) return { open, named: true };

  // A token made for one team may not be allowed to list teams. It can always say which team it is for.
  const self = await ask("/v5/user/tokens/current");
  if (!list && !self) throw new Fail(400, "Vercel didn't accept that token. Check that you copied all of it and that it hasn't expired.", "token_invalid");
  const ids: string[] = (Array.isArray(self?.token?.scopes) ? self.token.scopes : []).filter((s: any) => s?.type === "team" && s.teamId).map((s: any) => String(s.teamId));
  const own = await Promise.all([...new Set(ids)].map(async (id) => team(await ask(`/v2/teams/${encodeURIComponent(id)}`, id), id)));
  return { open: await reached(own), named: listed.length + own.length > 0 };
}

async function mayManage(who: Who) {
  if (!(await can(who, "settings.manage"))) throw new Fail(403, "Only an admin who manages settings can change the workspace's hosting.", "forbidden");
}

async function audit(who: Who, action: string, details: Record<string, unknown>) {
  const { data } = await db.from("profiles").select("email").eq("id", who.id).maybeSingle();
  const { error } = await db.from("audit_logs").insert({ action, actor_id: who.id, actor_email: data?.email ?? null, details });
  if (error) console.error("audit:", error.message);
}

/** What every signed-in person may know: whether they can publish, and where their sites would go */
async function status(who: Who) {
  const [own, ws, manage] = await Promise.all([account("own", who.id), account("workspace"), can(who, "settings.manage")]);
  const acct = usable(own) ?? usable(ws);
  return {
    configured: !!acct,
    workspace: !!ws?.token,
    own: own?.token ? { name: own.name, hint: own.hint } : null,
    suffix: acct ? suffixOf(acct) : FREE,
    canManage: manage,
    limits: LIMITS,
  };
}

/** Saves a Vercel access token: the workspace's (an admin) or the caller's own. The token is checked first. */
async function hostConnect(who: Who, body: any) {
  const scope: Scope = body.scope === "workspace" ? "workspace" : "own";
  if (scope === "workspace") await mayManage(who);
  const token = String(body.token ?? "").trim();
  if (!TOKEN_SHAPE.test(token)) throw new Fail(400, "That doesn't look like a Vercel access token. Copy it again from Vercel: Account Settings, Tokens.", "token_invalid");

  const { open, named } = await teamsFor(scope, token);
  const asked = typeof body.teamId === "string" ? body.teamId : "";
  let team: Team | undefined;
  if (asked) {
    team = open.find((t) => t.id === asked);
    if (!team) throw new Fail(400, "This token can't use that team.", "token_scope");
  } else if (open.length === 1) {
    team = open[0];
  } else if (open.length > 1) {
    return { connected: false, teams: open.map((t) => ({ id: t.id, name: t.name || t.id })) };
  } else if (named || !(await reach(trial(scope, token)))) {
    throw new Fail(400, "This token can't work in any of your Vercel teams. Create one with access to the team that should hold the sites.", "token_scope");
  }

  // Sites already published stay in the account they are in: say so before switching to another one
  const before = usable(await account(scope, who.id));
  if (before && before.team !== (team?.id ?? "") && body.confirm !== true) {
    let q = db.from("sites").select("id", { count: "exact", head: true }).eq("hosting", scope);
    if (scope === "own") q = q.eq("owner_id", who.id);
    const { count } = await q;
    if (count) return { connected: false, confirm: count };
  }

  let name = team?.name ?? "";
  if (!name) {
    const me = await host(trial(scope, token), "/v2/user").catch(() => null);
    name = String(me?.user?.username ?? me?.user?.name ?? "");
  }
  name = name.slice(0, 120);
  const hint = `••••${token.slice(-4)}`;
  const { error } = await db.rpc("hosting_account_set", { p_owner: scope === "own" ? who.id : null, p_token: token, p_team: team?.id ?? null, p_name: name, p_hint: hint, p_actor: who.id });
  if (error) {
    console.error("hosting_account_set:", error.message);
    throw new Fail(500, "Could not save the hosting account.");
  }
  if (scope === "workspace") await audit(who, "settings.hosting_connected", { account: name });
  return { connected: true, name, hint };
}

async function hostDisconnect(who: Who, body: any) {
  const scope: Scope = body.scope === "workspace" ? "workspace" : "own";
  if (scope === "workspace") await mayManage(who);
  const { error } = await db.rpc("hosting_account_clear", { p_owner: scope === "own" ? who.id : null });
  if (error) {
    console.error("hosting_account_clear:", error.message);
    throw new Fail(500, "Could not remove the hosting account.");
  }
  if (scope === "workspace") await audit(who, "settings.hosting_removed", {});
  return { connected: false };
}

const TWO_PART = new Set(["co", "com", "net", "org", "gov", "edu", "ac", "or", "ne", "go"]);
/** The one DNS record that makes every name on a domain reach the host */
function wildcard(domain: string, target: string) {
  const parts = domain.split(".");
  const own = parts.length > 2 && parts[parts.length - 1].length === 2 && TWO_PART.has(parts[parts.length - 2]) ? 3 : 2;
  const sub = parts.slice(0, Math.max(0, parts.length - own)).join(".");
  return { type: "CNAME", name: sub ? `*.${sub}` : "*", full: `*.${domain}`, value: target || DNS_TARGET };
}

/** What the Hosting card on the admin page shows */
async function adminStatus() {
  const ws = await account("workspace");
  let working: boolean | null = null;
  let problem = "";
  if (ws?.token) {
    try {
      await host(ws, "/v10/projects?limit=1");
      working = true;
    } catch (e) {
      working = false;
      problem = e instanceof Fail ? e.message : "The host could not be reached.";
    }
  }
  const { count } = await db.from("sites").select("id", { count: "exact", head: true }).eq("hosting", "workspace");
  return {
    connected: !!ws?.token,
    fromSecrets: !!ws?.token && !ws.saved,
    name: ws?.name ?? "",
    hint: ws?.hint ?? "",
    working,
    problem,
    sites: count ?? 0,
    suffix: ws?.token ? suffixOf(ws) : FREE,
    domain: ws?.wanted ? { name: ws.wanted, ok: !!ws.base, problem: ws.problem, checkedAt: ws.checkedAt, record: wildcard(ws.wanted, ws.target) } : null,
  };
}

/** Sets (or, with no domain, removes) the workspace's own domain for site addresses */
async function hostSetBase(who: Who, body: any) {
  await mayManage(who);
  const ws = await account("workspace");
  const off = { base_domain: null, base_ok: false, base_target: null, base_problem: null, base_checked_at: null };
  if (body.domain === null || String(body.domain ?? "").trim() === "") {
    if (ws?.wanted) {
      await db.from("hosting_accounts").update(off).is("owner_id", null);
      await audit(who, "settings.sites_domain", { from: ws.wanted, to: null });
    }
    return adminStatus();
  }
  if (!ws?.token) throw new Fail(400, "Connect the workspace's hosting first.");
  const domain = cleanDomain(bare(body.domain).replace(/^\*\./, ""));
  // Its names become site addresses, so no site may already have a domain of its own on it
  const [{ data: same }, { data: under }] = await Promise.all([
    db.from("site_domains").select("domain").eq("domain", domain).limit(1),
    db.from("site_domains").select("domain").like("domain", `%.${domain}`).limit(1),
  ]);
  const used = same?.[0]?.domain ?? under?.[0]?.domain;
  if (used) throw new Fail(409, `A site already uses ${used} as its own domain. Pick a domain no site is connected to.`);

  if (ws.wanted !== domain) {
    const fresh = { ...off, base_domain: domain };
    const { data: rows, error } = await db.from("hosting_accounts").update(fresh).is("owner_id", null).select("id");
    const failed = error ?? (rows?.length ? null : (await db.from("hosting_accounts").insert(fresh)).error);
    if (failed) {
      console.error("sites domain:", failed.message);
      throw new Fail(500, "Could not save the domain.");
    }
    await audit(who, "settings.sites_domain", { from: ws.wanted || null, to: domain });
  }
  await checkBase({ ...ws, wanted: domain, target: ws.wanted === domain ? ws.target : "" }, domain);
  return adminStatus();
}

async function hostCheckBase(who: Who) {
  await mayManage(who);
  const ws = usable(await account("workspace"));
  if (!ws?.wanted) throw new Fail(400, "There is no domain to check.");
  await checkBase(ws, ws.wanted);
  return adminStatus();
}

// ---- Router ----
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  let failed = async () => {};
  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "");
    const who = await caller(req, action, body);
    if (who.visit && !LOOKS.has(action)) failed = async () => void (await visitLog(who.visit, action, body, true).catch(() => false));
    const userId = who.id;
    switch (body.action) {
      case "status":
        return json(await status(who));
      case "host_connect":
        return json(await hostConnect(who, body));
      case "host_disconnect":
        return json(await hostDisconnect(who, body));
      case "host_admin_status":
        await mayManage(who);
        return json(await adminStatus());
      case "host_set_base":
        return json(await hostSetBase(who, body));
      case "host_check_base":
        return json(await hostCheckBase(who));
      case "check_address":
        return json(await checkAddress(userId, body));
      case "create_site":
        return json(await createSite(userId, body.name, body.address));
      case "set_address":
        return json(await setAddress(userId, body));
      case "publish":
        return json(await publish(userId, body));
      case "unpublish":
        return json(await unpublish(userId, body));
      case "deployment_status":
        return json(await deploymentStatus(userId, body));
      case "add_domain":
        return json(await addDomain(userId, body));
      case "check_domain":
        return json(await checkDomain(userId, body));
      case "remove_domain":
        return json(await removeDomain(userId, body));
      case "set_connector":
        return json(await setConnector(userId, body));
      case "remove_connector":
        return json(await removeConnector(userId, body));
      case "remove_secret":
        return json(await removeSecret(userId, body));
      case "delete_site":
        return json(await deleteSite(userId, body));
      default:
        throw new Fail(400, "Unknown action.");
    }
  } catch (e) {
    await failed();
    if (e instanceof Fail) return json({ error: e.message, code: e.code }, e.status);
    console.error(e);
    return json({ error: "Something went wrong in Studio Cloud." }, 500);
  }
});
