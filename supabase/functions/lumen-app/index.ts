// Studio Cloud: the backend of the apps people build in AI Studio.
//
// Two kinds of caller:
//  - A built app (preview or published), identified by its public key in `x-lumen-app` (or `key` in
//    the message). Its visitors can sign in to the app (Bearer ls_… session token). It reaches only
//    its own data, sign-in and files, and only the connected-app actions its owner allowed. Rules
//    are enforced here.
//  - The AI Studio user who owns the app (Bearer <AI Studio JWT>, actions "owner.*"): everything on
//    the builder's More pages.
//
// Everything is stored in this Supabase project and read with the service role; the tables have
// no policies for anyone else.
//
//   core.ts       shared: database, limits, data rules, calls to other services
//   analytics.ts  visits, forms, workflows        payments.ts  products, checkout, orders
//   chat.ts       chat widgets                    data.ts      tables, accounts, files, backups
//   git.ts        GitHub sync                     mcp.ts       MCP servers

import {
  type App, type AppUser, type Body, COMPOSIO_KEY, CORS, EMAIL, Fail, LIMITS, type Source, TOOL, TOOLKIT,
  authSettings, clamp, cleanData, composio, connectionOf, countOf, db, decodeBase64, flat, hourAgo, included, json, kindOf, logRun, need, needConnector, object, ok, randomHex, rpc, runTool,
  sha256, sourceOf, str, uuid,
} from "./core.ts";
import { afterwards, analyticsActions, formSent, visit, visitTime } from "./analytics.ts";
import { chatAction, chatConfig, chatOwnerActions } from "./chat.ts";
import { paymentsAction, paymentsOwnerActions } from "./payments.ts";
import { checkPassword, dataOwnerActions, hashPassword, storeFile, temporaryLink } from "./data.ts";
import { gitOwnerActions } from "./git.ts";
import { isMcpTool, mcpActionInfo, mcpOwnerActions, runMcpTool } from "./mcp.ts";

// ---------------------------------------------------------------- owners (AI Studio users)

function claims(jwt: string): Body {
  try {
    const part = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(new TextDecoder().decode(decodeBase64(part + "=".repeat((4 - (part.length % 4)) % 4))));
  } catch {
    return {};
  }
}

// ---- A Super Admin working inside this account ("Switch to account", migration 20261224150000)
// Their sign-in isn't the account's own device: it counts only while its visit is open. What they do is written
// to the audit log under their own name before it is done, so nothing happens without its entry.
const LOOKS = new Set([
  "owner.status", "owner.toolkits", "owner.connections", "owner.tools", "owner.backend", "owner.activity", "owner.analytics", "owner.visit_relay", "owner.submissions", "owner.workflows",
  "owner.chat_widgets", "owner.chat_leads", "owner.chat_open", "owner.chat_unread", "owner.rows", "owner.records", "owner.backups", "owner.users", "owner.signups", "owner.auth_settings",
  "owner.buckets", "owner.files", "owner.usage", "owner.git_link", "owner.git_status", "owner.mcp_servers", "owner.payments", "owner.orders",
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

async function owner(req: Request, action: string, body: Body) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt || jwt.startsWith("ls_")) throw new Fail(401, "Sign in to AI Studio to manage this app.");
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data.user) throw new Fail(401, "Your session has ended. Sign in again.");
  const { data: profile } = await db.from("profiles").select("id, status, active_session_id").eq("id", data.user.id).maybeSingle();
  if (!profile) throw new Fail(403, "Account not found.");
  if (profile.status !== "approved") throw new Fail(403, "Your account isn't approved yet.");
  const sid = claims(jwt).session_id;
  const visit = profile.active_session_id !== sid && (await visitLog(sid, action, body));
  if (!visit && profile.active_session_id && sid && profile.active_session_id !== sid) {
    throw new Fail(401, "You signed in on another device. Sign in again to continue here.", "session_replaced");
  }
  return { id: data.user.id as string, visit: visit ? sid : null };
}

async function ownBackend(userId: string, appId: unknown): Promise<App> {
  const data = ok(await db.from("app_backends").select("*").eq("id", uuid(appId, "app")).eq("owner_id", userId).maybeSingle());
  if (!data) throw new Fail(404, "This app's backend was not found.");
  return data as App;
}

// ---------------------------------------------------------------- built apps and their visitors

async function appFor(req: Request, body: Body): Promise<App> {
  const key = req.headers.get("x-lumen-app") ?? str(body.key, 40);
  if (!/^lk_[A-Za-z0-9]{32}$/.test(key)) throw new Fail(401, "This app is not connected to Studio Cloud.", "bad_app_key");
  const data = ok(await db.from("app_backends").select("*").eq("public_key", key).maybeSingle()) as App | null;
  if (!data) throw new Fail(401, "This app's backend no longer exists.", "bad_app_key");
  if (data.paused_at) throw new Fail(503, "This app is paused by its owner.", "app_paused");
  // An app stops working if its owner is no longer approved
  const { data: profile } = await db.from("profiles").select("status").eq("id", data.owner_id).maybeSingle();
  if (profile?.status !== "approved") throw new Fail(403, "This app is unavailable.", "app_disabled");
  return data;
}

async function visitor(req: Request, app: App): Promise<AppUser | null> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token.startsWith("ls_")) return null;
  const { data } = await db
    .from("app_sessions")
    .select("expires_at, app_users(id, email, name, is_admin, is_guest)")
    .eq("token_hash", await sha256(token))
    .eq("app_id", app.id)
    .maybeSingle();
  if (!data || new Date(data.expires_at) < new Date() || !data.app_users) {
    throw new Fail(401, "Your session has ended. Sign in again.", "session_expired");
  }
  return data.app_users as unknown as AppUser;
}

async function newSession(app: App, userId: string) {
  const token = `ls_${randomHex(32)}`;
  ok(await db.from("app_sessions").insert({
    token_hash: await sha256(token),
    app_id: app.id,
    user_id: userId,
    expires_at: new Date(Date.now() + LIMITS.sessionDays * 86400_000).toISOString(),
  }).select("user_id"));
  return token;
}

const publicUser = (u: AppUser) => ({ id: u.id, email: u.email, name: u.name, isAdmin: u.is_admin, isGuest: u.is_guest === true });
const USER = "id, email, name, is_admin, is_guest";

async function roomForUser(app: App) {
  const count = await countOf(db.from("app_users").select("id", { count: "exact", head: true }).eq("app_id", app.id));
  if (count >= LIMITS.usersPerApp) throw new Fail(403, "This app has reached its account limit.", "limit");
}

async function signUp(app: App, req: Request, body: Body) {
  const rules = authSettings(app);
  if (!rules.email) throw new Fail(403, "This app doesn't use email sign-in.", "sign_in_off");
  if (!rules.signups) throw new Fail(403, "This app isn't accepting new accounts.", "signups_off");
  const email = str(body.email, 254).toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  if (!EMAIL.test(email)) throw new Fail(400, "Enter a valid email address.", "invalid_email");
  if (password.length < rules.minPassword || password.length > 200) throw new Fail(400, `Use a password of at least ${rules.minPassword} characters.`, "weak_password");
  // A guest who signs up keeps what they made
  const guest = await visitor(req, app).catch(() => null);
  if (!guest?.is_guest) await roomForUser(app);
  const row = { email, name: str(body.name, 120) || null, password_hash: await hashPassword(password), is_guest: false, last_sign_in_at: new Date().toISOString() };
  const { data, error } = guest?.is_guest
    ? await db.from("app_users").update(row).eq("id", guest.id).eq("is_guest", true).select(USER).single()
    : await db.from("app_users").insert({ app_id: app.id, ...row }).select(USER).single();
  if (error) {
    if (error.code === "23505") throw new Fail(409, "An account with this email already exists. Sign in instead.", "email_taken");
    throw error;
  }
  return { user: publicUser(data as AppUser), token: await newSession(app, data.id) };
}

async function signIn(app: App, body: Body) {
  if (!authSettings(app).email) throw new Fail(403, "This app doesn't use email sign-in.", "sign_in_off");
  const email = str(body.email, 254).toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  const wrong = new Fail(401, "Wrong email or password.", "invalid_credentials");
  const { data: u } = await db
    .from("app_users")
    .select(`${USER}, password_hash, failed_attempts, locked_until`)
    .eq("app_id", app.id)
    .ilike("email", email.replace(/[%_\\]/g, "\\$&"))
    .maybeSingle();
  if (!u?.password_hash) {
    await hashPassword(password); // same timing whether or not the account exists
    throw wrong;
  }
  if (u.locked_until && new Date(u.locked_until) > new Date()) {
    throw new Fail(429, "Too many wrong passwords. Try again in a few minutes.", "locked");
  }
  if (!(await checkPassword(password, u.password_hash))) {
    const failed = (u.failed_attempts ?? 0) + 1;
    await db
      .from("app_users")
      .update({
        failed_attempts: failed >= LIMITS.failedSignIns ? 0 : failed,
        locked_until: failed >= LIMITS.failedSignIns ? new Date(Date.now() + LIMITS.lockMinutes * 60_000).toISOString() : null,
      })
      .eq("id", u.id);
    throw wrong;
  }
  await db.from("app_users").update({ failed_attempts: 0, locked_until: null, last_sign_in_at: new Date().toISOString() }).eq("id", u.id);
  return { user: publicUser(u as AppUser), token: await newSession(app, u.id) };
}

async function guest(app: App, who: AppUser | null) {
  if (who) return { user: publicUser(who), token: null };
  if (!authSettings(app).guests) throw new Fail(403, "This app doesn't allow guests. Sign in or create an account.", "guests_off");
  await roomForUser(app);
  const data = ok(await db.from("app_users").insert({ app_id: app.id, is_guest: true, last_sign_in_at: new Date().toISOString() }).select(USER).single()) as AppUser;
  return { user: publicUser(data), token: await newSession(app, data.id) };
}

// ---------------------------------------------------------------- data (the rules are in core.ts)

async function dbAction(app: App, who: AppUser | null, action: string, body: Body, source: Source | null) {
  const { name, kind } = kindOf(body.collection);
  const admin = !!who?.is_admin;

  if (action === "db.list" || action === "db.get") {
    need(kind !== "inbox" || admin, `Only app admins can read "${name}".`);
    need(kind !== "private" || !!who, "Sign in to see this.", 401, "sign_in_required");
    let q = db.from("app_records").select("id, data, created_at, updated_at, created_by").eq("app_id", app.id).eq("collection", name);
    if (kind === "private" && !admin) q = q.eq("created_by", who!.id);
    if (action === "db.get") {
      const { data } = await q.eq("id", uuid(body.id)).maybeSingle();
      if (!data) throw new Fail(404, "Not found.", "not_found");
      return { item: flat(data) };
    }
    if (body.where && typeof body.where === "object" && !Array.isArray(body.where)) {
      const where = Object.fromEntries(Object.entries(body.where as Body).filter(([, v]) => v === null || ["string", "number", "boolean"].includes(typeof v)));
      if (Object.keys(where).length) q = q.contains("data", where);
    }
    if (body.mine === true) {
      need(!!who, "Sign in to see your own records.", 401, "sign_in_required");
      q = q.eq("created_by", who!.id);
    }
    const order = typeof body.order === "string" ? body.order : "-created_at";
    const col = order.replace(/^-/, "");
    q = q.order(col === "updated_at" ? "updated_at" : "created_at", { ascending: !order.startsWith("-") });
    const limit = Math.min(Math.max(Number(body.limit) || 50, 1), LIMITS.listMax);
    const offset = Math.min(Math.max(Number(body.offset) || 0, 0), 100_000);
    const { data, error } = await q.range(offset, offset + limit - 1);
    if (error) throw error;
    return { items: (data ?? []).map(flat) };
  }

  if (action === "db.insert") {
    need(kind !== "private" || !!who, "Sign in first.", 401, "sign_in_required");
    need(kind !== "admin" || admin, `Only app admins can add to "${name}".`);
    const count = await countOf(db.from("app_records").select("id", { count: "exact", head: true }).eq("app_id", app.id));
    if (count >= LIMITS.recordsPerApp) throw new Fail(403, "This app has reached its storage limit.", "limit");
    const values = cleanData(body.data);
    const { data, error } = await db
      .from("app_records")
      .insert({ app_id: app.id, collection: name, data: values, created_by: who?.id ?? null, source })
      .select("id, data, created_at, updated_at, created_by")
      .single();
    if (error) throw error;
    if (kind === "inbox") afterwards(app, formSent(name, data.id, data.created_at, source, values));
    return { item: kind === "inbox" && !admin ? { id: data.id, created_at: data.created_at } : flat(data) };
  }

  if (action === "db.update" || action === "db.delete") {
    const id = uuid(body.id);
    const { data: row } = await db.from("app_records").select("id, data, created_by").eq("id", id).eq("app_id", app.id).eq("collection", name).maybeSingle();
    if (!row) throw new Fail(404, "Not found.", "not_found");
    need(!!who, "Sign in first.", 401, "sign_in_required");
    need(admin || (kind !== "inbox" && kind !== "admin" && row.created_by === who!.id), "You can only change your own records.");
    if (action === "db.delete") {
      ok(await db.from("app_records").delete().eq("id", id).select("id"));
      return { ok: true };
    }
    const merged = body.replace === true ? cleanData(body.data) : { ...(row.data as Body), ...cleanData(body.data) };
    const { data, error } = await db
      .from("app_records")
      .update({ data: merged, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("id, data, created_at, updated_at, created_by")
      .single();
    if (error) throw error;
    return { item: flat(data) };
  }
  throw new Fail(400, "Unknown database action.");
}

// ---------------------------------------------------------------- files

async function upload(app: App, who: AppUser | null, body: Body) {
  need(!!who, "Sign in to upload files.", 401, "sign_in_required");
  return await storeFile(app, who!.id, body);
}

/** A new link to a private file, for the visitor who uploaded it or an app admin */
async function fileLink(app: App, who: AppUser | null, body: Body) {
  need(!!who, "Sign in to open this file.", 401, "sign_in_required");
  const path = str(body.path, 400);
  const [appId, , name, ...rest] = path.split("/");
  if (appId !== app.id || !name || rest.length || path.includes("..")) throw new Fail(404, "This file was not found.", "not_found");
  need(!!who!.is_admin || name.startsWith(`${who!.id}.`), "You can only open your own files.");
  return { url: await temporaryLink(path), path, private: true };
}

// ---------------------------------------------------------------- connected apps

async function authConfigFor(toolkit: string) {
  const { data: cached } = await db.from("composio_auth_configs").select("auth_config_id").eq("toolkit", toolkit).maybeSingle();
  if (cached) return cached.auth_config_id as string;
  const list = await composio(`/auth_configs?toolkit_slug=${encodeURIComponent(toolkit)}&limit=50`);
  const found = (list?.items ?? []).find((c: any) => c?.toolkit?.slug === toolkit && c?.status !== "DISABLED" && c?.is_composio_managed);
  let id: string | undefined = found?.id;
  if (!id) {
    const made = await composio("/auth_configs", {
      method: "POST",
      body: JSON.stringify({ toolkit: { slug: toolkit }, auth_config: { type: "use_composio_managed_auth" } }),
    });
    id = made?.auth_config?.id;
  }
  if (!id) throw new Fail(400, `Composio can't connect ${toolkit} without extra setup.`, "composio_error");
  await db.from("composio_auth_configs").upsert({ toolkit, auth_config_id: id });
  return id;
}

/** The kinds of app this is, in Composio's words ("crm", "email", ...), to know which plans include it */
const categoriesOf = (t: any): string[] =>
  (Array.isArray(t?.meta?.categories) ? t.meta.categories : [])
    .flatMap((c: any) => (typeof c === "string" ? [c] : [c?.id, c?.slug, c?.name]))
    .filter((c: unknown): c is string => typeof c === "string" && !!c)
    .map((c: string) => c.slice(0, 80))
    .slice(0, 20);

async function refreshConnection(userId: string, row: { toolkit: string; connected_account_id: string; status: string; updated_at: string }) {
  try {
    const acc = await composio(`/connected_accounts/${encodeURIComponent(row.connected_account_id)}`);
    const status = String(acc?.status ?? row.status);
    if (status !== row.status) {
      await db.from("integration_connections").update({ status, updated_at: new Date().toISOString() }).eq("owner_id", userId).eq("toolkit", row.toolkit);
    }
    return { ...row, status };
  } catch (e) {
    if (e instanceof Fail && e.status === 400) return { ...row, status: "FAILED" };
    throw e;
  }
}

async function runAction(app: App, who: AppUser | null, body: Body) {
  const tool = str(body.tool, 120);
  if (!TOOL.test(tool)) throw new Fail(400, "Unknown action.");
  const { data: action } = await db.from("app_actions").select("*").eq("app_id", app.id).eq("tool_slug", tool).maybeSingle();

  // Refused attempts are noted too, so the owner can see them; not more than a few hundred an hour
  const refuse = async (why: Fail) => {
    const recent = await countOf(db.from("app_action_runs").select("id", { count: "exact", head: true }).eq("app_id", app.id).eq("status", "blocked").gte("created_at", hourAgo()));
    if (recent < 200) await logRun(app.id, action?.toolkit ?? null, tool, "blocked", null);
    throw why;
  };
  if (!action) return await refuse(new Fail(403, `The app's owner hasn't allowed "${tool}". They can allow it in AI Studio (More, Connectors).`, "action_not_allowed"));
  if (action.access !== "anyone" && !who) return await refuse(new Fail(401, "Sign in first.", "sign_in_required"));
  if (action.access === "admins" && !who?.is_admin) return await refuse(new Fail(403, "Only app admins can do this.", "forbidden"));

  const used = await countOf(db.from("app_action_runs").select("id", { count: "exact", head: true }).eq("app_id", app.id).eq("tool_slug", tool).neq("status", "blocked").gte("created_at", hourAgo()));
  if (used >= action.hourly_limit) return await refuse(new Fail(429, "This action has been used too often. Try again later.", "rate_limited"));

  const args = object(body.args);
  if (JSON.stringify(args).length > 50_000) throw new Fail(413, "Too much input.", "too_large");
  // Values the owner fixed always win over what the app sends
  const merged = { ...args, ...object(action.fixed_args) };

  const account = isMcpTool(tool) ? "mcp" : await connectionOf(app.owner_id, action.toolkit);
  if (!account) return await refuse(new Fail(503, `The app's ${action.toolkit} connection isn't active. Its owner needs to reconnect it in AI Studio.`, "not_connected"));

  const started = Date.now();
  let status: "succeeded" | "not_completed" | "failed" = "failed";
  try {
    const out = isMcpTool(tool) ? await runMcpTool(app.id, tool, merged) : await runTool(app.owner_id, account, tool, merged);
    status = out.successful ? "succeeded" : "not_completed";
    return out;
  } finally {
    await logRun(app.id, action.toolkit, tool, status, started);
  }
}

// ---------------------------------------------------------------- owner actions

/** Actions that add or change something an admin can turn off for an account. What is there already stays and keeps working. */
const FEATURE: Record<string, string> = {
  "owner.create_backend": "new_backend",
  "owner.git_create": "github",
  "owner.git_sync": "github",
  "owner.save_chat_widget": "chat",
  "owner.payments_key": "payments",
  "owner.save_product": "payments",
};

async function ownerAction(userId: string, action: string, body: Body) {
  const feature = FEATURE[action] ?? (action === "owner.payments_set" && body.enabled === true ? "payments" : null);
  if (feature) await included(userId, feature);
  switch (action) {
    case "owner.status":
      return { composio: !!COMPOSIO_KEY };

    case "owner.create_backend": {
      const count = await countOf(db.from("app_backends").select("id", { count: "exact", head: true }).eq("owner_id", userId));
      if (count >= LIMITS.backendsPerUser) throw new Fail(400, "You've reached the backend limit. Delete old projects to make room.");
      const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
      const key = "lk_" + Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => alphabet[b % alphabet.length]).join("");
      const { data, error } = await db
        .from("app_backends")
        .insert({ owner_id: userId, public_key: key, name: str(body.name, 80) || "App" })
        .select("id, public_key, name, created_at")
        .single();
      if (error) throw error;
      return { backend: data };
    }

    // ---- connected apps
    case "owner.toolkits": {
      const q = str(body.search, 60);
      // The next page of Composio's catalog (2,000+ apps), so the whole list can be browsed, not just the top 48
      const cursor = str(body.cursor, 500);
      const list = await composio(
        `/toolkits?limit=48&sort_by=${body.sort === "name" ? "alphabetically" : "usage"}${q ? `&search=${encodeURIComponent(q)}` : ""}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
      return {
        next_cursor: typeof list?.next_cursor === "string" && list.next_cursor ? list.next_cursor : null,
        total: typeof list?.total_items === "number" ? list.total_items : null,
        toolkits: (list?.items ?? [])
          .filter((t: any) => typeof t?.slug === "string" && TOOLKIT.test(t.slug))
          .map((t: any) => ({
            slug: t.slug,
            name: t.name,
            logo: t.meta?.logo ?? null,
            description: t.meta?.description ?? "",
            tools: t.meta?.tools_count ?? null,
            categories: categoriesOf(t),
            // Composio signs people in with its own app for these; others need extra setup
            ready: !!t.no_auth || (Array.isArray(t.composio_managed_auth_schemes) ? t.composio_managed_auth_schemes.length > 0 : true),
          })),
      };
    }

    case "owner.connections": {
      const { data } = await db.from("integration_connections").select("toolkit, connected_account_id, status, updated_at").eq("owner_id", userId).order("created_at");
      const rows = await Promise.all((data ?? []).map((r) => (r.status === "ACTIVE" && body.refresh !== true ? r : refreshConnection(userId, r))));
      return { connections: rows.map(({ toolkit, status, updated_at }) => ({ toolkit, status, updated_at })) };
    }

    case "owner.connect": {
      const toolkit = str(body.toolkit, 64).toLowerCase();
      if (!TOOLKIT.test(toolkit)) throw new Fail(400, "Unknown app.");
      const callback = str(body.callbackUrl, 500);
      if (!/^https?:\/\/[^\s]+$/.test(callback)) throw new Fail(400, "Invalid return address.");
      const { data: existing } = await db.from("integration_connections").select("connected_account_id, status").eq("owner_id", userId).eq("toolkit", toolkit).maybeSingle();
      if (existing?.status === "ACTIVE") throw new Fail(409, "Already connected. Disconnect first to use another account.", "already_connected");
      if (existing) {
        // An unfinished or broken attempt: clear it so Composio allows a new link
        await composio(`/connected_accounts/${encodeURIComponent(existing.connected_account_id)}`, { method: "DELETE" }).catch(() => null);
      }
      const categories = categoriesOf(await composio(`/toolkits/${encodeURIComponent(toolkit)}`).catch(() => null));
      await needConnector(userId, toolkit, categories);
      const authConfig = await authConfigFor(toolkit);
      const link = await composio("/connected_accounts/link", {
        method: "POST",
        body: JSON.stringify({ auth_config_id: authConfig, user_id: userId, callback_url: callback }),
      });
      if (!link?.redirect_url || !link?.connected_account_id) throw new Fail(502, "Composio did not return a sign-in link.", "composio_error");
      await db.from("integration_connections").upsert(
        { owner_id: userId, toolkit, connected_account_id: link.connected_account_id, status: "INITIATED", categories, updated_at: new Date().toISOString() },
        { onConflict: "owner_id,toolkit" },
      );
      return { redirectUrl: link.redirect_url };
    }

    case "owner.disconnect": {
      const toolkit = str(body.toolkit, 64).toLowerCase();
      const { data: row } = await db.from("integration_connections").select("connected_account_id").eq("owner_id", userId).eq("toolkit", toolkit).maybeSingle();
      if (row) await composio(`/connected_accounts/${encodeURIComponent(row.connected_account_id)}`, { method: "DELETE" }).catch(() => null);
      await db.from("integration_connections").delete().eq("owner_id", userId).eq("toolkit", toolkit);
      // Apps can no longer use this account
      const { data: mine } = await db.from("app_backends").select("id").eq("owner_id", userId);
      const ids = (mine ?? []).map((b) => b.id);
      if (ids.length) await db.from("app_actions").delete().in("app_id", ids).eq("toolkit", toolkit);
      return { ok: true };
    }

    case "owner.tools": {
      const toolkit = str(body.toolkit, 64).toLowerCase();
      if (!TOOLKIT.test(toolkit)) throw new Fail(400, "Unknown app.");
      const q = str(body.query, 80);
      const list = await composio(`/tools?toolkit_slug=${encodeURIComponent(toolkit)}&limit=60${q ? `&query=${encodeURIComponent(q)}` : "&important=true"}`);
      let items = list?.items ?? [];
      if (!q && !items.length) items = (await composio(`/tools?toolkit_slug=${encodeURIComponent(toolkit)}&limit=60`))?.items ?? [];
      return {
        tools: items
          .filter((t: any) => !t?.is_deprecated)
          .map((t: any) => ({ slug: t.slug, name: t.name, description: t.human_description || t.description || "", inputs: t.input_parameters ?? null })),
      };
    }
  }

  if (action.startsWith("owner.git_")) {
    const out = await gitOwnerActions(userId, action, body);
    if (out !== undefined) return out;
  }

  // ---- everything below is about one app
  const app = await ownBackend(userId, body.appId);
  switch (action) {
    case "owner.backend": {
      const [collections, users, actions, bytes, buckets] = await Promise.all([
        rpc("app_collections", { p_app: app.id }),
        countOf(db.from("app_users").select("id", { count: "exact", head: true }).eq("app_id", app.id)),
        db.from("app_actions").select("tool_slug, toolkit, access, fixed_args, hourly_limit, description, input_schema").eq("app_id", app.id).order("created_at"),
        rpc("app_file_bytes", { p_app: app.id }),
        db.from("app_buckets").select("name, is_public").eq("app_id", app.id).order("created_at"),
      ]);
      const pay = object(app.settings?.payments);
      const rules = authSettings(app);
      return {
        backend: { id: app.id, public_key: app.public_key, name: app.name, created_at: app.created_at },
        collections: collections ?? [],
        users,
        fileBytes: Number(bytes ?? 0),
        actions: ok(actions) ?? [],
        paused: !!app.paused_at,
        // What the AI needs to know about the app's other features
        features: {
          payments: pay.enabled === true && !!pay.provider,
          guests: rules.guests,
          signups: rules.signups,
          email: rules.email,
          minPassword: rules.minPassword,
          buckets: (ok(buckets) as { name: string; is_public: boolean }[]).map((b) => ({ name: b.name, public: b.is_public })),
        },
      };
    }

    case "owner.activity": {
      const hours = clamp(body.hours, 24, 1, 180 * 24);
      const size = clamp(body.size, 25, 1, 100);
      const page = clamp(body.page, 1, 1, 100_000);
      const toolkit = str(body.toolkit, 64);
      const status = ["succeeded", "not_completed", "failed", "blocked"].includes(String(body.status)) ? String(body.status) : "";
      return await rpc("app_activity", {
        p_app: app.id, p_since: new Date(Date.now() - hours * 3600_000).toISOString(), p_toolkit: toolkit, p_status: status, p_search: str(body.search, 100), p_limit: size, p_offset: (page - 1) * size,
      });
    }

    case "owner.set_action": {
      const tool = str(body.tool, 120);
      if (!TOOL.test(tool)) throw new Fail(400, "Unknown action.");
      const access = ["anyone", "signed_in", "admins"].includes(String(body.access)) ? String(body.access) : "signed_in";
      const fixed = object(body.fixedArgs);
      if (JSON.stringify(fixed).length > 8000) throw new Fail(400, "Fixed values are too long.");
      let info: { toolkit: string; description: string; input_schema: unknown };
      if (isMcpTool(tool)) info = await mcpActionInfo(app.id, tool);
      else {
        const t = await composio(`/tools/${tool}`);
        const toolkit = String(t?.toolkit?.slug ?? "").toLowerCase();
        if (!TOOLKIT.test(toolkit)) throw new Fail(400, "Composio did not recognise this action.");
        if (!(await connectionOf(userId, toolkit))) throw new Fail(400, `Connect ${toolkit} first.`, "not_connected");
        info = { toolkit, description: String(t?.human_description || t?.description || ""), input_schema: t?.input_parameters ?? null };
      }
      const { error } = await db.from("app_actions").upsert(
        {
          app_id: app.id,
          tool_slug: tool,
          toolkit: info.toolkit,
          access,
          fixed_args: fixed,
          hourly_limit: clamp(body.hourlyLimit, 30, 1, 1000),
          description: info.description.slice(0, 1000),
          input_schema: info.input_schema,
        },
        { onConflict: "app_id,tool_slug" },
      );
      if (error) throw error;
      return { ok: true };
    }

    case "owner.remove_action":
      ok(await db.from("app_actions").delete().eq("app_id", app.id).eq("tool_slug", str(body.tool, 120)).select("tool_slug"));
      return { ok: true };
  }

  for (const part of [analyticsActions, chatOwnerActions, paymentsOwnerActions, dataOwnerActions, mcpOwnerActions]) {
    const out = await part(app, action, body);
    if (out !== undefined) return out;
  }
  throw new Fail(400, "Unknown action.");
}

// ---------------------------------------------------------------- entry

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  try {
    const raw = await req.text();
    if (raw.length > 7_500_000) throw new Fail(413, "Request too large.", "too_large");
    const body = object(raw ? JSON.parse(raw) : {});
    const action = typeof body.action === "string" ? body.action : "";

    if (action.startsWith("owner.")) {
      const who = await owner(req, action, body);
      try {
        return json(await ownerAction(who.id, action, body));
      } catch (e) {
        if (who.visit && !LOOKS.has(action)) await visitLog(who.visit, action, body, true).catch(() => false);
        throw e;
      }
    }

    const app = await appFor(req, body);
    const source = sourceOf(req);
    if (action === "visit") {
      const counted = await visit(app, req, body, source);
      // The first page of a visit also learns which chats to show, which saves a second request
      return json({ counted, ...(body.first === true ? { widgets: await chatConfig(app, counted) } : {}) });
    }
    if (action === "visit.time") return json((await visitTime(app, body), { ok: true }));
    if (action === "auth.signUp") return json(await signUp(app, req, body));
    if (action === "auth.signIn") return json(await signIn(app, body));
    if (action.startsWith("chat.")) {
      const out = await chatAction(app, req, action, body, source);
      if (out !== undefined) return json(out);
    }
    const who = await visitor(req, app);
    if (action.startsWith("payments.")) {
      const out = await paymentsAction(app, who, req, action, body, source);
      if (out !== undefined) return json(out);
    }
    switch (action) {
      case "auth.me":
        return json({ user: who ? publicUser(who) : null });
      case "auth.guest":
        return json(await guest(app, who));
      case "auth.signOut": {
        const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
        if (token.startsWith("ls_")) await db.from("app_sessions").delete().eq("token_hash", await sha256(token));
        return json({ ok: true });
      }
      case "db.list":
      case "db.get":
      case "db.insert":
      case "db.update":
      case "db.delete":
        return json(await dbAction(app, who, action, body, source));
      case "files.upload":
        return json(await upload(app, who, body));
      case "files.link":
        return json(await fileLink(app, who, body));
      case "integrations.run":
        return json(await runAction(app, who, body));
    }
    throw new Fail(400, "Unknown action.");
  } catch (e) {
    if (e instanceof Fail) return json({ error: e.message, code: e.code }, e.status);
    if (e instanceof SyntaxError) return json({ error: "Invalid JSON." }, 400);
    console.error("[lumen-app]", e);
    return json({ error: "Something went wrong on the server." }, 500);
  }
});
