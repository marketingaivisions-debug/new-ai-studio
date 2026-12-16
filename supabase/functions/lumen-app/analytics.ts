// Visits to published sites, what visitors send through forms, and what happens after a form is sent.

import {
  type App, type Body, EMAIL, Fail, LIMITS, type Place, type Source,
  clamp, connectionOf, countOf, countryCode, db, hourAgo, kindOf, later, logRun, maskIp, object, ok, paging, period, placeOf, publicFetch, publicUrl,
  rpc, runTool, sameText, signature, str, uuid, uuids,
} from "./core.ts";

// ---------------------------------------------------------------- who is visiting

// The bots that run scripts: search engines, link previews, monitors and test browsers
const BOT = /(?<!cu)bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|headless|lighthouse|pagespeed|pingdom|uptime|monitor|curl|wget|python|axios|node-fetch|go-http|java\/|phantom|puppeteer|playwright|selenium/i;
export const isBot = (agent: string) => !agent || BOT.test(agent);

export const deviceOf = (agent: string) =>
  /ipad|tablet|kindle|silk|playbook/i.test(agent) || (/android/i.test(agent) && !/mobile/i.test(agent)) ? "Tablet" : /mobi|iphone|ipod|android/i.test(agent) ? "Mobile" : "Desktop";

const BROWSERS: [RegExp, string][] = [
  [/instagram/i, "Instagram app"],
  [/fban|fbav|fb_iab/i, "Facebook app"],
  [/whatsapp/i, "WhatsApp"],
  [/linkedinapp/i, "LinkedIn app"],
  [/edg(e|a|ios)?\//i, "Edge"],
  [/opr\/|opera|opios/i, "Opera"],
  [/samsungbrowser/i, "Samsung Internet"],
  [/ucbrowser/i, "UC Browser"],
  [/miuibrowser/i, "Mi Browser"],
  [/duckduckgo/i, "DuckDuckGo"],
  [/vivaldi/i, "Vivaldi"],
  [/yabrowser/i, "Yandex"],
  [/firefox|fxios/i, "Firefox"],
  [/chrome|crios|chromium/i, "Chrome"],
  [/safari/i, "Safari"],
];
export const browserOf = (agent: string) => BROWSERS.find(([re]) => re.test(agent))?.[1] ?? "Other";

const SEARCH: [RegExp, string][] = [
  [/(^|\.)google\.[a-z.]+$/, "Google"],
  [/(^|\.)bing\.com$/, "Bing"],
  [/(^|\.)duckduckgo\.com$/, "DuckDuckGo"],
  [/(^|\.)yahoo\.[a-z.]+$/, "Yahoo"],
  [/(^|\.)yandex\.[a-z.]+$/, "Yandex"],
  [/(^|\.)baidu\.com$/, "Baidu"],
  [/(^|\.)ecosia\.org$/, "Ecosia"],
  [/(^|\.)search\.brave\.com$/, "Brave Search"],
];
const AI: [RegExp, string][] = [
  [/(^|\.)(chatgpt|openai)\.com$/, "ChatGPT"],
  [/(^|\.)perplexity\.ai$/, "Perplexity"],
  [/(^|\.)gemini\.google\.com$/, "Gemini"],
  [/(^|\.)copilot\.microsoft\.com$/, "Copilot"],
  [/(^|\.)(claude|deepseek|grok|meta)\.(com|ai)$/, "AI assistant"],
];
const SOCIAL: [RegExp, string][] = [
  [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, "Facebook"],
  [/(^|\.)instagram\.com$/, "Instagram"],
  [/(^|\.)(twitter\.com|x\.com|t\.co)$/, "X"],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/, "LinkedIn"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "YouTube"],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, "WhatsApp"],
  [/(^|\.)(t\.me|telegram\.org)$/, "Telegram"],
  [/(^|\.)tiktok\.com$/, "TikTok"],
  [/(^|\.)pinterest\.[a-z.]+$/, "Pinterest"],
  [/(^|\.)reddit\.com$/, "Reddit"],
  [/(^|\.)threads\.(net|com)$/, "Threads"],
  [/(^|\.)snapchat\.com$/, "Snapchat"],
];
const MAIL: [RegExp, string][] = [
  [/(^|\.)mail\.google\.com$/, "Gmail"],
  [/(^|\.)outlook\.(live|office|office365)\.com$/, "Outlook"],
  [/(^|\.)mail\.yahoo\.com$/, "Yahoo Mail"],
];
const APPS: Record<string, string> = {
  "com.google.android.googlequicksearchbox": "Google", "com.google.android.gm": "Gmail", "com.facebook.katana": "Facebook", "com.linkedin.android": "LinkedIn",
  "com.instagram.android": "Instagram", "com.twitter.android": "X", "com.whatsapp": "WhatsApp", "org.telegram.messenger": "Telegram",
};
// The short names people write in their links
const TAGS: Record<string, string> = {
  google: "Google", adwords: "Google", googleads: "Google", bing: "Bing", facebook: "Facebook", fb: "Facebook", meta: "Facebook", instagram: "Instagram", ig: "Instagram", twitter: "X", x: "X",
  linkedin: "LinkedIn", youtube: "YouTube", yt: "YouTube", whatsapp: "WhatsApp", wa: "WhatsApp", telegram: "Telegram", tiktok: "TikTok", chatgpt: "ChatGPT", "chatgpt.com": "ChatGPT", perplexity: "Perplexity",
  pinterest: "Pinterest", reddit: "Reddit", threads: "Threads", gmail: "Gmail", email: "Email", newsletter: "Newsletter", sms: "SMS",
};
const SOCIAL_NAMES = new Set([...SOCIAL.map(([, n]) => n), "Social"]);
const find = (list: [RegExp, string][], host: string) => list.find(([re]) => re.test(host))?.[1];

/** Where a visit came from (Google, Instagram, a website's name) and by which road (search, social, ads, email…) */
export function acquisition(referrer: string, tags: Body): { source: string; channel: string } {
  const tag = str(tags.source, 60);
  const medium = str(tags.medium, 60).toLowerCase();
  if (tag || medium) {
    const source = TAGS[tag.toLowerCase()] ?? (tag || "Link");
    const social = SOCIAL_NAMES.has(source);
    const channel = /^(cpc|ppc|cpm|paid|paid[-_ ]?(search|social|ads?)|ads?|sem)$/.test(medium)
      ? social || medium.includes("social") ? "Paid social" : "Paid search"
      : /display|banner/.test(medium) ? "Display ads"
      : /e-?mail|newsletter/.test(medium) || source === "Newsletter" || source === "Email" ? "Email"
      : /sms|text/.test(medium) || source === "SMS" ? "SMS"
      : /affiliate/.test(medium) ? "Affiliates"
      : /qr|print|offline/.test(medium) ? "Offline"
      : social || /social/.test(medium) ? "Social"
      : AI.some(([, n]) => n === source) ? "AI assistants"
      : /organic/.test(medium) ? "Search"
      : "Campaigns";
    return { source, channel };
  }
  let host = "";
  try {
    const url = new URL(referrer);
    if (url.protocol === "android-app:") {
      const app = APPS[url.hostname];
      if (app) return { source: app, channel: app === "Google" ? "Search" : app === "Gmail" ? "Email" : "Social" };
      return { source: url.hostname.slice(0, 120), channel: "Referral" };
    }
    host = url.hostname.toLowerCase().replace(/^(www|m|l|lm|out|amp)\./, "");
  } catch {}
  if (!host) return { source: "Direct", channel: "Direct" };
  const ai = find(AI, host);
  if (ai) return { source: ai, channel: "AI assistants" };
  const mail = find(MAIL, host);
  if (mail) return { source: mail, channel: "Email" };
  const search = find(SEARCH, host);
  if (search) return { source: search, channel: "Search" };
  const social = find(SOCIAL, host);
  if (social) return { source: social, channel: "Social" };
  return { source: host.slice(0, 120), channel: "Referral" };
}

const ID = /^[A-Za-z0-9]{8,32}$/;
const relayKey = (app: App) => signature(`visit-relay:${app.id}`);

/** The visitor's place as the published site's own server saw it, when the message really comes from there */
async function relayed(app: App, body: Body): Promise<Place | null> {
  if (body.relay === undefined) return null;
  if (!sameText(str(body.relay, 100), await relayKey(app))) throw new Fail(403, "This site needs to be published again.", "bad_relay");
  const p = object(body.place);
  return {
    country: countryCode(p.country),
    region: str(p.region, 80) || null,
    city: str(p.city, 80) || null,
    ip: maskIp(str(p.ip, 60)),
    agent: str(p.agent, 400),
  };
}

/** A page was opened on the published site. Answers whether it was counted. */
export async function visit(app: App, req: Request, body: Body, source: Source | null) {
  const view = str(body.view, 40);
  const session = str(body.session, 40);
  if (!ID.test(view) || !ID.test(session)) throw new Fail(400, "Missing visit.");
  const from = (await relayed(app, body)) ?? placeOf(req);
  if (source !== "site" && body.relay === undefined) return false;
  if (isBot(from.agent)) return false;
  const path = (str(body.path, 300).split(/[?#]/)[0] || "/").replace(/^(?!\/)/, "/").slice(0, 300);
  const came = acquisition(str(body.referrer, 500), object(body.tags));
  const answer = await rpc<string>("app_visit_add", {
    p_app: app.id, p_view: view, p_session: session, p_path: path, p_source: came.source, p_channel: came.channel,
    p_device: deviceOf(from.agent), p_browser: browserOf(from.agent), p_country: from.country, p_region: from.region, p_city: from.city, p_ip: from.ip,
  });
  return answer === "ok";
}

export async function visitTime(app: App, body: Body) {
  const view = str(body.view, 40);
  if (!ID.test(view)) throw new Fail(400, "Missing visit.");
  await rpc("app_visit_time", { p_app: app.id, p_view: view, p_seconds: clamp(body.seconds, 0, 0, 7200) });
}

// ---------------------------------------------------------------- workflows: after a form or a chat

export interface Happened {
  event: "form" | "chat";
  /** The form's collection, or the chat widget's id */
  form: string;
  title: string;
  id: string;
  at: string;
  source: Source | null;
  fields: [string, string][];
  data: Body;
}

const words = (name: string) => {
  const s = name.replace(/^inbox_/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : name;
};
const plain = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)).slice(0, 2000);

export const formSent = (form: string, id: string, at: string, source: Source | null, data: Body): Happened => ({
  event: "form",
  form,
  title: words(form),
  id,
  at,
  source,
  fields: Object.entries(data).slice(0, 40).map(([k, v]) => [words(k), plain(v)]),
  data,
});

type Workflow = { id: string; app_id: string; name: string; event: string; form: string | null; kind: "webhook" | "email" | "slack"; config: Body; enabled: boolean };

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function runWorkflow(app: App, w: Workflow, what: Happened, test = false) {
  const where = test ? " (test)" : what.source === "preview" ? " (from the preview)" : "";
  const heading = what.event === "chat" ? `New chat on ${app.name}${where}` : `New ${what.title} on ${app.name}${where}`;
  const started = Date.now();
  const toolkit = w.kind === "email" ? "gmail" : w.kind === "slack" ? "slack" : "webhook";
  const tool = w.kind === "email" ? "GMAIL_SEND_EMAIL" : w.kind === "slack" ? "SLACK_SEND_MESSAGE" : "WEBHOOK";
  let error: string | null = null;
  let status: "succeeded" | "not_completed" | "failed" | "blocked" = "succeeded";
  try {
    if (w.kind === "webhook") {
      const res = await publicFetch(str(w.config.url, 500), {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "AI-Studio-Workflow" },
        body: JSON.stringify({ event: what.event === "chat" ? "chat.started" : "form.submitted", test, app: { id: app.id, name: app.name }, form: what.form, id: what.id, created_at: what.at, source: what.source, data: what.data }),
      });
      await res.body?.cancel().catch(() => null);
      if (res.status >= 300) {
        status = "not_completed";
        error = `The address answered with an error (${res.status}).`;
      }
    } else {
      const account = await connectionOf(app.owner_id, toolkit);
      if (!account) throw new Fail(400, `${w.kind === "email" ? "Gmail" : "Slack"} isn't connected. Connect it under Connectors.`, "not_connected");
      const out = w.kind === "email"
        ? await runTool(app.owner_id, account, tool, {
          recipient_email: str(w.config.to, 254),
          subject: heading.slice(0, 200),
          is_html: true,
          body: `<p>${escape(heading)}</p><table cellpadding="6">${what.fields.map(([k, v]) => `<tr><td valign="top"><b>${escape(k)}</b></td><td>${escape(v).replace(/\n/g, "<br>")}</td></tr>`).join("")}</table>`,
        })
        : await runTool(app.owner_id, account, tool, {
          channel: str(w.config.channel, 100).replace(/^#/, ""),
          markdown_text: `**${heading}**\n${what.fields.map(([k, v]) => `• ${k}: ${v}`).join("\n")}`.slice(0, 3500),
        });
      if (!out.successful) {
        status = "not_completed";
        error = out.error ? String(out.error).slice(0, 400) : "The message was not accepted.";
      }
    }
  } catch (e) {
    const expected = e instanceof Fail;
    status = expected && (e as Fail).code === "not_connected" ? "blocked" : "failed";
    error = expected ? (e as Error).message : (e as Error)?.name === "TimeoutError" ? "The address took too long to answer." : "The message could not be sent.";
  }
  await Promise.all([
    rpc("app_workflow_ran", { p_id: w.id, p_error: error }),
    logRun(app.id, toolkit, tool, status, status === "blocked" ? null : started),
  ]);
  return error;
}

/** Runs what the owner set up for this form or chat. Never makes the visitor wait or fail. */
export function afterwards(app: App, what: Happened) {
  return later((async () => {
    const all = ok(await db.from("app_workflows").select("*").eq("app_id", app.id).eq("event", what.event).eq("enabled", true)) as Workflow[];
    const mine = all.filter((w) => !w.form || w.form === what.form);
    if (!mine.length) return;
    const recent = await countOf(db.from("app_action_runs").select("id", { count: "exact", head: true }).eq("app_id", app.id).in("tool_slug", ["GMAIL_SEND_EMAIL", "SLACK_SEND_MESSAGE", "WEBHOOK"]).gte("created_at", hourAgo()));
    if (recent >= LIMITS.workflowRunsPerHour) return;
    await Promise.all(mine.map((w) => runWorkflow(app, w, what)));
  })());
}

function cleanWorkflow(body: Body) {
  const kind = str(body.kind, 20);
  const event = body.event === "chat" ? "chat" : "form";
  const config = object(body.config);
  const name = str(body.name, 80);
  if (!name) throw new Fail(400, "Give the workflow a name.");
  const form = event === "form" && body.form ? kindOf(body.form) : null;
  if (form && form.kind !== "inbox") throw new Fail(400, "Choose one of the forms.");
  let clean: Body;
  if (kind === "webhook") clean = { url: publicUrl(str(config.url, 500)).toString() };
  else if (kind === "email") {
    const to = str(config.to, 254);
    if (!EMAIL.test(to)) throw new Fail(400, "Enter the email address to write to.");
    clean = { to };
  } else if (kind === "slack") {
    const channel = str(config.channel, 100).replace(/^#/, "");
    if (!channel) throw new Fail(400, "Enter the Slack channel's name.");
    clean = { channel };
  } else throw new Fail(400, "Choose what the workflow does.");
  return { name, event, form: form?.name ?? null, kind, config: clean, enabled: body.enabled !== false };
}

// ---------------------------------------------------------------- the owner's pages

export async function analyticsActions(app: App, action: string, body: Body) {
  switch (action) {
    case "owner.analytics":
      return await rpc("app_analytics", { p_app: app.id, ...period(body) });

    case "owner.visit_relay":
      return { relay: await relayKey(app), key: app.public_key };

    case "owner.submissions": {
      const { size, from } = paging(body);
      const form = body.form ? kindOf(body.form).name : "";
      return await rpc("app_submissions", { p_app: app.id, p_form: form, ...period(body), p_search: str(body.search, 100), p_limit: size, p_offset: from });
    }

    case "owner.delete_submissions": {
      const gone = ok(await db.from("app_records").delete().eq("app_id", app.id).like("collection", "inbox\\_%").in("id", uuids(body.ids)).select("id"));
      return { deleted: gone?.length ?? 0 };
    }

    case "owner.workflows":
      return { workflows: ok(await db.from("app_workflows").select("id, name, event, form, kind, config, enabled, runs, last_run_at, last_status, last_error, created_at").eq("app_id", app.id).order("created_at")) };

    case "owner.save_workflow": {
      const row = cleanWorkflow(body);
      if (body.id) {
        const saved = ok(await db.from("app_workflows").update(row).eq("app_id", app.id).eq("id", uuid(body.id)).select("id"));
        if (!saved?.length) throw new Fail(404, "This workflow no longer exists.");
        return { id: saved[0].id };
      }
      const have = await countOf(db.from("app_workflows").select("id", { count: "exact", head: true }).eq("app_id", app.id));
      if (have >= LIMITS.workflowsPerApp) throw new Fail(400, `An app can have ${LIMITS.workflowsPerApp} workflows.`);
      return ok(await db.from("app_workflows").insert({ app_id: app.id, ...row }).select("id").single());
    }

    case "owner.delete_workflow":
      ok(await db.from("app_workflows").delete().eq("app_id", app.id).eq("id", uuid(body.id)).select("id"));
      return { ok: true };

    case "owner.test_workflow": {
      const w = ok(await db.from("app_workflows").select("*").eq("app_id", app.id).eq("id", uuid(body.id)).maybeSingle()) as Workflow | null;
      if (!w) throw new Fail(404, "This workflow no longer exists.");
      const data = { name: "Test visitor", email: "visitor@example.com", message: "This is a test from AI Studio." };
      const error = await runWorkflow(app, w, { ...formSent(w.form ?? "inbox_contact", crypto.randomUUID(), new Date().toISOString(), null, data), event: w.event === "chat" ? "chat" : "form" }, true);
      return { ok: !error, error };
    }
  }
  return undefined;
}
