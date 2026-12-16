// Payments in built apps: the owner's products, checkout on Stripe or Razorpay with the owner's own
// keys, and orders. Prices always come from here, never from the app's code, so a visitor can't
// change what they pay. Card details never reach AI Studio: people pay on the provider's own page.

import {
  type App, type AppUser, type Body, EMAIL, Fail, LIMITS, type Mode, type Provider, type Source,
  authSettings, clamp, countOf, db, encodeBase64, hourAgo, isPreviewHost, ok, paging, readSecret, removeSecret, rpc, saveSecret, saveSettings, str, uuid,
} from "./core.ts";

/** Currencies both providers take with the same smallest unit; the number is how many of it make one */
const CURRENCIES: Record<string, number> = {
  USD: 100, EUR: 100, GBP: 100, INR: 100, AUD: 100, CAD: 100, SGD: 100, NZD: 100, AED: 100, SAR: 100, CHF: 100, SEK: 100, NOK: 100, DKK: 100,
  ZAR: 100, BRL: 100, MXN: 100, MYR: 100, THB: 100, PHP: 100, IDR: 100, HKD: 100, PLN: 100, TRY: 100, NGN: 100, KES: 100, LKR: 100, BDT: 100, JPY: 1,
};

type Product = { id: string; name: string; description: string | null; image_url: string | null; price_minor: number; currency: string; active: boolean; created_at: string };
type Order = {
  id: string; app_id: string; product_name: string; quantity: number; amount_minor: number; currency: string; provider: Provider; mode: Mode;
  status: "pending" | "paid" | "failed" | "expired"; provider_ref: string | null; customer_email: string | null; customer_name: string | null; created_at: string; paid_at: string | null;
};

const payments = (app: App) => {
  const p = app.settings?.payments ?? {};
  return {
    enabled: p.enabled === true,
    mode: (p.mode === "live" ? "live" : "test") as Mode,
    provider: (p.provider === "stripe" || p.provider === "razorpay" ? p.provider : null) as Provider | null,
  };
};
const keyName = (provider: Provider, mode: Mode) => `${provider}_${mode}`;

// ---------------------------------------------------------------- the providers

async function call(url: string, init: RequestInit, who: string) {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new Fail(502, `${who} didn't answer. Try again in a minute.`, "provider_down");
  }
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body;
  if (res.status === 401) throw new Fail(400, `${who} refused the key. Check that it is complete and still active.`, "bad_key");
  if (res.status === 403) throw new Fail(400, `This ${who} key isn't allowed to take payments. Use a key with access to checkout.`, "bad_key");
  const said = body?.error?.message ?? body?.error?.description;
  throw new Fail(res.status >= 500 ? 502 : 400, said ? `${who}: ${String(said).slice(0, 300)}` : `${who} answered with an error (${res.status}). Try again in a little while.`, "provider_error");
}

const stripe = (secret: string, path: string, form?: Record<string, string>) =>
  call(`https://api.stripe.com/v1${path}`, {
    method: form ? "POST" : "GET",
    headers: { Authorization: `Bearer ${secret}`, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
  }, "Stripe");

// Razorpay's secret is saved together with its key id, as "id:secret"
const razorpay = (pair: string, path: string, body?: unknown) =>
  call(`https://api.razorpay.com/v1${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Basic ${encodeBase64(new TextEncoder().encode(pair))}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  }, "Razorpay");

async function secretFor(app: App, provider: Provider, mode: Mode) {
  const secret = await readSecret(app.id, keyName(provider, mode));
  if (!secret) throw new Fail(503, "Payments aren't set up for this app yet.", "payments_off");
  return secret;
}

/** Asks the provider whether an order was paid and notes the answer */
async function refresh(app: App, order: Order): Promise<Order> {
  if (order.status !== "pending" || !order.provider_ref) return order;
  const secret = await readSecret(app.id, keyName(order.provider, order.mode));
  if (!secret) return order;
  let status: Order["status"] = "pending";
  let email = order.customer_email;
  let name = order.customer_name;
  if (order.provider === "stripe") {
    const s = await stripe(secret, `/checkout/sessions/${encodeURIComponent(order.provider_ref)}`);
    status = s?.payment_status === "paid" || s?.payment_status === "no_payment_required" ? "paid" : s?.status === "expired" ? "expired" : "pending";
    email = s?.customer_details?.email ?? email;
    name = s?.customer_details?.name ?? name;
  } else {
    const l = await razorpay(secret, `/payment_links/${encodeURIComponent(order.provider_ref)}`);
    status = l?.status === "paid" ? "paid" : l?.status === "expired" ? "expired" : l?.status === "cancelled" ? "failed" : "pending";
    email = l?.customer?.email || email;
    name = l?.customer?.name || name;
  }
  if (status === "pending") return order;
  const change = { status, customer_email: email ? String(email).slice(0, 254) : null, customer_name: name ? String(name).slice(0, 120) : null, paid_at: status === "paid" ? new Date().toISOString() : null };
  ok(await db.from("app_orders").update(change).eq("id", order.id).eq("status", "pending").select("id"));
  return { ...order, ...change };
}

// ---------------------------------------------------------------- where people return after paying

/** The addresses of the app's own published site: they are allowed without adding them by hand */
export async function siteOrigins(app: App): Promise<string[]> {
  const linked = ok(await db.from("projects").select("site_id").eq("backend_id", app.id).not("site_id", "is", null).limit(5)) as { site_id: string }[];
  const ids = [...new Set(linked.map((p) => p.site_id))];
  if (!ids.length) return [];
  const [sites, domains] = await Promise.all([
    db.from("sites").select("production_url").in("id", ids),
    db.from("site_domains").select("domain").in("site_id", ids),
  ]);
  const urls = [
    ...((sites.data ?? []) as { production_url: string | null }[]).map((s) => s.production_url),
    ...((domains.data ?? []) as { domain: string }[]).flatMap((d) => [`https://${d.domain}`, `https://www.${d.domain}`]),
  ];
  return [...new Set(urls.flatMap((u) => {
    try {
      return u ? [new URL(/^https?:/.test(u) ? u : `https://${u}`).origin] : [];
    } catch {
      return [];
    }
  }))];
}

/** Does an address fit one of the allowed ones? "https://shop.example.com/*" covers every page there. */
export function fits(address: URL, allowed: string) {
  try {
    const any = allowed.endsWith("*");
    const rule = new URL(any ? allowed.slice(0, -1) : allowed);
    if (rule.origin !== address.origin) return false;
    const path = rule.pathname.replace(/\/$/, "");
    return any || path === "" ? address.pathname.startsWith(path) : address.pathname.replace(/\/$/, "") === path;
  } catch {
    return false;
  }
}

async function returnAddress(app: App, req: Request, wanted: unknown, source: Source | null) {
  const s = authSettings(app);
  let url: URL | null = null;
  try {
    url = new URL(str(wanted, 1000) || req.headers.get("origin") || s.siteUrl);
  } catch {}
  if (url && /^https?:$/.test(url.protocol)) {
    if (isPreviewHost(url.hostname) && source === "preview") return url;
    const allowed = [...(s.siteUrl ? [s.siteUrl] : []), ...s.redirects];
    if (allowed.some((a) => fits(url!, a)) || (await siteOrigins(app)).includes(url.origin)) return url;
  }
  if (s.siteUrl) return new URL(s.siteUrl);
  throw new Fail(400, "This address isn't on the app's list of allowed addresses. Its owner can add it in AI Studio (More, Cloud, Users, Auth settings).", "bad_return");
}

// ---------------------------------------------------------------- visitors

const publicProduct = (p: Product) => ({ id: p.id, name: p.name, description: p.description, image: p.image_url, price: p.price_minor / (CURRENCIES[p.currency] ?? 100), currency: p.currency });
const publicOrder = (o: Order) => ({ id: o.id, status: o.status, product: o.product_name, quantity: o.quantity, amount: o.amount_minor / (CURRENCIES[o.currency] ?? 100), currency: o.currency, test: o.mode === "test" });

export async function paymentsAction(app: App, who: AppUser | null, req: Request, action: string, body: Body, source: Source | null) {
  const p = payments(app);
  switch (action) {
    case "payments.products": {
      if (!p.enabled) return { enabled: false, products: [] };
      const rows = ok(await db.from("app_products").select("*").eq("app_id", app.id).eq("active", true).order("created_at").limit(LIMITS.productsPerApp)) as Product[];
      return { enabled: !!p.provider, test: p.mode === "test", products: rows.map(publicProduct) };
    }

    case "payments.checkout": {
      if (!p.enabled || !p.provider) throw new Fail(503, "Payments aren't set up for this app yet.", "payments_off");
      const product = ok(await db.from("app_products").select("*").eq("app_id", app.id).eq("id", uuid(body.product, "product")).eq("active", true).maybeSingle()) as Product | null;
      if (!product) throw new Fail(404, "This product isn't for sale any more.", "not_found");
      const quantity = clamp(body.quantity, 1, 1, 999);
      const email = (who?.email ?? str(body.email, 254)).toLowerCase();
      if (email && !EMAIL.test(email)) throw new Fail(400, "Enter a valid email address.", "invalid_email");
      const secret = await secretFor(app, p.provider, p.mode);
      const back = await returnAddress(app, req, body.returnUrl, source);
      const recent = await countOf(db.from("app_orders").select("id", { count: "exact", head: true }).eq("app_id", app.id).gte("created_at", hourAgo()));
      if (recent >= LIMITS.ordersPerHour) throw new Fail(429, "Checkout is very busy. Try again in a little while.", "rate_limited");

      const amount = product.price_minor * quantity;
      const order = ok(await db.from("app_orders").insert({
        app_id: app.id, product_id: product.id, user_id: who?.id ?? null, product_name: product.name, quantity, amount_minor: amount, currency: product.currency,
        provider: p.provider, mode: p.mode, customer_email: email || null, customer_name: who?.name ?? null,
      }).select("*").single()) as Order;

      const address = (result: string) => {
        const u = new URL(back);
        u.searchParams.set("studio_order", order.id);
        u.searchParams.set("studio_payment", result);
        return u.toString();
      };
      try {
        let ref: string;
        let url: string;
        if (p.provider === "stripe") {
          const s = await stripe(secret, "/checkout/sessions", {
            mode: "payment",
            "line_items[0][quantity]": String(quantity),
            "line_items[0][price_data][currency]": product.currency.toLowerCase(),
            "line_items[0][price_data][unit_amount]": String(product.price_minor),
            "line_items[0][price_data][product_data][name]": product.name,
            ...(product.description ? { "line_items[0][price_data][product_data][description]": product.description } : {}),
            ...(product.image_url ? { "line_items[0][price_data][product_data][images][0]": product.image_url } : {}),
            success_url: address("done"),
            cancel_url: address("cancelled"),
            client_reference_id: order.id,
            "metadata[order]": order.id,
            "metadata[app]": app.id,
            ...(email ? { customer_email: email } : {}),
          });
          ref = s.id;
          url = s.url;
        } else {
          const l = await razorpay(secret, "/payment_links", {
            amount, currency: product.currency, description: `${quantity > 1 ? `${quantity} × ` : ""}${product.name}`.slice(0, 2000), reference_id: order.id,
            ...(email || who?.name ? { customer: { ...(who?.name ? { name: who.name } : {}), ...(email ? { email } : {}) } } : {}),
            notify: { sms: false, email: false }, reminder_enable: false, callback_url: address("done"), callback_method: "get", notes: { order: order.id, app: app.id },
          });
          ref = l.id;
          url = l.short_url;
        }
        if (!ref || !url) throw new Fail(502, "The payment page could not be opened.", "provider_error");
        ok(await db.from("app_orders").update({ provider_ref: ref }).eq("id", order.id).select("id"));
        return { order: order.id, url };
      } catch (e) {
        await db.from("app_orders").update({ status: "failed" }).eq("id", order.id);
        // Visitors don't need the provider's own words about the owner's account
        if (e instanceof Fail && e.code !== "provider_down") {
          console.error("[lumen-app] checkout:", e.message);
          throw new Fail(502, source === "preview" ? `${e.message}` : "The payment page could not be opened. Please tell the site's owner.", "provider_error");
        }
        throw e;
      }
    }

    case "payments.status": {
      const order = ok(await db.from("app_orders").select("*").eq("app_id", app.id).eq("id", uuid(body.order, "order")).maybeSingle()) as Order | null;
      if (!order) throw new Fail(404, "This order was not found.", "not_found");
      return { order: publicOrder(await refresh(app, order)) };
    }
  }
  return undefined;
}

// ---------------------------------------------------------------- the owner

function cleanProduct(body: Body) {
  const name = str(body.name, 120);
  if (!name) throw new Fail(400, "Give the product a name.");
  const currency = str(body.currency, 3).toUpperCase();
  if (!CURRENCIES[currency]) throw new Fail(400, "Choose one of the listed currencies.");
  const price = Number(body.price);
  const minor = Math.round(price * CURRENCIES[currency]);
  if (!Number.isFinite(price) || minor < 1 || minor > 99_999_999_999) throw new Fail(400, "Enter a price above zero.");
  if (Math.abs(price * CURRENCIES[currency] - minor) > 0.001) throw new Fail(400, `Prices in ${currency} can't have that many decimals.`);
  const image = str(body.image, 500);
  if (image && !/^https:\/\/[^\s"'<>]+$/.test(image)) throw new Fail(400, "The picture's address must start with https://");
  return { name, description: str(body.description, 500) || null, image_url: image || null, price_minor: minor, currency, active: body.active !== false };
}

export async function paymentsOwnerActions(app: App, action: string, body: Body) {
  const p = payments(app);
  switch (action) {
    case "owner.payments": {
      const [keys, products, paid] = await Promise.all([
        db.from("app_secrets").select("name, hint, public_value").eq("app_id", app.id),
        db.from("app_products").select("*").eq("app_id", app.id).order("created_at"),
        rpc("app_paid_totals", { p_app: app.id, p_mode: p.mode }),
      ]);
      return {
        ...p,
        keys: (ok(keys) as { name: string; hint: string; public_value: string | null }[])
          .filter((k) => /^(stripe|razorpay)_(test|live)$/.test(k.name))
          .map((k) => ({ provider: k.name.split("_")[0], mode: k.name.split("_")[1], hint: k.public_value ?? k.hint })),
        products: ok(products),
        paid,
        currencies: Object.keys(CURRENCIES),
      };
    }

    case "owner.payments_set": {
      const provider = body.provider === "stripe" || body.provider === "razorpay" ? body.provider : p.provider ?? undefined;
      const next = {
        enabled: typeof body.enabled === "boolean" ? body.enabled : p.enabled,
        mode: body.mode === "live" || body.mode === "test" ? (body.mode as Mode) : p.mode,
        provider: provider as Provider | undefined,
      };
      if (next.mode === "live" && next.provider && (body.mode === "live" || body.provider)) {
        const have = ok(await db.from("app_secrets").select("name").eq("app_id", app.id).eq("name", keyName(next.provider, "live")).maybeSingle());
        if (!have) throw new Fail(400, `Add your live ${next.provider === "stripe" ? "Stripe" : "Razorpay"} key first.`, "key_needed");
      }
      await saveSettings(app, { payments: next });
      return { ...next, provider: next.provider ?? null };
    }

    case "owner.payments_key": {
      const provider = body.provider === "razorpay" ? "razorpay" : "stripe";
      if (provider === "stripe") {
        const key = str(body.secret, 300);
        const m = /^[sr]k_(test|live)_[A-Za-z0-9_]{10,}$/.exec(key);
        if (!m) throw new Fail(400, "A Stripe secret key starts with sk_test_, sk_live_, rk_test_ or rk_live_.", "bad_key");
        await stripe(key, "/checkout/sessions?limit=1");
        await saveSecret(app.id, keyName("stripe", m[1] as Mode), key, `${key.slice(0, 8)}…${key.slice(-4)}`);
        await saveSettings(app, { payments: { ...p, provider: "stripe", mode: p.provider === "stripe" ? p.mode : (m[1] as Mode) } });
        return { provider, mode: m[1] };
      }
      const id = str(body.keyId, 100);
      const secret = str(body.secret, 200);
      const m = /^rzp_(test|live)_[A-Za-z0-9]{6,}$/.exec(id);
      if (!m) throw new Fail(400, "A Razorpay key id starts with rzp_test_ or rzp_live_.", "bad_key");
      if (secret.length < 10 || secret.includes(":")) throw new Fail(400, "Enter the key secret that belongs to this key id.", "bad_key");
      await razorpay(`${id}:${secret}`, "/payments?count=1");
      await saveSecret(app.id, keyName("razorpay", m[1] as Mode), `${id}:${secret}`, `${id.slice(0, 9)}…${id.slice(-4)}`);
      await saveSettings(app, { payments: { ...p, provider: "razorpay", mode: p.provider === "razorpay" ? p.mode : (m[1] as Mode) } });
      return { provider, mode: m[1] };
    }

    case "owner.payments_remove_key": {
      const provider = body.provider === "razorpay" ? "razorpay" : "stripe";
      const mode = body.mode === "live" ? "live" : "test";
      await removeSecret(app.id, keyName(provider, mode));
      return { ok: true };
    }

    case "owner.save_product": {
      const row = cleanProduct(body);
      if (body.id) {
        const saved = ok(await db.from("app_products").update({ ...row, updated_at: new Date().toISOString() }).eq("app_id", app.id).eq("id", uuid(body.id)).select("*"));
        if (!saved?.length) throw new Fail(404, "This product no longer exists.");
        return { product: saved[0] };
      }
      const have = await countOf(db.from("app_products").select("id", { count: "exact", head: true }).eq("app_id", app.id));
      if (have >= LIMITS.productsPerApp) throw new Fail(400, `An app can have ${LIMITS.productsPerApp} products.`);
      return { product: ok(await db.from("app_products").insert({ app_id: app.id, ...row }).select("*").single()) };
    }

    case "owner.delete_product":
      ok(await db.from("app_products").delete().eq("app_id", app.id).eq("id", uuid(body.id)).select("id"));
      return { ok: true };

    case "owner.orders": {
      const { size, from } = paging(body);
      const mode = body.mode === "live" ? "live" : "test";
      const res = await db.from("app_orders").select("*", { count: "exact" }).eq("app_id", app.id).eq("mode", mode).order("created_at", { ascending: false }).range(from, from + size - 1);
      const rows = ok(res) as Order[];
      // People who paid but closed the page before coming back: ask the provider now
      const fresh = Date.now() - 7 * 86400_000;
      let asked = 0;
      const orders = await Promise.all(rows.map((o) => (o.status === "pending" && new Date(o.created_at).getTime() > fresh && asked++ < 10 ? refresh(app, o).catch(() => o) : o)));
      return { orders, total: res.count ?? orders.length };
    }
  }
  return undefined;
}
