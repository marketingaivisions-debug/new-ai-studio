// The owner's Cloud pages: tables, visitors' accounts, sign-in settings, files, backups and upkeep.

import {
  type App, type Body, EMAIL, Fail, LIMITS,
  authSettings, clamp, cleanData, countOf, db, decodeBase64, encodeBase64, flat, kindOf, object, ok, paging, period, rpc, saveSettings, sameText, str, uploadLimit, uuid, uuids,
} from "./core.ts";
import { siteOrigins } from "./payments.ts";

const REGION = "Mumbai, India (ap-south-1)";

// ---------------------------------------------------------------- passwords (PBKDF2-SHA256, 100k rounds, a salt per person)

export async function hashPassword(password: string, salt = crypto.getRandomValues(new Uint8Array(16)), rounds = 100_000) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, key, 256);
  return `pbkdf2$${rounds}$${encodeBase64(salt)}$${encodeBase64(new Uint8Array(bits))}`;
}
export async function checkPassword(password: string, stored: string) {
  const [, rounds, salt] = stored.split("$");
  return sameText(await hashPassword(password, decodeBase64(salt), Number(rounds)), stored);
}

// ---------------------------------------------------------------- files
//
// Files live in two storage buckets: one anyone can read and one opened only with short-lived links.
//   <app>/<id>-<name>            the app's own uploads (what files.upload() uses without a bucket)
//   <app>/<bucket>/<owner>.<id>-<name>   a bucket the owner made; <owner> is the visitor who uploaded it

export const MIME = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "application/pdf", "text/plain", "text/csv", "application/json", "audio/mpeg", "audio/wav", "video/mp4", "video/webm"]);
export const UPLOADS = "uploads";
const BUCKET = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const LINK_SECONDS = 3600;

export async function bucketFor(app: App, name: string) {
  if (!name || name === UPLOADS) return { name: UPLOADS, is_public: true, folder: app.id, store: "app-files" };
  if (!BUCKET.test(name)) throw new Fail(400, "Unknown bucket.", "no_bucket");
  const row = ok(await db.from("app_buckets").select("name, is_public").eq("app_id", app.id).eq("name", name).maybeSingle()) as { name: string; is_public: boolean } | null;
  if (!row) throw new Fail(404, `This app has no bucket called "${name}". Its owner can add it in AI Studio (More, Cloud, Storage).`, "no_bucket");
  return { ...row, folder: `${app.id}/${row.name}`, store: row.is_public ? "app-files" : "app-private" };
}

export async function storeFile(app: App, uploader: string, body: Body) {
  const type = str(body.type, 100).split(";")[0];
  if (!MIME.has(type)) throw new Fail(415, "This file type can't be uploaded (images, PDF, text, CSV, audio and video only).", "bad_type");
  if (typeof body.base64 !== "string") throw new Fail(400, "Missing file.");
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64(body.base64);
  } catch {
    throw new Fail(400, "The file did not arrive complete.");
  }
  const most = uploadLimit(app);
  if (bytes.length > most) throw new Fail(413, `Files can be ${most >= 1024 * 1024 ? `${+(most / 1024 / 1024).toFixed(1)} MB` : `${Math.round(most / 1024)} KB`} at most.`, "too_large");
  const bucket = await bucketFor(app, str(body.bucket, 63));
  const used = Number((await rpc("app_file_bytes", { p_app: app.id })) ?? 0);
  if (used + bytes.length > LIMITS.appFileBytes) throw new Fail(403, "This app has reached its file storage limit.", "limit");
  const safe = (str(body.name, 120) || "file").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+/, "") || "file";
  const path = bucket.name === UPLOADS ? `${app.id}/${crypto.randomUUID()}-${safe}` : `${bucket.folder}/${uploader}.${crypto.randomUUID().slice(0, 8)}-${safe}`;
  const { error } = await db.storage.from(bucket.store).upload(path, bytes, { contentType: type, upsert: false });
  if (error) throw new Fail(400, error.message);
  return { url: bucket.is_public ? db.storage.from(bucket.store).getPublicUrl(path).data.publicUrl : await temporaryLink(path), path, private: !bucket.is_public };
}

export async function temporaryLink(path: string) {
  const { data, error } = await db.storage.from("app-private").createSignedUrl(path, LINK_SECONDS);
  if (error || !data) throw new Fail(404, "This file was not found.", "not_found");
  return data.signedUrl as string;
}

/** Removes every file under a folder, a page at a time */
async function emptyFolder(store: string, folder: string) {
  for (let i = 0; i < 100; i++) {
    const { data, error } = await db.storage.from(store).list(folder, { limit: 100 });
    if (error) throw new Fail(502, error.message);
    const files = (data ?? []).filter((f: any) => f.id);
    if (!files.length) return;
    const gone = await db.storage.from(store).remove(files.map((f: any) => `${folder}/${f.name}`));
    if (gone.error) throw new Fail(502, gone.error.message);
  }
}

// ---------------------------------------------------------------- the owner's actions

const search = (v: unknown) => str(v, 100).replace(/["\\%,()*]/g, "");

/** "shop.example.com/thanks" → "https://shop.example.com/thanks"; keeps one * at the end */
function cleanAddress(v: unknown, what: string) {
  const text = str(v, 300);
  if (!text) return "";
  const any = text.endsWith("*");
  try {
    const url = new URL((/^https?:\/\//i.test(text) ? text : `https://${text}`).replace(/\*$/, ""));
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    if (url.protocol === "http:" && !/^(localhost|127\.0\.0\.1)$/.test(url.hostname)) throw new Error();
    return `${url.origin}${url.pathname.replace(/\/$/, "")}${any ? "/*" : ""}`.replace("//*", "/*");
  } catch {
    throw new Fail(400, `${what}: enter a full address that starts with https://`);
  }
}

export async function dataOwnerActions(app: App, action: string, body: Body) {
  switch (action) {
    // ---- tables
    case "owner.rows": {
      const { name } = kindOf(body.collection);
      const { size, from } = paging(body);
      const filters = (Array.isArray(body.filters) ? body.filters : []).slice(0, 10).map((f) => {
        const x = object(f);
        const op = str(x.op, 20);
        if (!["is", "is_not", "contains", "more", "less", "empty", "not_empty"].includes(op)) throw new Fail(400, "Unknown filter.");
        return { field: str(x.field, 100), op, value: str(x.value, 500) };
      });
      const out = await rpc<any>("app_rows", {
        p_app: app.id, p_collection: name, p_filters: filters, p_sort: str(body.sort, 100) || "created_at", p_desc: body.desc !== false, p_limit: size, p_offset: from,
      });
      return { total: out.total, fields: out.fields, items: out.items };
    }

    case "owner.save_row": {
      const { name } = kindOf(body.collection);
      const data = cleanData(body.data);
      if (body.id) {
        const row = ok(await db.from("app_records").update({ data, updated_at: new Date().toISOString() }).eq("app_id", app.id).eq("collection", name).eq("id", uuid(body.id)).select("id, data, created_at, updated_at, created_by"));
        if (!row?.length) throw new Fail(404, "This row no longer exists.");
        return { item: flat(row[0]) };
      }
      const have = await countOf(db.from("app_records").select("id", { count: "exact", head: true }).eq("app_id", app.id));
      if (have >= LIMITS.recordsPerApp) throw new Fail(403, "This app has reached its storage limit.", "limit");
      const row = ok(await db.from("app_records").insert({ app_id: app.id, collection: name, data, source: "studio" }).select("id, data, created_at, updated_at, created_by").single());
      return { item: flat(row as any) };
    }

    case "owner.delete_rows": {
      const { name } = kindOf(body.collection);
      const gone = ok(await db.from("app_records").delete().eq("app_id", app.id).eq("collection", name).in("id", uuids(body.ids)).select("id"));
      return { deleted: gone?.length ?? 0 };
    }

    // Names used by the builder's earlier Cloud tab, which may still be open in someone's browser
    case "owner.records": {
      const { name } = kindOf(body.collection);
      const rows = ok(await db.from("app_records").select("id, data, created_at, updated_at, created_by").eq("app_id", app.id).eq("collection", name).order("created_at", { ascending: false }).limit(clamp(body.limit, 50, 1, 200)));
      return { items: (rows ?? []).map((r: any) => flat(r)) };
    }

    case "owner.delete_record":
      ok(await db.from("app_records").delete().eq("app_id", app.id).eq("id", uuid(body.id)).select("id"));
      return { ok: true };

    case "owner.delete_file":
      return await dataOwnerActions(app, "owner.delete_files", { paths: [body.path] });

    case "owner.optimize":
      return await rpc("app_optimize", { p_app: app.id, p_run: body.run === true });

    // ---- backups
    case "owner.backups":
      return { backups: ok(await db.from("app_backups").select("id, kind, records, users, bytes, created_at").eq("app_id", app.id).order("created_at", { ascending: false })) };

    case "owner.backup_now": {
      const out = await rpc<{ id?: string; skipped?: string }>("app_backup_take", { p_app: app.id, p_kind: "manual" });
      if (out.skipped === "empty") throw new Fail(400, "There is nothing to back up yet.");
      if (out.skipped === "too_large") throw new Fail(400, "This app's data is over 40 MB, so it can't be copied here. Export its tables as CSV instead.");
      return out;
    }

    case "owner.restore_backup": {
      const { data, error } = await db.rpc("app_backup_restore", { p_app: app.id, p_backup: uuid(body.id, "backup") });
      if (error) {
        if (error.code === "P0001" || error.code === "P0002") throw new Fail(400, error.message);
        throw error;
      }
      return data;
    }

    // ---- visitors' accounts
    case "owner.users": {
      const { size, from } = paging(body);
      let q = db.from("app_users").select("id, email, name, is_admin, is_guest, created_at, last_sign_in_at", { count: "exact" }).eq("app_id", app.id);
      const text = search(body.search);
      if (text) q = q.or(`email.ilike."%${text}%",name.ilike."%${text}%"`);
      const res = await q.order("created_at", { ascending: false }).range(from, from + size - 1);
      const users = ok(res) ?? [];
      return { users, total: res.count ?? users.length };
    }

    case "owner.signups":
      return { days: await rpc("app_signups", { p_app: app.id, ...period(body) }) };

    case "owner.add_user": {
      const email = str(body.email, 254).toLowerCase();
      const password = typeof body.password === "string" ? body.password : "";
      const least = authSettings(app).minPassword;
      if (!EMAIL.test(email)) throw new Fail(400, "Enter a valid email address.");
      if (password.length < least || password.length > 200) throw new Fail(400, `Use a password of at least ${least} characters.`);
      const have = await countOf(db.from("app_users").select("id", { count: "exact", head: true }).eq("app_id", app.id));
      if (have >= LIMITS.usersPerApp) throw new Fail(403, "This app has reached its account limit.", "limit");
      const { data, error } = await db.from("app_users")
        .insert({ app_id: app.id, email, name: str(body.name, 120) || null, password_hash: await hashPassword(password), is_admin: body.admin === true })
        .select("id, email, name, is_admin, is_guest, created_at, last_sign_in_at").single();
      if (error) {
        if (error.code === "23505") throw new Fail(409, "Someone already uses this email address in your app.");
        throw error;
      }
      return { user: data };
    }

    case "owner.set_password": {
      const password = typeof body.password === "string" ? body.password : "";
      const least = authSettings(app).minPassword;
      if (password.length < least || password.length > 200) throw new Fail(400, `Use a password of at least ${least} characters.`);
      const id = uuid(body.userId, "user");
      const saved = ok(await db.from("app_users").update({ password_hash: await hashPassword(password), failed_attempts: 0, locked_until: null }).eq("app_id", app.id).eq("id", id).eq("is_guest", false).select("id"));
      if (!saved?.length) throw new Fail(404, "This account no longer exists.");
      // Whoever was signed in with the old password has to sign in again
      ok(await db.from("app_sessions").delete().eq("app_id", app.id).eq("user_id", id).select("user_id"));
      return { ok: true };
    }

    case "owner.set_admin":
      ok(await db.from("app_users").update({ is_admin: body.admin === true }).eq("app_id", app.id).eq("id", uuid(body.userId, "user")).eq("is_guest", false).select("id"));
      return { ok: true };

    case "owner.delete_user":
      ok(await db.from("app_users").delete().eq("app_id", app.id).eq("id", uuid(body.userId, "user")).select("id"));
      return { ok: true };

    case "owner.auth_settings":
      return { settings: authSettings(app), own: await siteOrigins(app) };

    case "owner.save_auth_settings": {
      const now = authSettings(app);
      const want = object(body.settings);
      const redirects = Array.isArray(want.redirects) ? [...new Set(want.redirects.map((r) => cleanAddress(r, "Return address")).filter(Boolean))] : now.redirects;
      if (redirects.length > 50) throw new Fail(400, "You can add 50 addresses.");
      const bool = (v: unknown, old: boolean) => (typeof v === "boolean" ? v : old);
      const next = {
        email: bool(want.email, now.email),
        signups: bool(want.signups, now.signups),
        guests: bool(want.guests, now.guests),
        minPassword: clamp(want.minPassword, now.minPassword, 8, 64),
        siteUrl: typeof want.siteUrl === "string" ? cleanAddress(want.siteUrl, "Site address").replace(/\/?\*$/, "") : now.siteUrl,
        redirects,
      };
      await saveSettings(app, { auth: next });
      return { settings: next, own: await siteOrigins(app) };
    }

    // ---- files
    case "owner.buckets": {
      const [rows, sizes] = await Promise.all([
        db.from("app_buckets").select("name, is_public, created_at").eq("app_id", app.id).order("created_at"),
        rpc<{ bucket: string; files: number; bytes: number }[]>("app_bucket_files", { p_app: app.id }),
      ]);
      const size = (name: string) => sizes.find((s) => s.bucket === name);
      const made = (ok(rows) ?? []) as { name: string; is_public: boolean; created_at: string }[];
      return {
        uploadBytes: uploadLimit(app),
        uploadMost: LIMITS.fileBytes,
        buckets: [
          { name: UPLOADS, public: true, builtIn: true, files: Number(size("")?.files ?? 0), bytes: Number(size("")?.bytes ?? 0), created_at: null },
          ...made.map((b) => ({ name: b.name, public: b.is_public, builtIn: false, files: Number(size(b.name)?.files ?? 0), bytes: Number(size(b.name)?.bytes ?? 0), created_at: b.created_at })),
        ],
      };
    }

    case "owner.create_bucket": {
      const name = str(body.name, 70);
      if (!BUCKET.test(name) || name === UPLOADS) throw new Fail(400, "Use 3 to 63 lowercase letters, numbers and hyphens. It can't start or end with a hyphen.");
      const have = await countOf(db.from("app_buckets").select("id", { count: "exact", head: true }).eq("app_id", app.id));
      if (have >= LIMITS.bucketsPerApp) throw new Fail(400, `An app can have ${LIMITS.bucketsPerApp} buckets.`);
      const { error } = await db.from("app_buckets").insert({ app_id: app.id, name, is_public: body.public === true });
      if (error) {
        if (error.code === "23505") throw new Fail(409, "There is already a bucket with this name.");
        throw error;
      }
      return { ok: true };
    }

    case "owner.delete_bucket": {
      const bucket = await bucketFor(app, str(body.name, 63));
      if (bucket.name === UPLOADS) throw new Fail(400, "This bucket belongs to every app and can't be removed.");
      await emptyFolder(bucket.store, bucket.folder);
      ok(await db.from("app_buckets").delete().eq("app_id", app.id).eq("name", bucket.name).select("id"));
      return { ok: true };
    }

    case "owner.files": {
      const bucket = await bucketFor(app, str(body.bucket, 63));
      const { size, from } = paging({ size: 50, ...body });
      const { data, error } = await db.storage.from(bucket.store).list(bucket.folder, { limit: size, offset: from, sortBy: { column: "created_at", order: "desc" }, ...(search(body.search) ? { search: search(body.search) } : {}) });
      if (error) throw new Fail(502, error.message);
      // Folders have no id: they are other buckets
      const files = (data ?? []).filter((f: any) => f.id);
      const paths = files.map((f: any) => `${bucket.folder}/${f.name}`);
      const links = bucket.is_public || !paths.length ? [] : ((await db.storage.from(bucket.store).createSignedUrls(paths, LINK_SECONDS)).data ?? []);
      return {
        more: (data ?? []).length === size,
        files: files.map((f: any, i: number) => ({
          name: bucket.name === UPLOADS ? f.name.replace(/^[0-9a-f-]{36}-/, "") : f.name.replace(/^[^.]+\.[0-9a-f]{8}-/, ""),
          path: paths[i],
          size: f.metadata?.size ?? 0,
          type: f.metadata?.mimetype ?? "",
          created_at: f.created_at,
          url: bucket.is_public ? db.storage.from(bucket.store).getPublicUrl(paths[i]).data.publicUrl : (links[i] as any)?.signedUrl ?? "",
        })),
      };
    }

    case "owner.upload_file":
      return await storeFile(app, "studio", body);

    case "owner.delete_files": {
      const paths = Array.isArray(body.paths) ? body.paths.filter((p): p is string => typeof p === "string").slice(0, 100) : [];
      if (!paths.length || paths.some((p) => !p.startsWith(`${app.id}/`) || p.split("/").includes("..") || p.split("/").length > 3)) throw new Fail(400, "Invalid file.");
      const done = await Promise.all(["app-files", "app-private"].map((store) => db.storage.from(store).remove(paths)));
      const failed = done.find((d) => d.error);
      if (failed?.error) throw new Fail(502, failed.error.message);
      return { deleted: done.reduce((n, d) => n + (d.data?.length ?? 0), 0) };
    }

    case "owner.upload_limit": {
      const bytes = clamp(body.bytes, LIMITS.fileBytes, 1024, LIMITS.fileBytes);
      await saveSettings(app, { uploadBytes: bytes });
      return { uploadBytes: bytes };
    }

    // ---- upkeep
    case "owner.usage": {
      const u = await rpc<any>("app_usage", { p_app: app.id });
      return {
        records: Number(u.records), recordBytes: Number(u.recordBytes), recordLimit: LIMITS.recordsPerApp, users: Number(u.users), userLimit: LIMITS.usersPerApp,
        files: Number(u.files), fileBytes: Number(u.fileBytes), fileLimit: LIMITS.appFileBytes, uploadBytes: uploadLimit(app), version: u.version, region: REGION, paused: !!app.paused_at, created_at: app.created_at,
      };
    }

    case "owner.pause": {
      const paused_at = body.paused === true ? new Date().toISOString() : null;
      ok(await db.from("app_backends").update({ paused_at }).eq("id", app.id).select("id"));
      return { paused: !!paused_at };
    }

    case "owner.remove_backend": {
      if (str(body.confirm, 100) !== app.name.trim()) throw new Fail(400, "Type the name exactly as shown to remove it.");
      const made = (ok(await db.from("app_buckets").select("name, is_public").eq("app_id", app.id)) ?? []) as { name: string; is_public: boolean }[];
      for (const b of made) await emptyFolder(b.is_public ? "app-files" : "app-private", `${app.id}/${b.name}`);
      await emptyFolder("app-files", app.id);
      ok(await db.from("app_backends").delete().eq("id", app.id).select("id"));
      return { ok: true };
    }
  }
  return undefined;
}
