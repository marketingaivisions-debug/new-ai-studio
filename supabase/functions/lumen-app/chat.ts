// Chat widgets on built apps: the visitor's side (start, write, wait for answers, rate) and the
// owner's side (widgets, leads, answering).
//
//   live     the visitor and the owner write to each other in the widget
//   message  the visitor leaves an email address or phone number; the owner answers there

import {
  type App, type Body, EMAIL, Fail, LIMITS, type Source,
  clamp, connectionOf, countOf, db, hourAgo, logRun, object, ok, paging, period, placeOf, randomHex, rpc, runTool, sameText, sha256, str, uuid, uuids,
} from "./core.ts";
import { afterwards, isBot } from "./analytics.ts";

type Widget = { id: string; app_id: string; kind: "live" | "message"; name: string; settings: Body; enabled: boolean; created_at: string };

const COLOR = /^#[0-9a-f]{6}$/i;

/** Only known settings are stored, so nothing else can reach the visitor's page */
function cleanSettings(v: unknown): Body {
  const s = object(v);
  return {
    title: str(s.title, 60),
    intro: str(s.intro, 300),
    thanks: str(s.thanks, 300),
    consent: str(s.consent, 300),
    color: typeof s.color === "string" && COLOR.test(s.color) ? s.color.toLowerCase() : "#7c5cff",
    side: s.side === "left" ? "left" : "right",
    askPhone: s.askPhone === true,
  };
}

// ---------------------------------------------------------------- visitors

/** The widgets to show on a page. The caller decides whether this is a load to count (a person on the published site). */
export async function chatConfig(app: App, count: boolean) {
  const rows = ok(await db.from("app_chat_widgets").select("id, kind, name, settings").eq("app_id", app.id).eq("enabled", true).order("created_at").limit(LIMITS.widgetsPerApp));
  const widgets = rows ?? [];
  if (count && widgets.length) {
    await rpc("app_chat_count", { p_widgets: widgets.map((w: any) => w.id), p_what: "loaded" });
  }
  return widgets;
}

async function widgetFor(app: App, id: unknown): Promise<Widget> {
  const w = ok(await db.from("app_chat_widgets").select("*").eq("app_id", app.id).eq("id", uuid(id, "chat")).eq("enabled", true).maybeSingle()) as Widget | null;
  if (!w) throw new Fail(404, "This chat is no longer available.", "chat_gone");
  return w;
}

async function chatFor(app: App, body: Body) {
  const chat = ok(await db.from("app_chats").select("*").eq("app_id", app.id).eq("id", uuid(body.chat, "chat")).maybeSingle()) as any;
  if (!chat || !sameText(chat.token_hash, await sha256(str(body.token, 100)))) throw new Fail(404, "This chat is no longer available.", "chat_gone");
  return chat;
}

const messagesAfter = async (chat: string, after: unknown) =>
  ok(await db.from("app_chat_messages").select("id, sender, body, created_at").eq("chat_id", chat).gt("id", clamp(after, 0, 0, Number.MAX_SAFE_INTEGER)).order("id").limit(200)) ?? [];

export async function chatAction(app: App, req: Request, action: string, body: Body, source: Source | null) {
  switch (action) {
    case "chat.config":
      return { widgets: await chatConfig(app, source === "site" && !isBot(placeOf(req).agent)) };

    case "chat.opened": {
      const w = await widgetFor(app, body.widget);
      if (source === "site" && !isBot(placeOf(req).agent)) await rpc("app_chat_count", { p_widgets: [w.id], p_what: "opened" });
      return { ok: true };
    }

    case "chat.start": {
      const w = await widgetFor(app, body.widget);
      const name = str(body.name, 120);
      const email = str(body.email, 254).toLowerCase();
      const phone = str(body.phone, 40);
      const text = str(body.message, 4000);
      if (!text) throw new Fail(400, "Write a message first.", "empty");
      if (email && !EMAIL.test(email)) throw new Fail(400, "Enter a valid email address.", "invalid_email");
      if (phone && !/^\+?[\d\s().-]{6,40}$/.test(phone)) throw new Fail(400, "Enter a valid phone number.", "invalid_phone");
      if (w.kind === "message" && !email && !phone) throw new Fail(400, "Leave an email address or phone number, so you can get an answer.", "contact_needed");
      const recent = await countOf(db.from("app_chats").select("id", { count: "exact", head: true }).eq("app_id", app.id).gte("created_at", hourAgo()));
      if (recent >= LIMITS.chatsPerHour) throw new Fail(429, "The chat is very busy. Try again in a little while.", "rate_limited");
      const token = randomHex(24);
      const page = (str(body.page, 300).split(/[?#]/)[0] || "/").slice(0, 300);
      const chat = ok(await db.from("app_chats").insert({
        app_id: app.id, widget_id: w.id, token_hash: await sha256(token), name: name || null, email: email || null, phone: phone || null,
        page, country: placeOf(req).country, source: source ?? "site",
      }).select("id, created_at").single()) as { id: string; created_at: string };
      const message = await rpc("app_chat_say", { p_chat: chat.id, p_sender: "visitor", p_body: text });
      afterwards(app, {
        event: "chat", form: w.id, title: w.name, id: chat.id, at: chat.created_at, source,
        fields: [["Name", name], ["Email", email], ["Phone", phone], ["Message", text], ["Page", page]].filter(([, v]) => v) as [string, string][],
        data: { widget: w.name, kind: w.kind, name: name || null, email: email || null, phone: phone || null, message: text, page },
      });
      return { chat: chat.id, token, messages: [message] };
    }

    case "chat.send": {
      const chat = await chatFor(app, body);
      const text = str(body.message, 4000);
      if (!text) throw new Fail(400, "Write a message first.", "empty");
      if (chat.messages >= LIMITS.messagesPerChat) throw new Fail(429, "This chat is full. Start a new one.", "chat_full");
      return { message: await rpc("app_chat_say", { p_chat: chat.id, p_sender: "visitor", p_body: text }) };
    }

    case "chat.poll": {
      const chat = await chatFor(app, body);
      return { messages: await messagesAfter(chat.id, body.after), status: chat.status, rating: chat.rating };
    }

    case "chat.rate": {
      const chat = await chatFor(app, body);
      const rating = clamp(body.rating, 0, 0, 5);
      if (!rating) throw new Fail(400, "Choose between 1 and 5 stars.", "bad_rating");
      ok(await db.from("app_chats").update({ rating, feedback: str(body.feedback, 1000) || null }).eq("id", chat.id).select("id"));
      return { ok: true };
    }
  }
  return undefined;
}

// ---------------------------------------------------------------- the owner

const htmlOf = (text: string) => `<p>${text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/\n/g, "<br>")}</p>`;

export async function chatOwnerActions(app: App, action: string, body: Body) {
  const ownChat = async () => {
    const chat = ok(await db.from("app_chats").select("*, app_chat_widgets(name, kind)").eq("app_id", app.id).eq("id", uuid(body.chat, "chat")).maybeSingle()) as any;
    if (!chat) throw new Fail(404, "This chat no longer exists.");
    return chat;
  };

  switch (action) {
    case "owner.chat_widgets": {
      const rows = ok(await db.from("app_chat_widgets").select("id, kind, name, settings, enabled, created_at").eq("app_id", app.id).order("created_at")) as any[];
      const counts = await Promise.all(rows.map((w) => countOf(db.from("app_chats").select("id", { count: "exact", head: true }).eq("widget_id", w.id))));
      return { widgets: rows.map((w, i) => ({ ...w, chats: counts[i] })) };
    }

    case "owner.save_chat_widget": {
      const name = str(body.name, 60);
      if (!name) throw new Fail(400, "Give the chat a name.");
      const settings = cleanSettings(body.settings);
      if (body.id) {
        const saved = ok(await db.from("app_chat_widgets").update({ name, settings, enabled: body.enabled !== false }).eq("app_id", app.id).eq("id", uuid(body.id)).select("id"));
        if (!saved?.length) throw new Fail(404, "This chat no longer exists.");
        return { id: saved[0].id };
      }
      const kind = body.kind === "message" ? "message" : "live";
      const have = await countOf(db.from("app_chat_widgets").select("id", { count: "exact", head: true }).eq("app_id", app.id));
      if (have >= LIMITS.widgetsPerApp) throw new Fail(400, `An app can have ${LIMITS.widgetsPerApp} chats.`);
      return ok(await db.from("app_chat_widgets").insert({ app_id: app.id, kind, name, settings }).select("id").single());
    }

    case "owner.delete_chat_widget":
      ok(await db.from("app_chat_widgets").delete().eq("app_id", app.id).eq("id", uuid(body.id)).select("id"));
      return { ok: true };

    case "owner.chat_leads": {
      const { size, from } = paging(body);
      return await rpc("app_chat_leads", {
        p_app: app.id, p_widget: body.widget ? uuid(body.widget, "chat") : null, ...period(body), p_search: str(body.search, 100), p_limit: size, p_offset: from,
      });
    }

    case "owner.chat_open": {
      const chat = await ownChat();
      const messages = await messagesAfter(chat.id, body.after);
      if (chat.unread > 0) ok(await db.from("app_chats").update({ unread: 0 }).eq("id", chat.id).select("id"));
      const { token_hash: _hidden, app_chat_widgets: w, ...rest } = chat;
      return { chat: { ...rest, unread: 0, widget: w?.name ?? "", kind: w?.kind ?? "live" }, messages };
    }

    case "owner.chat_reply": {
      const chat = await ownChat();
      const text = str(body.message, 4000);
      if (!text) throw new Fail(400, "Write an answer first.");
      const via = str(body.via, 20);
      if (via === "email") {
        if (!chat.email) throw new Fail(400, "This visitor left no email address.");
        const account = await connectionOf(app.owner_id, "gmail");
        if (!account) throw new Fail(400, "Connect Gmail under Connectors to answer by email from here.", "not_connected");
        const started = Date.now();
        let sent = false;
        try {
          const out = await runTool(app.owner_id, account, "GMAIL_SEND_EMAIL", {
            recipient_email: chat.email, subject: str(body.subject, 200) || `Your message to ${app.name}`, is_html: true, body: htmlOf(text),
          });
          sent = out.successful;
          if (!sent) throw new Fail(502, `Gmail didn't send it${out.error ? `: ${String(out.error).slice(0, 200)}` : "."}`, "not_sent");
        } finally {
          await logRun(app.id, "gmail", "GMAIL_SEND_EMAIL", sent ? "succeeded" : "not_completed", started);
        }
      }
      return { message: await rpc("app_chat_say", { p_chat: chat.id, p_sender: "owner", p_body: text }) };
    }

    case "owner.chat_status": {
      const chat = await ownChat();
      const closed = body.closed === true;
      if ((chat.status === "closed") !== closed) {
        await rpc("app_chat_say", { p_chat: chat.id, p_sender: "system", p_body: closed ? "This chat was ended." : "This chat was opened again." });
        ok(await db.from("app_chats").update({ status: closed ? "closed" : "open" }).eq("id", chat.id).select("id"));
      }
      return { status: closed ? "closed" : "open" };
    }

    case "owner.delete_chats": {
      const gone = ok(await db.from("app_chats").delete().eq("app_id", app.id).in("id", uuids(body.ids)).select("id"));
      return { deleted: gone?.length ?? 0 };
    }

    /** `chats`: how many the app has, so the builder only keeps asking where a chat can come in */
    case "owner.chat_unread": {
      const [unread, chats] = await Promise.all([
        countOf(db.from("app_chats").select("id", { count: "exact", head: true }).eq("app_id", app.id).gt("unread", 0)),
        countOf(db.from("app_chat_widgets").select("id", { count: "exact", head: true }).eq("app_id", app.id)),
      ]);
      return { unread, chats };
    }
  }
  return undefined;
}
