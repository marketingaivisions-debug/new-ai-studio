// AI Studio admin: account actions that need Supabase's admin API.
//
//   create_user    - add an account with a temporary password (approved, email verified)
//   set_password   - give someone a new temporary password (signs them out everywhere)
//   open_account   - "Switch to account": a sign-in to a customer's account for a Super Admin, for one visit
//   confirm_email  - mark someone's email as verified when the email never reached them
//
// The caller's session is verified here; then the database decides whether the caller's role
// may do this (admin_account_check) and writes the audit log (admin_account_finish). Both of
// those functions can only be run by this function's service role, never from a browser.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
import { createClient } from "jsr:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Same rules as the sign-up form (lib/auth/browser.ts PASSWORD_RULES).
function checkPassword(p: unknown): string {
  if (typeof p !== "string" || !p) throw new Fail(400, "Enter a temporary password.");
  if (p.length < 8 || p.length > 72 || !/[A-Z]/.test(p) || !/[a-z]/.test(p) || !/\d/.test(p) || !/[^A-Za-z0-9]/.test(p)) {
    throw new Fail(400, "The password needs at least 8 characters, with an uppercase letter, a lowercase letter, a number and a symbol.");
  }
  return p;
}

function claims(jwt: string): Record<string, unknown> {
  try {
    const part = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(part + "=".repeat((4 - (part.length % 4)) % 4)));
  } catch {
    return {};
  }
}

const bearer = (req: Request) => (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");

async function caller(req: Request) {
  const jwt = bearer(req);
  if (!jwt) throw new Fail(401, "Sign in to continue.");
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data.user) throw new Fail(401, "Your session has ended. Sign in again.");
  const { data: profile } = await db
    .from("profiles")
    .select("id, status, active_session_id")
    .eq("id", data.user.id)
    .maybeSingle();
  if (!profile || profile.status !== "approved") throw new Fail(403, "Your account can't do this.");
  const sid = claims(jwt).session_id;
  if (profile.active_session_id && sid && profile.active_session_id !== sid) {
    throw new Fail(401, "You signed in on another device. Sign in again to continue here.", "session_replaced");
  }
  return data.user.id as string;
}

async function check(actor: string, op: string, args: { target?: string; email?: string; role?: string; aiEmail?: string | null }) {
  const { error } = await db.rpc("admin_account_check", {
    p_actor: actor,
    p_op: op,
    p_target: args.target ?? null,
    p_email: args.email ?? null,
    p_role: args.role ?? "customer",
    p_ai_email: args.aiEmail ?? null,
  });
  if (error) throw new Fail(error.code === "42501" ? 403 : 400, error.message);
}

async function finish(actor: string, op: string, target: string, details: Record<string, unknown>) {
  const { error } = await db.rpc("admin_account_finish", { p_actor: actor, p_op: op, p_target: target, p_details: details });
  if (error) throw new Fail(500, error.message);
}

function targetId(body: Record<string, unknown>) {
  const id = String(body.user_id ?? "");
  if (!UUID.test(id)) throw new Fail(400, "Choose a user first.");
  return id;
}

async function createUser(actor: string, body: Record<string, unknown>) {
  const email = String(body.email ?? "").trim().toLowerCase();
  const fullName = String(body.full_name ?? "").trim().slice(0, 100);
  const role = String(body.role ?? "customer");
  const aiEmail = String(body.ai_email ?? "").trim().toLowerCase() || null;
  const mustChange = body.must_change_password !== false;
  if (!fullName) throw new Fail(400, "Enter their name.");
  const password = checkPassword(body.password);
  await check(actor, "create", { email, role, aiEmail });

  const { data, error } = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error || !data.user) {
    if (/already|registered|exists/i.test(error?.message ?? "")) {
      throw new Fail(409, "There is already an account with this email. Find it in User management to help them sign in.");
    }
    throw new Fail(400, error?.message ?? "The account could not be created.");
  }
  try {
    await finish(actor, "create", data.user.id, { full_name: fullName, role, must_change_password: mustChange, ai_email: aiEmail });
  } catch (e) {
    // Don't leave a half-made account behind.
    await db.auth.admin.deleteUser(data.user.id).catch(() => {});
    throw e;
  }
  return { user_id: data.user.id, email };
}

async function setPassword(actor: string, body: Record<string, unknown>) {
  const target = targetId(body);
  const password = checkPassword(body.password);
  const mustChange = body.must_change_password !== false;
  const confirmEmail = body.confirm_email === true;
  await check(actor, "set_password", { target });
  const { error } = await db.auth.admin.updateUserById(target, { password, ...(confirmEmail ? { email_confirm: true } : {}) });
  if (error) throw new Fail(400, error.message);
  await finish(actor, "set_password", target, { must_change_password: mustChange, confirmed_email: confirmEmail });
  return { ok: true };
}

async function confirmEmail(actor: string, body: Record<string, unknown>) {
  const target = targetId(body);
  await check(actor, "confirm_email", { target });
  const { error } = await db.auth.admin.updateUserById(target, { email_confirm: true });
  if (error) throw new Fail(400, error.message);
  await finish(actor, "confirm_email", target, {});
  return { ok: true };
}

// The admin gets their own sign-in to the account: no password is read, changed or sent, no email goes out and the
// customer stays signed in. The database opens the visit (guest_begin) and lets the sign-in work only while it lasts.
async function openAccount(actor: string, session: unknown, body: Record<string, unknown>) {
  const target = targetId(body);
  const refuse = (error: { code?: string; message: string }) => new Fail(error.code === "42501" ? 403 : 400, error.message);
  const { data: email, error: no } = await db.rpc("guest_check", { p_actor: actor, p_session: session, p_user: target });
  if (no) throw refuse(no);

  const { data: link, error: linkError } = await db.auth.admin.generateLink({ type: "magiclink", email });
  if (linkError || link.user?.id !== target) throw new Fail(500, "The account could not be opened. Try again.");
  const visitor = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: made, error: signInError } = await visitor.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
  if (signInError || !made.session) throw new Fail(500, "The account could not be opened. Try again.");
  const drop = () => db.auth.admin.signOut(made.session!.access_token, "local").catch(() => {});
  if (made.user?.id !== target) {
    await drop();
    throw new Fail(500, "The account could not be opened. Try again.");
  }
  const { data: visit, error } = await db.rpc("guest_begin", {
    p_actor: actor,
    p_session: session,
    p_user: target,
    p_customer_session: claims(made.session.access_token).session_id,
    p_reason: String(body.reason ?? "").slice(0, 300),
  });
  if (error) {
    await drop();
    throw refuse(error);
  }
  return { visit, session: { access_token: made.session.access_token, refresh_token: made.session.refresh_token } };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const actor = await caller(req);
    switch (body.action) {
      case "create_user":
        return json(await createUser(actor, body));
      case "set_password":
        return json(await setPassword(actor, body));
      case "open_account":
        return json(await openAccount(actor, claims(bearer(req)).session_id, body));
      case "confirm_email":
        return json(await confirmEmail(actor, body));
      default:
        throw new Fail(400, "Unknown action.");
    }
  } catch (e) {
    if (e instanceof Fail) return json({ error: e.message, code: e.code }, e.status);
    console.error(e);
    return json({ error: "Something went wrong. Try again." }, 500);
  }
});
