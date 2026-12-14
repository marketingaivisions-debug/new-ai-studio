// Lumen Cloud backend for the apps people build in Lumen.
//
// Two kinds of caller:
//  - A built app (preview or published), identified by its public key in `x-lumen-app`. Its visitors
//    can sign in to the app (Bearer ls_… session token). It reaches only its own data, sign-in and
//    files, and only the connected-app actions its owner allowed. Rules are enforced here.
//  - The Lumen user who owns the app (Bearer <Lumen JWT>, actions "owner.*"): creates backends,
//    browses data, manages app users, connects accounts through Composio and allows actions.
//
// Everything is stored in this Supabase project and read with the service role; the tables have
// no policies for anyone else.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { decodeBase64, encodeBase64 } from "jsr:@std/encoding@1/base64";
import { encodeHex } from "jsr:@std/encoding@1/hex";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const db = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const COMPOSIO_KEY = Deno.env.get("COMPOSIO_API_KEY") ?? "";
const COMPOSIO = "https://backend.composio.dev/api/v3.1";

const LIMITS = {
  backendsPerUser: 200,
  recordsPerApp: 50_000,
  usersPerApp: 10_000,
  listMax: 100,
  fileBytes: 5 * 1024 * 1024,
  appFileBytes: 500 * 1024 * 1024,
  sessionDays: 30,
  failedSignIns: 5,
  lockMinutes: 15,
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-lumen-app, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

class Fail extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown, what = "id") => {
  if (typeof v !== "string" || !UUID.test(v)) throw new Fail(400, `Missing or invalid ${what}.`);
  return v;
};

// ---------------------------------------------------------------- owners (Lumen users)

function claims(jwt: string): Record<string, unknown> {
  try {
    const part = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(new TextDecoder().decode(decodeBase64(part + "=".repeat((4 - (part.length % 4)) % 4))));
  } catch {
    return {};
  }
}

async function owner(req: Request) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt || jwt.startsWith("ls_")) throw new Fail(401, "Sign in to AI Studio to manage this app.");
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data.user) throw new Fail(401, "Your session has ended. Sign in again.");
  const { data: profile } = await db.from("profiles").select("id, status, active_session_id").eq("id", data.user.id).maybeSingle();
  if (!profile) throw new Fail(403, "Account not found.");
  if (profile.status !== "approved") throw new Fail(403, "Your account isn't approved yet.");
  const sid = claims(jwt).session_id;
  if (profile.active_session_id && sid && profile.active_session_id !== sid) {
    throw new Fail(401, "You signed in on another device. Sign in again to continue here.", "session_replaced");
  }
  return data.user.id as string;
}

async function ownBackend(userId: string, appId: unknown) {
  const { data } = await db.from("app_backends").select("*").eq("id", uuid(appId, "app")).eq("owner_id", userId).maybeSingle();
  if (!data) throw new Fail(404, "This app's backend was not found.");
  return data;
}

// ---------------------------------------------------------------- built apps and their visitors

type App = { id: string; owner_id: string; name: string };
type AppUser = { id: string; email: string; name: string | null; is_admin: boolean };

async function appFor(req: Request): Promise<App> {
  const key = req.headers.get("x-lumen-app") ?? "";
  if (!/^lk_[A-Za-z0-9]{32}$/.test(key)) throw new Fail(401, "This app is not connected to Studio Cloud.", "bad_app_key");
  const { data } = await db.from("app_backends").select("id, owner_id, name").eq("public_key", key).maybeSingle();
  if (!data) throw new Fail(401, "This app's backend no longer exists.", "bad_app_key");
  // An app stops working if its owner is no longer approved
  const { data: profile } = await db.from("profiles").select("status").eq("id", data.owner_id).maybeSingle();
  if (profile?.status !== "approved") throw new Fail(403, "This app is unavailable.", "app_disabled");
  return data as App;
}

const sha256 = async (text: string) => encodeHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));

async function visitor(req: Request, app: App): Promise<AppUser | null> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token.startsWith("ls_")) return null;
  const { data } = await db
    .from("app_sessions")
    .select("expires_at, app_users(id, email, name, is_admin)")
    .eq("token_hash", await sha256(token))
    .eq("app_id", app.id)
    .maybeSingle();
  if (!data || new Date(data.expires_at) < new Date() || !data.app_users) {
    throw new Fail(401, "Your session has ended. Sign in again.", "session_expired");
  }
  return data.app_users as unknown as AppUser;
}

// Passwords: PBKDF2-SHA256, 100k rounds, per-user salt
async function hashPassword(password: string, salt = crypto.getRandomValues(new Uint8Array(16)), rounds = 100_000) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, key, 256);
  return `pbkdf2$${rounds}$${encodeBase64(salt)}$${encodeBase64(new Uint8Array(bits))}`;
}
async function checkPassword(password: string, stored: string) {
  const [, rounds, salt] = stored.split("$");
  const again = await hashPassword(password, decodeBase64(salt), Number(rounds));
  if (again.length !== stored.length) return false;
  let diff = 0;
  for (let i = 0; i < again.length; i++) diff |= again.charCodeAt(i) ^ stored.charCodeAt(i);
  return diff === 0;
}

async function newSession(app: App, userId: string) {
  const token = `ls_${encodeHex(crypto.getRandomValues(new Uint8Array(32)))}`;
  await db.from("app_sessions").insert({
    token_hash: await sha256(token),
    app_id: app.id,
    user_id: userId,
    expires_at: new Date(Date.now() + LIMITS.sessionDays * 86400_000).toISOString(),
  });
  return token;
}

const publicUser = (u: AppUser) => ({ id: u.id, email: u.email, name: u.name, isAdmin: u.is_admin });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function signUp(app: App, body: Record<string, unknown>) {
  const email = str(body.email, 254).toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  if (!EMAIL.test(email)) throw new Fail(400, "Enter a valid email address.", "invalid_email");
  if (password.length < 8 || password.length > 200) throw new Fail(400, "Use a password of at least 8 characters.", "weak_password");
  const { count } = await db.from("app_users").select("id", { count: "exact", head: true }).eq("app_id", app.id);
  if ((count ?? 0) >= LIMITS.usersPerApp) throw new Fail(403, "This app has reached its account limit.", "limit");
  const { data, error } = await db
    .from("app_users")
    .insert({ app_id: app.id, email, name: str(body.name, 120) || null, password_hash: await hashPassword(password), last_sign_in_at: new Date().toISOString() })
    .select("id, email, name, is_admin")
    .single();
  if (error) {
    if (error.code === "23505") throw new Fail(409, "An account with this email already exists. Sign in instead.", "email_taken");
    throw error;
  }
  return { user: publicUser(data as AppUser), token: await newSession(app, data.id) };
}

async function signIn(app: App, body: Record<string, unknown>) {
  const email = str(body.email, 254).toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  const wrong = new Fail(401, "Wrong email or password.", "invalid_credentials");
  const { data: u } = await db
    .from("app_users")
    .select("id, email, name, is_admin, password_hash, failed_attempts, locked_until")
    .eq("app_id", app.id)
    .ilike("email", email.replace(/[%_\\]/g, "\\$&"))
    .maybeSingle();
  if (!u) {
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

// ---------------------------------------------------------------- data rules
//
//   comments, todos …  anyone reads and adds; the author (signed in) edits and deletes their own
//   private_…          signed-in visitors only; each sees and changes only their own records
//   inbox_…            anyone adds (forms, orders, sign-ups); only app admins read them
//   admin_…            anyone reads; only app admins add, edit and delete (products, posts, menus)
//   App admins can read and change everything. The owner marks admins in Lumen's Cloud tab.

type Kind = "shared" | "private" | "inbox" | "admin";
const COLLECTION = /^[a-z][a-z0-9_]{0,47}$/;
function kindOf(collection: unknown): { name: string; kind: Kind } {
  if (typeof collection !== "string" || !COLLECTION.test(collection)) {
    throw new Fail(400, "Collection names use lowercase letters, numbers and _ (like \"tasks\" or \"inbox_messages\").", "bad_collection");
  }
  const kind: Kind = collection.startsWith("private_") ? "private" : collection.startsWith("inbox_") ? "inbox" : collection.startsWith("admin_") ? "admin" : "shared";
  return { name: collection, kind };
}

const RESERVED = new Set(["id", "created_at", "updated_at", "created_by"]);
function cleanData(data: unknown) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Fail(400, "Records must be objects.", "bad_data");
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) if (!RESERVED.has(k)) out[k] = v;
  if (JSON.stringify(out).length > 100_000) throw new Fail(413, "This record is too large (100 KB at most).", "too_large");
  return out;
}

const flat = (r: { id: string; data: Record<string, unknown>; created_at: string; updated_at: string; created_by: string | null }) => ({
  ...r.data,
  id: r.id,
  created_at: r.created_at,
  updated_at: r.updated_at,
  created_by: r.created_by,
});

function need(cond: boolean, message: string, status = 403, code = "forbidden") {
  if (!cond) throw new Fail(status, message, code);
}

async function dbAction(app: App, who: AppUser | null, action: string, body: Record<string, unknown>) {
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
      const where = Object.fromEntries(Object.entries(body.where as Record<string, unknown>).filter(([, v]) => v === null || ["string", "number", "boolean"].includes(typeof v)));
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
    const { count } = await db.from("app_records").select("id", { count: "exact", head: true }).eq("app_id", app.id);
    if ((count ?? 0) >= LIMITS.recordsPerApp) throw new Fail(403, "This app has reached its storage limit.", "limit");
    const { data, error } = await db
      .from("app_records")
      .insert({ app_id: app.id, collection: name, data: cleanData(body.data), created_by: who?.id ?? null })
      .select("id, data, created_at, updated_at, created_by")
      .single();
    if (error) throw error;
    return { item: kind === "inbox" && !admin ? { id: data.id, created_at: data.created_at } : flat(data) };
  }

  if (action === "db.update" || action === "db.delete") {
    const id = uuid(body.id);
    const { data: row } = await db.from("app_records").select("id, data, created_by").eq("id", id).eq("app_id", app.id).eq("collection", name).maybeSingle();
    if (!row) throw new Fail(404, "Not found.", "not_found");
    need(!!who, "Sign in first.", 401, "sign_in_required");
    need(admin || (kind !== "inbox" && kind !== "admin" && row.created_by === who!.id), "You can only change your own records.");
    if (action === "db.delete") {
      await db.from("app_records").delete().eq("id", id);
      return { ok: true };
    }
    const merged = body.replace === true ? cleanData(body.data) : { ...(row.data as Record<string, unknown>), ...cleanData(body.data) };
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

const MIME = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "application/pdf", "text/plain", "text/csv", "application/json", "audio/mpeg", "audio/wav", "video/mp4", "video/webm"]);

async function upload(app: App, who: AppUser | null, body: Record<string, unknown>) {
  need(!!who, "Sign in to upload files.", 401, "sign_in_required");
  const type = str(body.type, 100);
  if (!MIME.has(type)) throw new Fail(415, "This file type can't be uploaded (images, PDF, text, CSV, audio and video only).", "bad_type");
  if (typeof body.base64 !== "string") throw new Fail(400, "Missing file.");
  const bytes = decodeBase64(body.base64);
  if (bytes.length > LIMITS.fileBytes) throw new Fail(413, "Files can be 5 MB at most.", "too_large");
  const { data: used } = await db.rpc("app_file_bytes", { p_app: app.id });
  if (Number(used ?? 0) + bytes.length > LIMITS.appFileBytes) throw new Fail(403, "This app has reached its file storage limit.", "limit");
  const safe = (str(body.name, 120) || "file").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+/, "") || "file";
  const path = `${app.id}/${crypto.randomUUID()}-${safe}`;
  const { error } = await db.storage.from("app-files").upload(path, bytes, { contentType: type, upsert: false });
  if (error) throw new Fail(400, error.message);
  return { url: db.storage.from("app-files").getPublicUrl(path).data.publicUrl, path };
}

// ---------------------------------------------------------------- Composio

async function composio(path: string, init: RequestInit = {}) {
  if (!COMPOSIO_KEY) throw new Fail(503, "Connected apps aren't set up in AI Studio yet. An administrator needs to add the Composio key.", "composio_not_configured");
  const res = await fetch(`${COMPOSIO}${path}`, {
    ...init,
    headers: { "x-api-key": COMPOSIO_KEY, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text.slice(0, 300) };
  }
  if (!res.ok) {
    const msg = body?.error?.message || body?.message || `Composio answered ${res.status}`;
    if (res.status === 401) throw new Fail(502, "The Composio key was refused. An administrator should check it.", "composio_auth");
    if (res.status === 429) throw new Fail(429, "Composio is busy. Try again in a minute.", "composio_rate");
    throw new Fail(res.status >= 500 ? 502 : 400, msg, "composio_error");
  }
  return body;
}

const TOOLKIT = /^[a-z0-9_-]{1,64}$/;
const TOOL = /^[A-Z0-9_]{2,120}$/;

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

async function refreshConnection(userId: string, row: { toolkit: string; connected_account_id: string; status: string }) {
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

async function runAction(app: App, who: AppUser | null, body: Record<string, unknown>) {
  const tool = str(body.tool, 120);
  if (!TOOL.test(tool)) throw new Fail(400, "Unknown action.");
  const { data: action } = await db.from("app_actions").select("*").eq("app_id", app.id).eq("tool_slug", tool).maybeSingle();
  if (!action) throw new Fail(403, `The app's owner hasn't allowed "${tool}". They can allow it in AI Studio's Connectors tab.`, "action_not_allowed");
  need(action.access === "anyone" || !!who, "Sign in first.", 401, "sign_in_required");
  need(action.access !== "admins" || !!who?.is_admin, "Only app admins can do this.");

  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from("app_action_runs").select("id", { count: "exact", head: true }).eq("app_id", app.id).eq("tool_slug", tool).gte("created_at", since);
  if ((count ?? 0) >= action.hourly_limit) throw new Fail(429, "This action has been used too often. Try again later.", "rate_limited");

  const { data: conn } = await db.from("integration_connections").select("connected_account_id, status").eq("owner_id", app.owner_id).eq("toolkit", action.toolkit).maybeSingle();
  if (!conn || conn.status !== "ACTIVE") throw new Fail(503, `The app's ${action.toolkit} connection isn't active. Its owner needs to reconnect it in AI Studio.`, "not_connected");

  const args = body.args && typeof body.args === "object" && !Array.isArray(body.args) ? (body.args as Record<string, unknown>) : {};
  if (JSON.stringify(args).length > 50_000) throw new Fail(413, "Too much input.", "too_large");
  // Values the owner fixed always win over what the app sends
  const merged = { ...args, ...(action.fixed_args as Record<string, unknown>) };
  let ok = false;
  try {
    const out = await composio(`/tools/execute/${tool}`, {
      method: "POST",
      body: JSON.stringify({ user_id: app.owner_id, connected_account_id: conn.connected_account_id, arguments: merged }),
    });
    ok = !!out?.successful;
    return { successful: ok, data: out?.data ?? null, error: out?.error ?? null };
  } finally {
    await db.from("app_action_runs").insert({ app_id: app.id, tool_slug: tool, ok });
  }
}

// ---------------------------------------------------------------- owner actions

async function ownerAction(userId: string, action: string, body: Record<string, unknown>) {
  switch (action) {
    case "owner.status":
      return { composio: !!COMPOSIO_KEY };

    case "owner.create_backend": {
      const { count } = await db.from("app_backends").select("id", { count: "exact", head: true }).eq("owner_id", userId);
      if ((count ?? 0) >= LIMITS.backendsPerUser) throw new Fail(400, "You've reached the backend limit. Delete old projects to make room.");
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

    case "owner.backend": {
      const b = await ownBackend(userId, body.appId);
      const [{ data: collections }, { count: users }, { data: actions }, { data: bytes }] = await Promise.all([
        db.rpc("app_collections", { p_app: b.id }),
        db.from("app_users").select("id", { count: "exact", head: true }).eq("app_id", b.id),
        db.from("app_actions").select("tool_slug, toolkit, access, fixed_args, hourly_limit, description, input_schema").eq("app_id", b.id).order("created_at"),
        db.rpc("app_file_bytes", { p_app: b.id }),
      ]);
      return {
        backend: { id: b.id, public_key: b.public_key, name: b.name, created_at: b.created_at },
        collections: collections ?? [],
        users: users ?? 0,
        fileBytes: Number(bytes ?? 0),
        actions: actions ?? [],
      };
    }

    case "owner.records": {
      const b = await ownBackend(userId, body.appId);
      const { name } = kindOf(body.collection);
      const limit = Math.min(Math.max(Number(body.limit) || 50, 1), 200);
      const offset = Math.max(Number(body.offset) || 0, 0);
      const { data } = await db
        .from("app_records")
        .select("id, data, created_at, updated_at, created_by")
        .eq("app_id", b.id)
        .eq("collection", name)
        .order("created_at", { ascending: false })
        .range(offset, offset + limit - 1);
      return { items: (data ?? []).map(flat) };
    }

    case "owner.delete_record": {
      const b = await ownBackend(userId, body.appId);
      await db.from("app_records").delete().eq("app_id", b.id).eq("id", uuid(body.id));
      return { ok: true };
    }

    case "owner.users": {
      const b = await ownBackend(userId, body.appId);
      const { data } = await db.from("app_users").select("id, email, name, is_admin, created_at, last_sign_in_at").eq("app_id", b.id).order("created_at", { ascending: false }).limit(500);
      return { users: data ?? [] };
    }

    case "owner.set_admin": {
      const b = await ownBackend(userId, body.appId);
      await db.from("app_users").update({ is_admin: body.admin === true }).eq("app_id", b.id).eq("id", uuid(body.userId, "user"));
      return { ok: true };
    }

    case "owner.delete_user": {
      const b = await ownBackend(userId, body.appId);
      await db.from("app_users").delete().eq("app_id", b.id).eq("id", uuid(body.userId, "user"));
      return { ok: true };
    }

    case "owner.files": {
      const b = await ownBackend(userId, body.appId);
      const { data } = await db.storage.from("app-files").list(b.id, { limit: 200, sortBy: { column: "created_at", order: "desc" } });
      return {
        files: (data ?? []).map((f) => ({
          name: f.name,
          path: `${b.id}/${f.name}`,
          size: (f.metadata as any)?.size ?? 0,
          type: (f.metadata as any)?.mimetype ?? "",
          created_at: f.created_at,
          url: db.storage.from("app-files").getPublicUrl(`${b.id}/${f.name}`).data.publicUrl,
        })),
      };
    }

    case "owner.delete_file": {
      const b = await ownBackend(userId, body.appId);
      const path = str(body.path, 300);
      if (!path.startsWith(`${b.id}/`) || path.includes("..")) throw new Fail(400, "Invalid file.");
      await db.storage.from("app-files").remove([path]);
      return { ok: true };
    }

    // ---- Composio
    case "owner.toolkits": {
      const q = str(body.search, 60);
      // The next page of Composio's catalog (2,000+ apps), so the whole list can be browsed, not just the top 48
      const cursor = str(body.cursor, 500);
      const list = await composio(
        `/toolkits?limit=48&sort_by=usage${q ? `&search=${encodeURIComponent(q)}` : ""}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`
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
      const authConfig = await authConfigFor(toolkit);
      const link = await composio("/connected_accounts/link", {
        method: "POST",
        body: JSON.stringify({ auth_config_id: authConfig, user_id: userId, callback_url: callback }),
      });
      if (!link?.redirect_url || !link?.connected_account_id) throw new Fail(502, "Composio did not return a sign-in link.", "composio_error");
      await db.from("integration_connections").upsert(
        { owner_id: userId, toolkit, connected_account_id: link.connected_account_id, status: "INITIATED", updated_at: new Date().toISOString() },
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

    case "owner.set_action": {
      const b = await ownBackend(userId, body.appId);
      const tool = str(body.tool, 120);
      if (!TOOL.test(tool)) throw new Fail(400, "Unknown action.");
      const access = ["anyone", "signed_in", "admins"].includes(String(body.access)) ? String(body.access) : "signed_in";
      const fixed = body.fixedArgs && typeof body.fixedArgs === "object" && !Array.isArray(body.fixedArgs) ? body.fixedArgs : {};
      if (JSON.stringify(fixed).length > 8000) throw new Fail(400, "Fixed values are too long.");
      const limit = Math.min(Math.max(Math.round(Number(body.hourlyLimit) || 30), 1), 1000);
      const info = await composio(`/tools/${tool}`);
      const toolkit = String(info?.toolkit?.slug ?? "").toLowerCase();
      if (!TOOLKIT.test(toolkit)) throw new Fail(400, "Composio did not recognise this action.");
      const { data: conn } = await db.from("integration_connections").select("status").eq("owner_id", userId).eq("toolkit", toolkit).maybeSingle();
      if (conn?.status !== "ACTIVE") throw new Fail(400, `Connect ${toolkit} first.`, "not_connected");
      const { error } = await db.from("app_actions").upsert(
        {
          app_id: b.id,
          tool_slug: tool,
          toolkit,
          access,
          fixed_args: fixed,
          hourly_limit: limit,
          description: String(info?.human_description || info?.description || "").slice(0, 1000),
          input_schema: info?.input_parameters ?? null,
        },
        { onConflict: "app_id,tool_slug" },
      );
      if (error) throw error;
      return { ok: true };
    }

    case "owner.remove_action": {
      const b = await ownBackend(userId, body.appId);
      await db.from("app_actions").delete().eq("app_id", b.id).eq("tool_slug", str(body.tool, 120));
      return { ok: true };
    }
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
    const body = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
    const action = typeof body.action === "string" ? body.action : "";

    if (action.startsWith("owner.")) return json(await ownerAction(await owner(req), action, body));

    const app = await appFor(req);
    if (action === "auth.signUp") return json(await signUp(app, body));
    if (action === "auth.signIn") return json(await signIn(app, body));
    const who = await visitor(req, app);
    switch (action) {
      case "auth.me":
        return json({ user: who ? publicUser(who) : null });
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
        return json(await dbAction(app, who, action, body));
      case "files.upload":
        return json(await upload(app, who, body));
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
