// Shared by every part of the lumen-app function: the database client, limits, errors, the data
// rules, and what a request tells about its caller.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { decodeBase64, encodeBase64 } from "jsr:@std/encoding@1/base64";
import { encodeHex } from "jsr:@std/encoding@1/hex";

export { decodeBase64, encodeBase64, encodeHex };

export const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
export const db = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
export const COMPOSIO_KEY = Deno.env.get("COMPOSIO_API_KEY") ?? "";
const COMPOSIO = "https://backend.composio.dev/api/v3.1";

export const LIMITS = {
  backendsPerUser: 200,
  recordsPerApp: 50_000,
  usersPerApp: 10_000,
  listMax: 100,
  fileBytes: 5 * 1024 * 1024,
  appFileBytes: 500 * 1024 * 1024,
  sessionDays: 30,
  failedSignIns: 5,
  lockMinutes: 15,
  bucketsPerApp: 20,
  productsPerApp: 200,
  ordersPerHour: 200,
  widgetsPerApp: 5,
  chatsPerHour: 300,
  messagesPerChat: 500,
  workflowsPerApp: 20,
  workflowRunsPerHour: 300,
  mcpServersPerApp: 10,
};

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-lumen-app, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

export class Fail extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

export type Body = Record<string, unknown>;

export const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
export const uuid = (v: unknown, what = "id") => {
  if (!isUuid(v)) throw new Fail(400, `Missing or invalid ${what}.`);
  return v;
};
export const uuids = (v: unknown, max = 200) => {
  if (!Array.isArray(v) || !v.length || v.length > max || !v.every(isUuid)) throw new Fail(400, `Choose between 1 and ${max} items.`);
  return v as string[];
};
export const object = (v: unknown): Body => (v && typeof v === "object" && !Array.isArray(v) ? (v as Body) : {});
export const clamp = (v: unknown, fallback: number, min: number, max: number) => {
  const n = Math.round(Number(v));
  return Math.min(Math.max(Number.isFinite(n) ? n : fallback, min), max);
};
export function need(cond: boolean, message: string, status = 403, code = "forbidden") {
  if (!cond) throw new Fail(status, message, code);
}

/** The rows of an answer, or the error it came with */
export function ok<T>(res: { data: T; error: unknown }): T {
  if (res.error) throw res.error;
  return res.data;
}
export async function rpc<T = any>(name: string, args: Body): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data as T;
}
export async function countOf(q: PromiseLike<{ count: number | null; error: unknown }>): Promise<number> {
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

export const hourAgo = () => new Date(Date.now() - 3600_000).toISOString();

/** Work that may finish after the answer was sent */
export function later(work: Promise<unknown>) {
  const done = work.catch((e) => console.error("[lumen-app] background:", e instanceof Error ? e.message : e));
  (globalThis as any).EdgeRuntime?.waitUntil?.(done);
  return done;
}

export const sha256 = async (text: string) => encodeHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
export const randomHex = (bytes: number) => encodeHex(crypto.getRandomValues(new Uint8Array(bytes)));

/** A key only this function can make, for things it hands out and checks again later */
export async function signature(text: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SERVICE_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return encodeHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text))));
}
export function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------- apps

export interface AuthSettings {
  email: boolean;
  signups: boolean;
  guests: boolean;
  minPassword: number;
  siteUrl: string;
  redirects: string[];
}
export type Mode = "test" | "live";
export type Provider = "stripe" | "razorpay";
export interface Settings {
  auth?: Partial<AuthSettings>;
  uploadBytes?: number;
  payments?: { enabled?: boolean; mode?: Mode; provider?: Provider };
}
export interface App {
  id: string;
  owner_id: string;
  name: string;
  public_key: string;
  settings: Settings;
  paused_at: string | null;
  created_at: string;
}
export interface AppUser {
  id: string;
  email: string | null;
  name: string | null;
  is_admin: boolean;
  is_guest: boolean;
}

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const authSettings = (app: App): AuthSettings => {
  const a = object(app.settings?.auth) as Partial<AuthSettings>;
  return {
    email: a.email !== false,
    signups: a.signups !== false,
    guests: a.guests === true,
    minPassword: clamp(a.minPassword, 8, 8, 64),
    siteUrl: typeof a.siteUrl === "string" ? a.siteUrl : "",
    redirects: Array.isArray(a.redirects) ? a.redirects.filter((x) => typeof x === "string") : [],
  };
};
export const uploadLimit = (app: App) => clamp(app.settings?.uploadBytes, LIMITS.fileBytes, 1024, LIMITS.fileBytes);

/** Changes some of an app's settings and keeps the others */
export async function saveSettings(app: App, change: Settings) {
  const settings = { ...object(app.settings), ...change };
  ok(await db.from("app_backends").update({ settings }).eq("id", app.id).select("id"));
  app.settings = settings;
}

// ---------------------------------------------------------------- data rules
//
//   comments, todos …  anyone reads and adds; the author (signed in) edits and deletes their own
//   private_…          signed-in visitors only; each sees and changes only their own records
//   inbox_…            anyone adds (forms, orders, sign-ups); only app admins read them
//   admin_…            anyone reads; only app admins add, edit and delete (products, posts, menus)
//   App admins can read and change everything. The owner marks admins in AI Studio (More, Cloud, Users).

export type Kind = "shared" | "private" | "inbox" | "admin";
const COLLECTION = /^[a-z][a-z0-9_]{0,47}$/;
export function kindOf(collection: unknown): { name: string; kind: Kind } {
  if (typeof collection !== "string" || !COLLECTION.test(collection)) {
    throw new Fail(400, "Collection names use lowercase letters, numbers and _ (like \"tasks\" or \"inbox_messages\").", "bad_collection");
  }
  const kind: Kind = collection.startsWith("private_") ? "private" : collection.startsWith("inbox_") ? "inbox" : collection.startsWith("admin_") ? "admin" : "shared";
  return { name: collection, kind };
}

const RESERVED = new Set(["id", "created_at", "updated_at", "created_by"]);
export function cleanData(data: unknown) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Fail(400, "Records must be objects.", "bad_data");
  const out: Body = {};
  for (const [k, v] of Object.entries(data as Body)) if (!RESERVED.has(k)) out[k] = v;
  if (JSON.stringify(out).length > 100_000) throw new Fail(413, "This record is too large (100 KB at most).", "too_large");
  return out;
}

export type RecordRow = { id: string; data: Body; created_at: string; updated_at: string; created_by: string | null };
export const flat = (r: RecordRow) => ({
  ...r.data,
  id: r.id,
  created_at: r.created_at,
  updated_at: r.updated_at,
  created_by: r.created_by,
});

// ---------------------------------------------------------------- what a request tells about its caller

// Where AI Studio runs previews; everything else is the published site
const PREVIEW_HOST = /(^|\.)(e2b\.app|e2b\.dev|vercel\.run|localhost)$|^(127\.0\.0\.1|\[::1\])$/i;
export const isPreviewHost = (host: string) => PREVIEW_HOST.test(host);
export type Source = "site" | "preview";

export function sourceOf(req: Request): Source | null {
  try {
    const origin = new URL(req.headers.get("origin") ?? "");
    if (!/^https?:$/.test(origin.protocol)) return null;
    return isPreviewHost(origin.hostname) ? "preview" : "site";
  } catch {
    return null;
  }
}

export interface Place {
  country: string | null;
  region: string | null;
  city: string | null;
  ip: string | null;
  agent: string;
}

/** Keeps the network part of an address and drops the part that points at one person */
export function maskIp(address: string): string | null {
  const ip = address.trim().replace(/^::ffff:/i, "");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip.replace(/\.\d+$/, ".x");
  if (ip.includes(":")) {
    const head = ip.split("::")[0].split(":").filter(Boolean).slice(0, 3);
    if (head.length && head.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return `${head.join(":").toLowerCase()}::x`;
  }
  return null;
}

export const countryCode = (v: unknown) => {
  const c = str(v, 2).toUpperCase();
  return /^[A-Z]{2}$/.test(c) && c !== "XX" ? c : null;
};

export const placeOf = (req: Request): Place => ({
  country: countryCode(req.headers.get("cf-ipcountry")),
  region: null,
  city: null,
  ip: maskIp(req.headers.get("cf-connecting-ip") ?? req.headers.get("x-real-ip") ?? ""),
  agent: (req.headers.get("user-agent") ?? "").slice(0, 400),
});

/** A range of days in the owner's time zone */
export function period(body: Body) {
  const day = (v: unknown) => {
    const s = str(v, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : "";
  };
  const from = day(body.from);
  const to = day(body.to);
  if (!from || !to || from > to) throw new Fail(400, "Choose a start and an end day.");
  if ((Date.parse(to) - Date.parse(from)) / 86400_000 > 400) throw new Fail(400, "Choose 400 days at most.");
  let tz = str(body.tz, 60);
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz || "UTC" });
  } catch {
    tz = "";
  }
  return { p_from: from, p_to: to, p_tz: tz || "UTC" };
}

export function paging(body: Body, most = 100) {
  const size = clamp(body.size, 25, 1, most);
  const page = clamp(body.page, 1, 1, 100_000);
  return { size, page, from: (page - 1) * size };
}

// ---------------------------------------------------------------- calls to other services

/** Fetches a public https address: no private networks, no redirects to somewhere else, and not for long */
export async function publicFetch(address: string, init: RequestInit = {}, ms = 10_000): Promise<Response> {
  const url = publicUrl(address);
  try {
    const found = (await Promise.all((["A", "AAAA"] as const).map((t) => (Deno as any).resolveDns(url.hostname, t).catch(() => [])))).flat() as string[];
    if (found.some(isPrivateIp)) throw new Fail(400, "This address is inside a private network.", "bad_url");
  } catch (e) {
    if (e instanceof Fail) throw e;
    // Looking up names isn't possible here: the name check in publicUrl still applies
  }
  return await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(ms) });
}

export function publicUrl(address: string): URL {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new Fail(400, "Enter a full address that starts with https://", "bad_url");
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password) throw new Fail(400, "Enter a full address that starts with https://", "bad_url");
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.startsWith("[") || /(^|\.)(localhost|local|internal|lan|home|arpa)$/.test(host)) {
    throw new Fail(400, "Use a public web address, not a local one.", "bad_url");
  }
  return url;
}

function isPrivateIp(ip: string) {
  const v4 = ip.replace(/^::ffff:/i, "");
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) {
    const [a, b] = v4.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19));
  }
  return /^(::1?$|f[cd]|fe[89ab])/i.test(ip);
}

export async function composio(path: string, init: RequestInit = {}) {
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

export const TOOLKIT = /^[a-z0-9_-]{1,64}$/;
export const TOOL = /^[A-Z0-9_]{2,120}$/;

/** The owner's connected account for an app like Gmail, or null when it isn't connected */
export async function connectionOf(ownerId: string, toolkit: string) {
  const row = ok(await db.from("integration_connections").select("connected_account_id, status, categories").eq("owner_id", ownerId).eq("toolkit", toolkit).maybeSingle());
  if (!row || row.status !== "ACTIVE") return null;
  return (await inPlan(ownerId, toolkit, row.categories ?? [])) ? (row.connected_account_id as string) : null;
}

/** Whether the owner's plan includes a connector, by its name or its categories (plan_connector_ok in the database) */
export const inPlan = (ownerId: string, name: string, categories: string[] = []) =>
  rpc<boolean>("plan_connector_ok", { p_owner: ownerId, p_slug: name, p_categories: categories });

/** Stops here when an admin turned this off for the account, or its limit is reached (account_refusal in the database) */
export async function included(ownerId: string, what: string) {
  const why = await rpc<string | null>("account_refusal", { p_user: ownerId, p_what: what });
  if (why) throw new Fail(403, why, "not_included");
}

/** Stops here when the owner may not connect this app, saying whether their account or their plan leaves it out */
export async function needConnector(ownerId: string, name: string, categories: string[] = []) {
  if (await inPlan(ownerId, name, categories)) return;
  await included(ownerId, name === "github" ? "github" : "connectors");
  await included(ownerId, "all_connectors");
  throw new Fail(402, "Upgrade to Pro to use this connector.", "plan_upgrade");
}

/** Runs one tool on the owner's connected account */
export async function runTool(ownerId: string, account: string, tool: string, args: Body) {
  const out = await composio(`/tools/execute/${tool}`, {
    method: "POST",
    body: JSON.stringify({ user_id: ownerId, connected_account_id: account, arguments: args }),
  });
  return { successful: !!out?.successful, data: out?.data ?? null, error: (out?.error ?? null) as string | null };
}

export type RunStatus = "succeeded" | "not_completed" | "failed" | "blocked";
/** Notes that an action ran: which one, how it went and how long it took. Never what was sent. */
export async function logRun(appId: string, toolkit: string | null, tool: string, status: RunStatus, startedAt: number | null) {
  await db.from("app_action_runs").insert({
    app_id: appId,
    tool_slug: tool,
    toolkit,
    ok: status === "succeeded",
    status,
    duration_ms: startedAt === null ? null : Math.max(0, Math.round(Date.now() - startedAt)),
  });
}

// ---------------------------------------------------------------- keys an owner saved

export async function saveSecret(appId: string, name: string, value: string, publicValue: string | null = null) {
  const hint = value.length > 12 ? `…${value.slice(-4)}` : "saved";
  await rpc("app_secret_set", { p_app: appId, p_name: name, p_secret: value, p_hint: hint, p_public: publicValue });
}
export const readSecret = (appId: string, name: string) => rpc<string | null>("app_secret_get", { p_app: appId, p_name: name });
export async function removeSecret(appId: string, name: string) {
  ok(await db.from("app_secrets").delete().eq("app_id", appId).eq("name", name).select("name"));
}
