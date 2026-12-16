// Keeps a project and a GitHub repository the same. Each side is compared, file by file, with how
// things were at the last sync: what changed on one side goes to the other, and a file changed on
// both sides is a conflict the person decides. GitHub is reached through the account they connected.

import { type Body, Fail, composio, connectionOf, db, decodeBase64, encodeHex, isUuid, ok, str, uuid } from "./core.ts";

// The same rules as lib/projects/server.ts: source text only, no secrets, no build output
const SKIP = /(^|\/)(node_modules|\.git|\.next|dist|build|\.vite|\.vercel)(\/|$)/;
const PRIVATE = /(^|\/)\.env(\..*)?$|\.(log|pem|key)$/i;
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp3|mp4|webm|wav|ogg|pdf|zip|gz)$/i;
const SAFE_PATH = /^(?!\/)(?!.*(^|\/)\.\.(\/|$))[\w@.\-/ ]{1,200}$/;
const isSafe = (p: string) => SAFE_PATH.test(p) && !SKIP.test(p) && !PRIVATE.test(p) && !BINARY.test(p);

const MAX_FILE = 1024 * 1024;
const MAX_PROJECT = 6 * 1024 * 1024;
const MAX_FETCH = 300;
const CHUNK = 250_000;

type Files = Record<string, string>;
type Link = {
  project_id: string; owner_id: string; repo: string; url: string; branch: string; is_private: boolean; auto_sync: boolean;
  last_commit: string | null; last_files: Files; last_synced_at: string | null; last_error: string | null;
};

class GithubError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Calls GitHub as the person, through their connected account */
function githubFor(userId: string, account: string) {
  return async (method: string, endpoint: string, body?: unknown): Promise<any> => {
    const out = await composio("/tools/execute/proxy", {
      method: "POST",
      body: JSON.stringify({
        connected_account_id: account, user_id: userId, endpoint, method, ...(body === undefined ? {} : { body }),
        parameters: [{ name: "Accept", value: "application/vnd.github+json", type: "header" }],
      }),
    });
    const status = Number(out?.status ?? 200);
    if (status >= 400) {
      const details = Array.isArray(out?.data?.errors) ? out.data.errors.map((e: any) => e?.message ?? "").filter(Boolean).join(" ") : "";
      throw new GithubError(status, [out?.data?.message, details].filter(Boolean).join(": ") || `GitHub answered with an error (${status}). Try again in a little while.`);
    }
    return out?.data;
  };
}
type Github = ReturnType<typeof githubFor>;

function explain(e: unknown): never {
  if (e instanceof GithubError) {
    if (e.status === 401) throw new Fail(400, "GitHub ended this connection. Connect GitHub again.", "not_connected");
    if (e.status === 403) throw new Fail(400, `GitHub refused this: ${e.message.slice(0, 200)}`, "github_refused");
    if (e.status === 404) throw new Fail(404, "The repository was not found on GitHub. It may have been deleted or renamed.", "repo_gone");
    if (e.status === 409 || e.status === 422) throw new Fail(409, "The repository changed on GitHub while syncing. Try again.", "github_changed");
    throw new Fail(502, "GitHub isn't answering right now. Try again in a minute.", "github_down");
  }
  throw e;
}

/** The id Git gives a file's content, so unchanged files are recognised without downloading them */
async function fingerprint(content: string) {
  const bytes = new TextEncoder().encode(content);
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head);
  all.set(bytes, head.length);
  return encodeHex(new Uint8Array(await crypto.subtle.digest("SHA-1", all)));
}
async function fingerprints(files: Files) {
  const out: Files = {};
  await Promise.all(Object.entries(files).map(async ([p, c]) => {
    out[p] = await fingerprint(c);
  }));
  return out;
}

const refOf = (l: Link) => `/repos/${l.repo}/git/ref/heads/${encodeURIComponent(l.branch)}`;

async function headOf(gh: Github, link: Link, patient = false): Promise<string> {
  for (let i = 0; ; i++) {
    try {
      return (await gh("GET", refOf(link)))?.object?.sha;
    } catch (e) {
      // A repository made a moment ago needs a second before its first commit can be read
      if (!patient || i >= 6 || !(e instanceof GithubError) || ![404, 409].includes(e.status)) throw e;
      await new Promise((r) => setTimeout(r, 700));
    }
  }
}

async function remoteFiles(gh: Github, link: Link, commit: string) {
  const tree = (await gh("GET", `/repos/${link.repo}/git/commits/${commit}`))?.tree?.sha as string;
  const list = await gh("GET", `/repos/${link.repo}/git/trees/${tree}?recursive=1`);
  if (list?.truncated) throw new Fail(400, "This repository has too many files to sync with AI Studio.", "too_large");
  const files: Files = {};
  for (const f of Array.isArray(list?.tree) ? list.tree : []) {
    if (f?.type === "blob" && f.mode !== "120000" && typeof f.path === "string" && isSafe(f.path) && Number(f.size ?? 0) <= MAX_FILE) files[f.path] = f.sha;
  }
  return { tree, files };
}

async function download(gh: Github, link: Link, sha: string): Promise<string | null> {
  const blob = await gh("GET", `/repos/${link.repo}/git/blobs/${sha}`);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(decodeBase64(String(blob?.content ?? "").replace(/\s/g, "")));
  } catch {
    return null; // not text
  }
}

/** One commit with the given changes (null removes a file). `fresh` starts from an empty folder. */
async function commit(gh: Github, link: Link, parent: string, tree: string, changes: Record<string, string | null>, message: string, fresh: boolean) {
  let base: string | undefined = fresh ? undefined : tree;
  let part: Body[] = [];
  let size = 0;
  const send = async () => {
    if (!part.length) return;
    base = (await gh("POST", `/repos/${link.repo}/git/trees`, { ...(base ? { base_tree: base } : {}), tree: part }))?.sha;
    part = [];
    size = 0;
  };
  for (const [path, content] of Object.entries(changes)) {
    if (part.length && size + (content?.length ?? 0) > CHUNK) await send();
    part.push({ path, mode: "100644", type: "blob", ...(content === null ? { sha: null } : { content }) });
    size += content?.length ?? 100;
  }
  await send();
  const made = await gh("POST", `/repos/${link.repo}/git/commits`, { message, tree: base, parents: [parent] });
  await gh("PATCH", `/repos/${link.repo}/git/refs/heads/${encodeURIComponent(link.branch)}`, { sha: made?.sha, force: false });
  return made?.sha as string;
}

const shown = (l: Link) => ({
  repo: l.repo, url: l.url, branch: l.branch, private: l.is_private, autoSync: l.auto_sync, lastCommit: l.last_commit, lastSyncedAt: l.last_synced_at, lastError: l.last_error,
});

async function ownProject(userId: string, id: unknown) {
  const p = ok(await db.from("projects").select("id, name, files, updated_at").eq("id", uuid(id, "project")).eq("owner_id", userId).maybeSingle()) as { id: string; name: string; files: Files; updated_at: string } | null;
  if (!p) throw new Fail(404, "This project was not found.");
  return p;
}
const linkOf = async (projectId: string) => ok(await db.from("project_git").select("*").eq("project_id", projectId).maybeSingle()) as Link | null;

async function accountOf(userId: string) {
  const account = await connectionOf(userId, "github");
  if (!account) throw new Fail(400, "Connect GitHub first.", "not_connected");
  return githubFor(userId, account);
}

interface SyncOptions {
  /** Which version to keep where both sides changed a file */
  keep?: "mine" | "theirs";
  /** After a change by the AI: only send, never touch the open project */
  auto?: boolean;
  fresh?: boolean;
  message?: string;
}

async function sync(gh: Github, project: { id: string; files: Files; updated_at: string }, link: Link, o: SyncOptions) {
  const mine = Object.fromEntries(Object.entries(project.files ?? {}).filter(([p, c]) => typeof c === "string" && isSafe(p)));
  if (!Object.keys(mine).length) throw new Fail(400, "This project has no files yet.");
  const local = await fingerprints(mine);
  const head = await headOf(gh, link, o.fresh);
  const unchanged = !o.fresh && head === link.last_commit;
  const base = link.last_files ?? {};
  const remote = unchanged ? { tree: "", files: base } : await remoteFiles(gh, link, head);

  const toSend: string[] = [];
  const toTake: string[] = [];
  const conflicts: string[] = [];
  if (o.fresh) toSend.push(...Object.keys(local));
  else {
    for (const p of new Set([...Object.keys(local), ...Object.keys(remote.files), ...Object.keys(base)])) {
      const [l, r, b] = [local[p], remote.files[p], base[p]];
      if (l === r) continue;
      if (r === b) toSend.push(p);
      else if (l === b) toTake.push(p);
      else if (o.keep === "mine") toSend.push(p);
      else if (o.keep === "theirs") toTake.push(p);
      else conflicts.push(p);
    }
  }
  // Nothing is changed until the person chose; an automatic sync tries again next time
  if (conflicts.length && !o.auto) return { sent: 0, received: 0, conflicts: conflicts.sort(), skipped: [] as string[], commit: link.last_commit, link: shown(link) };

  // From GitHub into the project
  const next: Files = { ...mine };
  const taken: string[] = [];
  const skipped: string[] = [];
  if (toTake.length && !o.auto) {
    if (toTake.length > MAX_FETCH) throw new Fail(400, `More than ${MAX_FETCH} files changed on GitHub. That is too much for one sync.`, "too_large");
    for (let i = 0; i < toTake.length; i += 8) {
      await Promise.all(toTake.slice(i, i + 8).map(async (p) => {
        const sha = remote.files[p];
        if (!sha) delete next[p];
        else {
          const text = await download(gh, link, sha);
          if (text === null) return void skipped.push(p);
          next[p] = text;
        }
        taken.push(p);
      }));
    }
    if (mine["index.html"] !== undefined && next["index.html"] === undefined) throw new Fail(400, "GitHub no longer has the app's index.html, so nothing was changed here.", "unsafe");
    if (Object.values(next).reduce((n, c) => n + c.length, 0) > MAX_PROJECT) throw new Fail(400, "With these changes the app would be larger than 6 MB.", "too_large");
    if (taken.length) {
      const files = { ...project.files };
      for (const p of taken) next[p] === undefined ? delete files[p] : (files[p] = next[p]);
      const saved = ok(await db.from("projects").update({ files, file_count: Object.keys(files).length }).eq("id", project.id).eq("updated_at", project.updated_at).select("id"));
      if (!saved?.length) throw new Fail(409, "The app was saved while syncing. Sync again.", "project_changed");
    }
  }

  // From the project to GitHub
  let last = head;
  if (toSend.length) {
    const tree = unchanged ? ((await gh("GET", `/repos/${link.repo}/git/commits/${head}`))?.tree?.sha as string) : remote.tree;
    const changes = Object.fromEntries(toSend.sort().map((p) => [p, mine[p] ?? null]));
    last = await commit(gh, link, head, tree, changes, o.message || "Update from AI Studio", !!o.fresh);
  }

  // What both sides agree on now; files still waiting keep their old fingerprint
  const agreed: Files = { ...base };
  for (const p of new Set([...Object.keys(local), ...Object.keys(remote.files), ...Object.keys(base)])) {
    if (skipped.includes(p)) continue;
    const sent = toSend.includes(p);
    const got = taken.includes(p);
    if (!sent && !got && local[p] !== remote.files[p] && !o.fresh) continue;
    const id = sent ? local[p] : got ? remote.files[p] : local[p];
    if (id === undefined) delete agreed[p];
    else agreed[p] = id;
  }
  const waiting = (o.auto && (toTake.length > 0 || conflicts.length > 0)) || skipped.length > 0;
  const change = {
    last_commit: waiting ? null : last,
    last_files: agreed,
    last_synced_at: new Date().toISOString(),
    last_error: o.auto && conflicts.length ? `Changed here and on GitHub: ${conflicts.slice(0, 5).join(", ")}${conflicts.length > 5 ? "…" : ""}`.slice(0, 500) : null,
  };
  const row = ok(await db.from("project_git").update(change).eq("project_id", link.project_id).select("*").single()) as Link;
  return { sent: toSend.length, received: taken.length, conflicts: conflicts.sort(), skipped: skipped.sort(), commit: last, link: shown(row) };
}

export async function gitOwnerActions(userId: string, action: string, body: Body) {
  switch (action) {
    /** Only what AI Studio knows itself: quick, for the builder */
    case "owner.git_link": {
      const link = isUuid(body.projectId) ? await linkOf(body.projectId) : null;
      return { link: link && link.owner_id === userId ? shown(link) : null };
    }

    case "owner.git_status": {
      const link = isUuid(body.projectId) ? await linkOf(body.projectId) : null;
      const mine = link && link.owner_id === userId ? link : null;
      const account = await connectionOf(userId, "github");
      if (!account) return { connected: false, account: null, link: mine && shown(mine), behind: false };
      const gh = githubFor(userId, account);
      try {
        const [me, head] = await Promise.all([
          gh("GET", "/user"),
          mine ? headOf(gh, mine).catch((e) => {
            if (e instanceof GithubError && e.status === 404) return null;
            throw e;
          }) : null,
        ]);
        return { connected: true, account: str(me?.login, 60) || null, link: mine && shown(mine), behind: !!mine && !!head && head !== mine.last_commit, missing: !!mine && head === null };
      } catch (e) {
        if (e instanceof GithubError && e.status === 401) return { connected: false, account: null, link: mine && shown(mine), behind: false };
        return explain(e);
      }
    }

    case "owner.git_create": {
      const project = await ownProject(userId, body.projectId);
      if (await linkOf(project.id)) throw new Fail(409, "This project already has a repository.");
      const name = str(body.name, 100).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
      if (!name) throw new Fail(400, "Give the repository a name with letters or numbers.");
      const gh = await accountOf(userId);
      let repo: any;
      try {
        repo = await gh("POST", "/user/repos", { name, private: body.private !== false, auto_init: true, description: `${project.name}, built with AI Studio`.slice(0, 300) });
      } catch (e) {
        if (e instanceof GithubError && e.status === 422) throw new Fail(409, `You already have a repository called "${name}" on GitHub. Choose another name.`, "name_taken");
        return explain(e);
      }
      const link = ok(await db.from("project_git").insert({
        project_id: project.id, owner_id: userId, repo: repo.full_name, url: repo.html_url, branch: repo.default_branch || "main", is_private: !!repo.private,
      }).select("*").single()) as Link;
      try {
        return await sync(gh, project, link, { fresh: true, message: "First version from AI Studio" });
      } catch (e) {
        // The repository exists; the person can sync again from the page
        const reason = e instanceof GithubError || e instanceof Fail ? e.message : "The first sync didn't finish.";
        await db.from("project_git").update({ last_error: reason.slice(0, 500) }).eq("project_id", project.id);
        return explain(e);
      }
    }

    case "owner.git_sync": {
      const project = await ownProject(userId, body.projectId);
      const link = await linkOf(project.id);
      if (!link) throw new Fail(404, "This project has no repository yet.");
      const gh = await accountOf(userId);
      const never = !link.last_synced_at;
      try {
        return await sync(gh, project, link, {
          keep: body.keep === "mine" || body.keep === "theirs" ? body.keep : undefined,
          auto: body.auto === true && !never,
          fresh: never,
          message: str(body.message, 200).split("\n")[0],
        });
      } catch (e) {
        if (e instanceof GithubError) await db.from("project_git").update({ last_error: e.message.slice(0, 500) }).eq("project_id", project.id);
        return explain(e);
      }
    }

    case "owner.git_settings": {
      const project = await ownProject(userId, body.projectId);
      const row = ok(await db.from("project_git").update({ auto_sync: body.autoSync === true }).eq("project_id", project.id).select("*").maybeSingle()) as Link | null;
      if (!row) throw new Fail(404, "This project has no repository yet.");
      return { link: shown(row) };
    }

    case "owner.git_disconnect": {
      const project = await ownProject(userId, body.projectId);
      ok(await db.from("project_git").delete().eq("project_id", project.id).select("project_id"));
      return { ok: true };
    }
  }
  return undefined;
}

/** Used only by the tests */
export const inner = { fingerprint, isSafe };
