// MCP servers an owner adds to an app. AI Studio is the client: it lists a server's tools, the owner
// allows some of them, and the built app runs those like any other connected-app action.

import { type App, type Body, Fail, LIMITS, UPGRADE, countOf, db, inPlan, object, ok, publicFetch, publicUrl, readSecret, removeSecret, saveSecret, str, uuid } from "./core.ts";

const VERSION = "2025-06-18";
const MAX_REPLY = 2_000_000;

interface Tool {
  slug: string;
  name: string;
  description: string;
  inputs: unknown;
}
type Server = { id: string; app_id: string; name: string; slug: string; url: string; tools: Tool[]; status: string; error: string | null; checked_at: string | null };

const secretName = (slug: string) => `mcp_${slug.toLowerCase()}`;
export const toolkitOf = (slug: string) => `mcp_${slug.toLowerCase()}`;
export const isMcpTool = (tool: string) => tool.startsWith("MCP_");

async function text(res: Response) {
  const body = await res.text();
  if (body.length > MAX_REPLY) throw new Fail(502, "The server's answer is too large.", "mcp_error");
  return body;
}

/** One conversation with a server: opened, used for a few calls, and closed */
class Session {
  #id = 0;
  #session: string | null = null;
  constructor(private url: string, private token: string | null) {}

  async #post(message: Body): Promise<any> {
    const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": VERSION };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (this.#session) headers["Mcp-Session-Id"] = this.#session;
    let res: Response;
    try {
      res = await publicFetch(this.url, { method: "POST", headers, body: JSON.stringify(message) }, 25_000);
    } catch (e) {
      if (e instanceof Fail) throw e;
      throw new Fail(502, "The server didn't answer.", "mcp_error");
    }
    this.#session = res.headers.get("mcp-session-id") ?? this.#session;
    if (res.status === 401 || res.status === 403) {
      await res.body?.cancel().catch(() => null);
      throw new Fail(400, this.token ? "The server refused the access token." : "This server needs an access token.", "mcp_auth");
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => null);
      throw new Fail(400, "The server sends visitors to another address. Use its final address.", "mcp_error");
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => null);
      throw new Fail(502, res.status === 404 ? "There is no MCP server at this address." : `The server answered with an error (${res.status}). Check the address, or try again later.`, "mcp_error");
    }
    if (message.id === undefined) {
      await res.body?.cancel().catch(() => null);
      return null;
    }
    const body = await text(res);
    const replies: any[] = [];
    try {
      if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
        for (const block of body.split(/\r?\n\r?\n/)) {
          const data = block.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
          if (data) replies.push(...[JSON.parse(data)].flat());
        }
      } else replies.push(...[JSON.parse(body)].flat());
    } catch {
      throw new Fail(502, "This address doesn't answer like an MCP server.", "mcp_error");
    }
    const reply = replies.find((r) => r?.id === message.id);
    if (!reply) throw new Fail(502, "This address doesn't answer like an MCP server.", "mcp_error");
    if (reply.error) throw new Fail(502, `The server said: ${String(reply.error.message ?? "error").slice(0, 300)}`, "mcp_error");
    return reply.result;
  }

  call(method: string, params: Body = {}) {
    return this.#post({ jsonrpc: "2.0", id: ++this.#id, method, params });
  }

  async open() {
    const hello = await this.call("initialize", { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: "AI Studio", version: "1.0" } });
    if (!hello?.protocolVersion) throw new Fail(502, "This address doesn't answer like an MCP server.", "mcp_error");
    await this.#post({ jsonrpc: "2.0", method: "notifications/initialized" }).catch((e) => {
      if (e instanceof Fail && e.code === "mcp_auth") throw e;
    });
  }
}

async function listTools(url: string, token: string | null, slug: string): Promise<Tool[]> {
  const s = new Session(url, token);
  await s.open();
  const tools: Tool[] = [];
  const used = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 10 && tools.length < 200; page++) {
    const out = await s.call("tools/list", cursor ? { cursor } : {});
    for (const t of Array.isArray(out?.tools) ? out.tools : []) {
      if (typeof t?.name !== "string" || tools.length >= 200) continue;
      const base = `MCP_${slug}_${t.name.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "")}`.slice(0, 112);
      let name = base;
      for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
      used.add(name);
      const inputs = t.inputSchema && JSON.stringify(t.inputSchema).length <= 20_000 ? t.inputSchema : null;
      tools.push({ slug: name, name: t.name.slice(0, 200), description: str(t.description, 800), inputs });
    }
    cursor = typeof out?.nextCursor === "string" ? out.nextCursor : undefined;
    if (!cursor) break;
  }
  return tools;
}

/** Finds an allowed tool's server and real name */
export async function mcpTool(appId: string, tool: string) {
  const slug = /^MCP_([A-Z0-9]{1,20})_/.exec(tool)?.[1];
  if (!slug) return null;
  const server = ok(await db.from("app_mcp_servers").select("*").eq("app_id", appId).eq("slug", slug).maybeSingle()) as Server | null;
  const found = server?.tools.find((t) => t.slug === tool);
  return server && found ? { server, tool: found } : null;
}

export async function runMcpTool(appId: string, tool: string, args: Body) {
  const found = await mcpTool(appId, tool);
  if (!found) throw new Fail(503, "This MCP server was removed from the app.", "not_connected");
  const s = new Session(found.server.url, await readSecret(appId, secretName(found.server.slug)));
  await s.open();
  const out = await s.call("tools/call", { name: found.tool.name, arguments: args });
  const said = (Array.isArray(out?.content) ? out.content : []).filter((c: any) => c?.type === "text").map((c: any) => String(c.text)).join("\n");
  if (out?.isError) return { successful: false, data: null, error: said.slice(0, 1000) || "The tool reported a problem." };
  let data: unknown = out?.structuredContent ?? null;
  if (data === null) {
    try {
      data = JSON.parse(said);
    } catch {
      data = { text: said };
    }
  }
  return { successful: true, data, error: null };
}

const shown = (s: Server, hasToken: boolean) => ({ id: s.id, name: s.name, url: s.url, has_token: hasToken, status: s.status, error: s.error, tools: s.tools, toolkit: toolkitOf(s.slug), checked_at: s.checked_at });

export async function mcpOwnerActions(app: App, action: string, body: Body) {
  switch (action) {
    case "owner.mcp_servers": {
      const [servers, secrets] = await Promise.all([
        db.from("app_mcp_servers").select("*").eq("app_id", app.id).order("created_at"),
        db.from("app_secrets").select("name").eq("app_id", app.id).like("name", "mcp\\_%"),
      ]);
      const have = new Set((ok(secrets) ?? []).map((s: any) => s.name));
      return { servers: ((ok(servers) ?? []) as Server[]).map((s) => shown(s, have.has(secretName(s.slug)))) };
    }

    case "owner.mcp_add": {
      if (!(await inPlan(app.owner_id, "mcp"))) throw new Fail(402, UPGRADE, "plan_upgrade");
      const name = str(body.name, 60);
      if (!name) throw new Fail(400, "Give the server a name.");
      const url = publicUrl(str(body.url, 500)).toString();
      const token = str(body.token, 2000).replace(/^Bearer\s+/i, "");
      const have = await countOf(db.from("app_mcp_servers").select("id", { count: "exact", head: true }).eq("app_id", app.id));
      if (have >= LIMITS.mcpServersPerApp) throw new Fail(400, `An app can have ${LIMITS.mcpServersPerApp} MCP servers.`);
      const base = name.toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 16) || "SERVER";
      const taken = new Set((ok(await db.from("app_mcp_servers").select("slug").eq("app_id", app.id)) ?? []).map((s: any) => s.slug));
      let slug = base;
      for (let n = 2; taken.has(slug); n++) slug = `${base}${n}`;
      // Only a server that answers is added
      const tools = await listTools(url, token || null, slug);
      if (token) await saveSecret(app.id, secretName(slug), token);
      const row = ok(await db.from("app_mcp_servers").insert({ app_id: app.id, name, slug, url, tools, checked_at: new Date().toISOString() }).select("*").single()) as Server;
      return { server: shown(row, !!token) };
    }

    case "owner.mcp_refresh": {
      const s = ok(await db.from("app_mcp_servers").select("*").eq("app_id", app.id).eq("id", uuid(body.id)).maybeSingle()) as Server | null;
      if (!s) throw new Fail(404, "This server no longer exists.");
      const token = await readSecret(app.id, secretName(s.slug));
      let change: Partial<Server>;
      try {
        change = { tools: await listTools(s.url, token, s.slug), status: "ok", error: null };
      } catch (e) {
        if (!(e instanceof Fail)) throw e;
        change = { status: "error", error: e.message.slice(0, 300) };
      }
      const row = ok(await db.from("app_mcp_servers").update({ ...change, checked_at: new Date().toISOString() }).eq("id", s.id).select("*").single()) as Server;
      return { server: shown(row, !!token) };
    }

    case "owner.mcp_remove": {
      const s = ok(await db.from("app_mcp_servers").select("slug").eq("app_id", app.id).eq("id", uuid(body.id)).maybeSingle()) as { slug: string } | null;
      if (!s) return { ok: true };
      await removeSecret(app.id, secretName(s.slug));
      ok(await db.from("app_actions").delete().eq("app_id", app.id).eq("toolkit", toolkitOf(s.slug)).select("tool_slug"));
      ok(await db.from("app_mcp_servers").delete().eq("app_id", app.id).eq("slug", s.slug).select("id"));
      return { ok: true };
    }
  }
  return undefined;
}

/** What AI Studio notes about an MCP tool when the owner allows it */
export async function mcpActionInfo(appId: string, tool: string) {
  const found = await mcpTool(appId, tool);
  if (!found) throw new Fail(400, "This server doesn't offer that tool any more. Refresh it first.");
  return { toolkit: toolkitOf(found.server.slug), description: found.tool.description, input_schema: object(found.tool.inputs) };
}
