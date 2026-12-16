// Lumen Cloud: publishes apps built in Lumen, manages their custom domains and connector secrets.
//
// Runs centrally on Supabase because Lumen itself runs on each person's computer: the hosting
// token can't live there. Secrets (set by the platform owner, never in code):
//   VERCEL_TOKEN    - access token for the hosting team
//   VERCEL_TEAM_ID  - the team that owns published sites (optional for a personal account)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { decodeBase64 } from "jsr:@std/encoding@1/base64";
import { encodeHex } from "jsr:@std/encoding@1/hex";

const API = "https://api.vercel.com";
const TOKEN = Deno.env.get("VERCEL_TOKEN") ?? "";
const TEAM = Deno.env.get("VERCEL_TEAM_ID") ?? "";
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
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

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

// ---- Hosting API ----
async function host(path: string, init: RequestInit & { raw?: boolean } = {}) {
  const url = new URL(API + path);
  if (TEAM) url.searchParams.set("teamId", TEAM);
  const headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}` };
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
    if (res.status === 401) throw new Fail(502, "The hosting token is invalid or expired. The platform owner needs to replace VERCEL_TOKEN.", "host_auth");
    if (res.status === 402) throw new Fail(502, "The hosting account needs a payment method or a plan upgrade.", "host_billing");
    if (res.status === 429) throw new Fail(429, "The hosting provider is rate-limiting requests. Try again in a minute.", "host_rate");
    throw new Fail(res.status === 404 ? 404 : 400, msg, body?.error?.code);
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

async function caller(req: Request) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) throw new Fail(401, "Sign in to use Studio Cloud.");
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data.user) throw new Fail(401, "Your session has ended. Sign in again.");
  const { data: profile } = await db
    .from("profiles")
    .select("id, status, active_session_id")
    .eq("id", data.user.id)
    .maybeSingle();
  if (!profile) throw new Fail(403, "Account not found.");
  if (profile.status !== "approved") throw new Fail(403, "Your account isn't approved for Studio Cloud.");
  const sid = claims(jwt).session_id;
  if (profile.active_session_id && sid && profile.active_session_id !== sid) {
    throw new Fail(401, "You signed in on another device. Sign in again to continue here.", "session_replaced");
  }
  return data.user.id as string;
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

async function createSite(userId: string, rawName: unknown) {
  const name = String(rawName ?? "").trim().slice(0, 80) || "My AI Studio app";
  const { count } = await db.from("sites").select("id", { count: "exact", head: true }).eq("owner_id", userId);
  if ((count ?? 0) >= LIMITS.sitesPerUser) throw new Fail(400, `You can have up to ${LIMITS.sitesPerUser} sites. Delete one to add another.`);
  const suffix = encodeHex(crypto.getRandomValues(new Uint8Array(3)));
  const slug = `${slugify(name)}-${suffix}`;
  const project = await host("/v11/projects", {
    method: "POST",
    body: JSON.stringify({ name: slug, framework: "vite", ssoProtection: null }),
  });
  const { data, error } = await db
    .from("sites")
    .insert({ owner_id: userId, name, slug, hosting_project_id: project.id })
    .select("*")
    .single();
  if (error) {
    await host(`/v9/projects/${project.id}`, { method: "DELETE" }).catch(() => {});
    throw new Fail(500, "Could not save the site.");
  }
  return data;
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

async function uploadAll(files: { file: string; bytes: Uint8Array; sha: string }[]) {
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const f = files[next++];
      await host("/v2/files", {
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

  const site = body.siteId ? await ownSite(userId, body.siteId) : await createSite(userId, body.name);
  if (body.name && typeof body.name === "string" && body.name.trim() && body.name.trim() !== site.name) {
    await db.from("sites").update({ name: body.name.trim().slice(0, 80) }).eq("id", site.id);
  }

  await uploadAll(files);
  const dep = await host("/v13/deployments?skipAutoDetectionConfirmation=1", {
    method: "POST",
    body: JSON.stringify({
      name: site.slug,
      project: site.hosting_project_id,
      target: "production",
      files: files.map((f) => ({ file: f.file, sha: f.sha, size: f.bytes.length })),
      projectSettings: { framework: "vite" },
    }),
  });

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

  return { siteId: site.id, deploymentId: dep.id, slug: site.slug };
}

async function buildLog(depId: string) {
  try {
    const events = await host(`/v3/deployments/${depId}/events?builds=1&limit=-1`);
    const list: any[] = Array.isArray(events) ? events : events?.events ?? [];
    const lines = list
      .map((e) => String(e?.payload?.text ?? e?.text ?? ""))
      .filter((t) => t.trim())
      .slice(-25);
    return lines.join("\n").slice(-4000);
  } catch {
    return "";
  }
}

async function deploymentStatus(userId: string, body: any) {
  const site = await ownSite(userId, body.siteId);
  const depId = site.last_deployment_id;
  if (!depId) return { state: site.status, url: site.production_url };
  const d = await host(`/v13/deployments/${depId}`);
  const rs = String(d.readyState ?? d.status ?? "");
  const now = new Date().toISOString();

  if (rs === "READY" && d.aliasAssigned) {
    const alias: string | undefined = (d.alias ?? []).find((a: string) => a.endsWith(".vercel.app"));
    const url = alias ? `https://${alias}` : site.production_url ?? `https://${d.url}`;
    if (site.status !== "live" || site.production_url !== url) {
      await db.from("sites").update({ status: "live", production_url: url, last_deployed_at: now, last_error: null, updated_at: now }).eq("id", site.id);
      await db.from("site_deployments").update({ state: "ready", url, finished_at: now }).eq("hosting_deployment_id", depId);
    }
    return { state: "live", url, readyState: rs };
  }
  if (rs === "ERROR" || rs === "CANCELED") {
    let error = site.last_error as string | null;
    if (site.status !== "error") {
      error = (await buildLog(depId)) || d.errorMessage || "The build failed.";
      await db.from("sites").update({ status: "error", last_error: error, updated_at: now }).eq("id", site.id);
      await db
        .from("site_deployments")
        .update({ state: rs === "ERROR" ? "error" : "canceled", error, finished_at: now })
        .eq("hosting_deployment_id", depId);
    }
    return { state: "error", error, url: site.production_url, readyState: rs };
  }
  return { state: "building", readyState: rs || "QUEUED", url: site.production_url };
}

// ---- Domains ----
const DOMAIN = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function cleanDomain(v: unknown) {
  const d = String(v ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/\.$/, "");
  if (!DOMAIN.test(d)) throw new Fail(400, "Enter a domain like example.com or app.example.com.");
  if (/\.(vercel\.app|vercel\.dev|now\.sh)$/.test(d)) throw new Fail(400, "That address belongs to the hosting provider. Use a domain you own.");
  return d;
}

async function refreshDomain(site: any, domain: string) {
  const pid = site.hosting_project_id;
  let info: any = await host(`/v9/projects/${pid}/domains/${domain}`);
  if (!info.verified) {
    try {
      info = await host(`/v9/projects/${pid}/domains/${domain}/verify`, { method: "POST" });
    } catch {
      /* still waiting for the TXT record */
    }
  }
  const cfg: any = await host(`/v6/domains/${domain}/config?projectIdOrName=${encodeURIComponent(pid)}`).catch(() => ({}));
  const apex: string = info.apexName || domain;
  const isApex = apex === domain;
  const records: { type: string; name: string; value: string; purpose: string }[] = [];
  if (isApex) {
    const ip = (cfg.recommendedIPv4 ?? []).find((r: any) => r.rank === 1)?.value?.[0] ?? "76.76.21.21";
    records.push({ type: "A", name: "@", value: ip, purpose: "Points your domain to the site" });
    const cname = (cfg.recommendedCNAME ?? []).find((r: any) => r.rank === 1)?.value ?? "cname.vercel-dns.com";
    records.push({ type: "CNAME", name: "www", value: String(cname).replace(/\.$/, ""), purpose: "Sends www to your domain" });
  } else {
    const cname = (cfg.recommendedCNAME ?? []).find((r: any) => r.rank === 1)?.value ?? "cname.vercel-dns.com";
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
  const site = await ownSite(userId, body.siteId);
  if (site.status !== "live" && !site.production_url) throw new Fail(400, "Publish the site first, then connect a domain.");
  const domain = cleanDomain(body.domain);
  const { count } = await db.from("site_domains").select("id", { count: "exact", head: true }).eq("site_id", site.id);
  if ((count ?? 0) >= LIMITS.domainsPerSite) throw new Fail(400, `A site can have up to ${LIMITS.domainsPerSite} domains.`);
  const { data: taken } = await db.from("site_domains").select("site_id").eq("domain", domain).maybeSingle();
  if (taken) throw new Fail(409, taken.site_id === site.id ? "This domain is already connected." : "This domain is connected to another site.");

  const added = await host(`/v10/projects/${site.hosting_project_id}/domains`, {
    method: "POST",
    body: JSON.stringify({ name: domain }),
  });
  const { error } = await db.from("site_domains").insert({ site_id: site.id, domain, verified: !!added.verified });
  if (error) throw new Fail(500, "Could not save the domain.");
  if ((added.apexName || domain) === domain) {
    // Also serve www.<domain>, redirecting to the main domain
    await host(`/v10/projects/${site.hosting_project_id}/domains`, {
      method: "POST",
      body: JSON.stringify({ name: `www.${domain}`, redirect: domain, redirectStatusCode: 308 }),
    }).catch(() => {});
  }
  return refreshDomain(site, domain);
}

async function checkDomain(userId: string, body: any) {
  const site = await ownSite(userId, body.siteId);
  const domain = cleanDomain(body.domain);
  const { data } = await db.from("site_domains").select("id").eq("site_id", site.id).eq("domain", domain).maybeSingle();
  if (!data) throw new Fail(404, "Domain not found.");
  return refreshDomain(site, domain);
}

async function removeDomain(userId: string, body: any) {
  const site = await ownSite(userId, body.siteId);
  const domain = cleanDomain(body.domain);
  for (const d of [domain, `www.${domain}`]) {
    await host(`/v9/projects/${site.hosting_project_id}/domains/${d}`, { method: "DELETE" }).catch((e) => {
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
    const res = await host(`/v10/projects/${site.hosting_project_id}/env?upsert=true`, {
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
  const list = await host(`/v10/projects/${site.hosting_project_id}/env`);
  for (const e of list?.envs ?? []) {
    if (keys.has(e.key)) await host(`/v9/projects/${site.hosting_project_id}/env/${e.id}`, { method: "DELETE" }).catch(() => {});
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
  const list = await host(`/v10/projects/${site.hosting_project_id}/env`);
  for (const e of list?.envs ?? []) {
    if (e.key !== key) continue;
    await host(`/v9/projects/${site.hosting_project_id}/env/${e.id}`, { method: "DELETE" }).catch((err) => {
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
  if (site.hosting_project_id) {
    await host(`/v9/projects/${site.hosting_project_id}`, { method: "DELETE" }).catch((e) => {
      if (!(e instanceof Fail && e.status === 404)) throw e;
    });
  }
  await db.from("sites").delete().eq("id", site.id);
  return { deleted: site.id };
}

// ---- Router ----
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const userId = await caller(req);
    if (body.action === "status") return json({ configured: !!TOKEN, limits: LIMITS });
    if (!TOKEN) {
      throw new Fail(503, "Studio Cloud hosting isn't set up yet. The platform owner needs to add the hosting token.", "not_configured");
    }
    switch (body.action) {
      case "create_site":
        return json(await createSite(userId, body.name));
      case "publish":
        return json(await publish(userId, body));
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
    if (e instanceof Fail) return json({ error: e.message, code: e.code }, e.status);
    console.error(e);
    return json({ error: "Something went wrong in Studio Cloud." }, 500);
  }
});
