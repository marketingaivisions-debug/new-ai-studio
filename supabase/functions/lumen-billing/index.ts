// AI Studio billing: people pay for a plan or for extra tokens with Razorpay (supabase/migrations/20261225100000_plans.sql).
//
//   checkout          - makes a Razorpay subscription (a plan) or order (extra tokens) and returns what the pay window needs
//   confirm           - after the pay window closes: checks Razorpay's signature, asks Razorpay itself, then notes the payment
//   refresh           - looks at this person's subscription and unfinished orders again, in case a message was missed
//   cancel            - the plan won't renew; it stays until the time that was paid for
//   save_details      - the name, address and GST number for a person's invoices
//   admin_save_keys / admin_remove_keys - the Razorpay account that takes the money (Super Admins)
//   anything with an x-razorpay-signature header - a webhook from Razorpay
//
// Nothing a browser or a webhook says about money is believed: every payment is looked up at Razorpay with our own key
// before it counts, and prices come from the database. The keys are in Vault and are never sent back to a browser.
// Card and bank details are typed in Razorpay's own window and never reach AI Studio.
//
// Deployed with verify_jwt off, because Razorpay's webhooks carry no sign-in; every other call checks the caller here.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { encodeHex } from "jsr:@std/encoding@1/hex";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const RAZORPAY = Deno.env.get("RAZORPAY_API_URL") ?? "https://api.razorpay.com/v1";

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

/** How Razorpay repeats each period, and how often: ten years, unless it is cancelled */
const PERIODS: Record<string, { period: string; interval: number; times: number; every: string }> = {
  month: { period: "monthly", interval: 1, times: 120, every: "every month" },
  quarter: { period: "monthly", interval: 3, times: 40, every: "every 3 months" },
  half: { period: "monthly", interval: 6, times: 20, every: "every 6 months" },
  year: { period: "yearly", interval: 1, times: 10, every: "every year" },
};

type Body = Record<string, unknown>;
type Keys = { key_id: string | null; secret: string | null; webhook: string | null };
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Runs a database function; what it refuses is said in its own words */
async function rpc<T = any>(name: string, args: Body = {}): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (!error) return data as T;
  if (error.code === "22023") throw new Fail(400, error.message);
  if (error.code === "42501") throw new Fail(403, error.message);
  console.error(`[billing] ${name}:`, error.message);
  throw new Fail(500, "Something went wrong. Try again in a moment.");
}
async function rows<T = any>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q;
  if (error) {
    console.error("[billing] database:", error.message);
    throw new Fail(500, "Something went wrong. Try again in a moment.");
  }
  return data as T;
}

// ---------------------------------------------------------------- Razorpay

async function keys(): Promise<Keys & { key_id: string; secret: string }> {
  const k = await rpc<Keys>("billing_keys");
  if (!k?.key_id || !k.secret) throw new Fail(503, "Payments aren't set up yet. Contact our team.", "payments_off");
  return k as Keys & { key_id: string; secret: string };
}

async function razorpay(k: { key_id: string; secret: string }, path: string, body?: unknown) {
  let res: Response;
  try {
    res = await fetch(`${RAZORPAY}${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Basic ${btoa(`${k.key_id}:${k.secret}`)}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Fail(502, "Razorpay didn't answer. Try again in a minute.", "provider_down");
  }
  const out = await res.json().catch(() => ({}));
  if (res.ok) return out;
  const said = String(out?.error?.description ?? "").slice(0, 300);
  console.error(`[billing] Razorpay ${path.split("?")[0]} answered ${res.status}: ${said}`);
  if (res.status === 401) throw new Fail(502, "Razorpay refused the key. An admin should check it.", "bad_key");
  throw new Fail(res.status >= 500 ? 502 : 400, said ? `Razorpay: ${said}` : `Razorpay answered with an error (${res.status}).`, "provider_error");
}

async function signedWith(secret: string, text: string, signature: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const want = encodeHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text))));
  if (want.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

const cancelNow = (k: Keys & { key_id: string; secret: string }, id: string) =>
  razorpay(k, `/subscriptions/${id}/cancel`, { cancel_at_cycle_end: false }).catch((e) => console.error(`[billing] could not cancel ${id}:`, (e as Error).message));

/** Asks Razorpay about a subscription and notes every payment it took. True once it is paid. */
async function syncSubscription(k: Keys & { key_id: string; secret: string }, id: string): Promise<boolean> {
  const sub = await razorpay(k, `/subscriptions/${id}`);
  let paid = false;
  // After a failed renewal the dates already belong to the unpaid period, so only a paid-up subscription counts
  if (["active", "completed", "cancelled"].includes(sub?.status) && Number(sub.current_end) > 0) {
    const list = await razorpay(k, `/invoices?subscription_id=${id}&count=50`);
    const payments = ((list?.items ?? []) as any[])
      .filter((i) => i?.status === "paid" && typeof i.payment_id === "string")
      .sort((a, b) => Number(a.paid_at ?? a.created_at) - Number(b.paid_at ?? b.created_at))
      .map((i) => i.payment_id as string);
    const until = new Date(Number(sub.current_end) * 1000).toISOString();
    for (const payment of payments) {
      const r = await rpc<{ known: boolean; stale?: boolean; replaces?: string | null }>("billing_plan_paid", { p_subscription: id, p_payment: payment, p_until: until });
      if (!r.known) return false;
      paid = true;
      // The plan it takes the place of must not be charged again; nor an old one that still is
      if (r.replaces) await cancelNow(k, r.replaces);
      if (r.stale && sub.status === "active") {
        await cancelNow(k, id);
        break;
      }
    }
  }
  if (["cancelled", "completed", "expired"].includes(sub?.status)) await rpc("billing_plan_cancelled", { p_subscription: id, p_by_person: false });
  return paid;
}

/** Asks Razorpay whether an order for extra tokens was paid, and adds the tokens once */
async function syncOrder(k: Keys & { key_id: string; secret: string }, order: { order_id: string; amount: number }): Promise<boolean> {
  const list = await razorpay(k, `/orders/${order.order_id}/payments`);
  for (const p of (list?.items ?? []) as any[]) {
    if (Number(p?.amount) !== order.amount || p?.currency !== "INR") continue;
    let status = p.status;
    if (status === "authorized") status = (await razorpay(k, `/payments/${p.id}/capture`, { amount: order.amount, currency: "INR" }))?.status;
    if (status === "captured") {
      await rpc("billing_tokens_paid", { p_order: order.order_id, p_payment: p.id });
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------- who is asking

function claims(jwt: string): Record<string, unknown> {
  try {
    const part = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(part + "=".repeat((4 - (part.length % 4)) % 4)));
  } catch {
    return {};
  }
}

type Who = { id: string; email: string; name: string };
async function caller(req: Request): Promise<Who> {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) throw new Fail(401, "Sign in to continue.");
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data.user) throw new Fail(401, "Your session has ended. Sign in again.");
  const { data: profile } = await db.from("profiles").select("id, email, full_name, status, active_session_id").eq("id", data.user.id).maybeSingle();
  if (!profile || profile.status !== "approved") throw new Fail(403, "Your account can't do this.");
  const sid = claims(jwt).session_id;
  if (profile.active_session_id !== sid) {
    // An admin inside a customer's account ("Switch to account") must not spend the customer's money
    const { data: visit } = await db.rpc("guest_log", { p_session: sid, p_what: null });
    if (visit === true) throw new Fail(403, "Only the customer can do this. To give them a plan or tokens, go back to admin and open Plans & payments.", "visit");
    throw new Fail(401, "You signed in on another device. Sign in again to continue here.", "session_replaced");
  }
  return { id: profile.id, email: profile.email, name: profile.full_name ?? "" };
}

// ---------------------------------------------------------------- actions

async function checkout(who: Who, body: Body) {
  const kind = body.kind === "tokens" ? "tokens" : "plan";
  const period = str(body.period, 10) in PERIODS ? str(body.period, 10) : "month";
  const every = PERIODS[period];
  const quote = await rpc<{ amount: number; plan?: string; name?: string; tokens?: number }>("billing_quote", {
    p_user: who.id,
    p_kind: kind,
    p_plan: str(body.plan, 40) || null,
    p_period: period,
    p_millions: Number.isInteger(body.millions) ? body.millions : null,
  });
  const k = await keys();
  const test = k.key_id.startsWith("rzp_test_");
  const recent = await rows<unknown[]>(db.from("billing_payments").select("id").eq("user_id", who.id).gte("created_at", new Date(Date.now() - 3600_000).toISOString()).limit(20));
  if (recent.length >= 20) throw new Fail(429, "Too many tries. Wait an hour, then try again.");
  const base = { key: k.key_id, amount: quote.amount, email: who.email, name: who.name, test };

  if (kind === "tokens") {
    const order = await razorpay(k, "/orders", { amount: quote.amount, currency: "INR", notes: { for: "AI Studio extra tokens", tokens: String(quote.tokens) } });
    await rows(db.from("billing_payments").insert({ user_id: who.id, kind, tokens: quote.tokens, amount: quote.amount, test, order_id: order.id }));
    return { ...base, order_id: order.id, description: `${Number(quote.tokens) / 1_000_000} million extra tokens` };
  }

  // Razorpay keeps its own copy of each plan at each price; a new price makes a new one, and old subscribers keep theirs
  const at = { key_id: k.key_id, plan_id: quote.plan, period, amount: quote.amount };
  const saved = await rows<{ razorpay_plan_id: string } | null>(db.from("billing_razorpay_plans").select("razorpay_plan_id").match(at).maybeSingle());
  let planId = saved?.razorpay_plan_id;
  if (!planId) {
    const made = await razorpay(k, "/plans", {
      period: every.period,
      interval: every.interval,
      item: { name: `AI Studio ${quote.name} (${every.every})`, amount: quote.amount, currency: "INR" },
    });
    planId = made.id as string;
    await rows(db.from("billing_razorpay_plans").upsert({ ...at, razorpay_plan_id: planId }));
  }
  const sub = await razorpay(k, "/subscriptions", { plan_id: planId, total_count: every.times, quantity: 1, customer_notify: true, notes: { for: "AI Studio plan" } });
  await rows(db.from("billing_payments").insert({ user_id: who.id, kind, plan_id: quote.plan, period, amount: quote.amount, test, subscription_id: sub.id }));
  return { ...base, subscription_id: sub.id, description: `${quote.name} plan, renews ${every.every}` };
}

async function confirm(who: Who, body: Body) {
  const payment = str(body.payment_id, 60);
  const signature = str(body.signature, 200);
  const order = str(body.order_id, 60);
  const sub = str(body.subscription_id, 60);
  if (!payment || !signature || !order === !sub) throw new Fail(400, "The payment details are incomplete.");
  const row = await rows<{ order_id: string; amount: number } | null>(
    db.from("billing_payments").select("order_id, amount").eq("user_id", who.id).eq(order ? "order_id" : "subscription_id", order || sub).order("created_at").limit(1).maybeSingle(),
  );
  if (!row) throw new Fail(404, "This payment was not found.");
  const k = await keys();
  // Razorpay signs "order|payment" for orders and "payment|subscription" for subscriptions
  if (!(await signedWith(k.secret, order ? `${order}|${payment}` : `${payment}|${sub}`, signature))) throw new Fail(400, "This payment could not be verified.", "bad_signature");
  // Razorpay can need a few seconds to finish the first charge
  for (let i = 0; i < 5; i++) {
    if (i) await pause(1500);
    if (order ? await syncOrder(k, row) : await syncSubscription(k, sub)) return { paid: true };
  }
  return { paid: false };
}

async function refresh(who: Who) {
  const k = await rpc<Keys>("billing_keys");
  if (!k?.key_id || !k.secret) return { ok: true };
  const ready = k as Keys & { key_id: string; secret: string };
  const since = new Date(Date.now() - 3 * 86400_000).toISOString();
  const [orders, plans, member] = await Promise.all([
    rows<{ order_id: string; amount: number }[]>(db.from("billing_payments").select("order_id, amount").eq("user_id", who.id).eq("kind", "tokens").eq("status", "created").gte("created_at", since).limit(5)),
    rows<{ subscription_id: string }[]>(db.from("billing_payments").select("subscription_id").eq("user_id", who.id).eq("kind", "plan").eq("status", "created").gte("created_at", since).limit(5)),
    rows<{ subscription_id: string | null; until: string | null } | null>(db.from("plan_members").select("subscription_id, until").eq("user_id", who.id).maybeSingle()),
  ]);
  const subs = new Set(plans.map((p) => p.subscription_id));
  // A renewal is due or late
  if (member?.subscription_id && member.until && Date.parse(member.until) < Date.now() + 86400_000) subs.add(member.subscription_id);
  // One that Razorpay no longer knows (other keys since) must not hide the others
  for (const id of subs) await syncSubscription(ready, id).catch(() => {});
  for (const o of orders) await syncOrder(ready, o).catch(() => {});
  return { ok: true };
}

async function cancel(who: Who) {
  const m = await rows<{ subscription_id: string | null; cancel_at_end: boolean } | null>(db.from("plan_members").select("subscription_id, cancel_at_end").eq("user_id", who.id).maybeSingle());
  if (!m?.subscription_id || m.cancel_at_end) throw new Fail(400, "There is no renewing plan to cancel.");
  await razorpay(await keys(), `/subscriptions/${m.subscription_id}/cancel`, { cancel_at_cycle_end: true });
  await rpc("billing_plan_cancelled", { p_subscription: m.subscription_id, p_by_person: true });
  return { ok: true };
}

/** The last character of a GST number is worked out from the first 14 (same as lib/gst.ts) */
function gstinOk(v: string) {
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v)) return false;
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const n = chars.indexOf(v[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(n / 36) + (n % 36);
  }
  return chars[(36 - (sum % 36)) % 36] === v[14];
}
const PLAIN = /^[\x20-\x7E\n]*$/;

async function saveDetails(who: Who, body: Body) {
  const name = str(body.name, 120);
  const address = str(body.address, 300).replace(/\r/g, "");
  const gstin = str(body.gstin, 20).toUpperCase().replace(/\s/g, "");
  const state = gstin ? gstin.slice(0, 2) : str(body.state, 2);
  if (!name && !address && !gstin) {
    await rows(db.from("billing_details").delete().eq("user_id", who.id));
    return { ok: true };
  }
  if (!name || !address) throw new Fail(400, "Enter the name and address for your invoices.");
  if (!PLAIN.test(name + address)) throw new Fail(400, "Write the name and address in English letters, as on your GST certificate.");
  if (gstin && !gstinOk(gstin)) throw new Fail(400, "This GST number isn't right. Check all 15 letters and digits.");
  if (!/^\d{2}$/.test(state)) throw new Fail(400, "Choose your state.");
  await rows(db.from("billing_details").upsert({ user_id: who.id, name, address, state, gstin: gstin || null, updated_at: new Date().toISOString() }));
  return { ok: true };
}

async function saveKeys(who: Who, body: Body) {
  const key_id = str(body.key_id, 80);
  const secret = str(body.key_secret, 200);
  const webhook = str(body.webhook_secret, 200);
  if (!/^rzp_(test|live)_[A-Za-z0-9]{6,40}$/.test(key_id)) throw new Fail(400, "The Key ID starts with rzp_live_ or rzp_test_. Copy all of it.");
  if (!secret) throw new Fail(400, "Enter the Key Secret.");
  await adminOnly(who);
  try {
    await razorpay({ key_id, secret }, "/payments?count=1");
  } catch (e) {
    if (e instanceof Fail && e.code === "bad_key") throw new Fail(400, "Razorpay refused these keys. Check that you copied both completely.");
    throw e;
  }
  await rpc("billing_set_keys", { p_actor: who.id, p_key_id: key_id, p_secret: secret, p_webhook: webhook });
  return { ok: true };
}

/** billing_set_keys checks this too; here, so nobody else can use AI Studio to try out keys */
async function adminOnly(who: Who) {
  const { data: p } = await db.from("profiles").select("role").eq("id", who.id).maybeSingle();
  const { data } = await db.from("role_permissions").select("permission").eq("role", p?.role ?? "").eq("permission", "settings.manage").maybeSingle();
  if (!data) throw new Fail(403, "Only a Super Admin can change the payment keys.");
}

async function webhook(raw: string, signature: string) {
  const k = await keys();
  if (!k.webhook) throw new Fail(503, "No webhook secret is saved.");
  if (!(await signedWith(k.webhook, raw, signature))) throw new Fail(400, "The signature is wrong.");
  const event = JSON.parse(raw);
  const sub = str(event?.payload?.subscription?.entity?.id, 60);
  const order = str(event?.payload?.payment?.entity?.order_id ?? event?.payload?.order?.entity?.id, 60);
  // The message only says where to look
  if (sub) {
    const mine = await rows<unknown[]>(db.from("billing_payments").select("id").eq("subscription_id", sub).limit(1));
    if (mine.length) await syncSubscription(k, sub);
  } else if (order) {
    const row = await rows<{ order_id: string; amount: number } | null>(db.from("billing_payments").select("order_id, amount").eq("order_id", order).neq("status", "paid").maybeSingle());
    if (row) await syncOrder(k, row);
  }
  return { ok: true };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const raw = await req.text();
    const signature = req.headers.get("x-razorpay-signature");
    if (signature) return json(await webhook(raw, signature));
    let body: Body = {};
    try {
      body = JSON.parse(raw) ?? {};
    } catch {
      /* no action below */
    }
    const who = await caller(req);
    switch (body.action) {
      case "checkout":
        return json(await checkout(who, body));
      case "confirm":
        return json(await confirm(who, body));
      case "refresh":
        return json(await refresh(who));
      case "cancel":
        return json(await cancel(who));
      case "save_details":
        return json(await saveDetails(who, body));
      case "admin_save_keys":
        return json(await saveKeys(who, body));
      case "admin_remove_keys":
        await rpc("billing_set_keys", { p_actor: who.id, p_key_id: null, p_secret: null, p_webhook: null });
        return json({ ok: true });
      default:
        throw new Fail(400, "Unknown action.");
    }
  } catch (e) {
    if (e instanceof Fail) return json({ error: e.message, code: e.code }, e.status);
    console.error("[billing]", e instanceof Error ? e.message : e);
    return json({ error: "Something went wrong. Try again in a moment." }, 500);
  }
});
