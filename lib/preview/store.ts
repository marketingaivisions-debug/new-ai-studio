import { createHash, randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';

/**
 * The files of each live preview, kept by AI Studio itself (no outside preview service).
 *
 * A preview is a set of text files (the app's code). They live in memory while someone works on them and
 * are also written to the server's disk, so a preview keeps working after the server restarts. The saved
 * project (Supabase `projects.files`) stays the lasting copy; a preview on disk is removed after a few days
 * without use, and opening the project again makes a new one in a moment.
 */

export interface PreviewRecord {
  readonly id: string;
  /** Whose preview it is (their sign-in id), so it can be handed back to them after a server restart */
  owner: string | null;
  files: Map<string, string>;
  /** Goes up on every change, so a built page is only reused while nothing changed */
  version: number;
  touched: number;
  /** Never written to the server's disk: gone when it is dropped or the server restarts (guest visits) */
  memoryOnly?: boolean;
}

/** Longest a whole preview may be (the same order as a saved project) */
export const MAX_PREVIEW_BYTES = 8 * 1024 * 1024;
/** Previews nobody opened for this long are removed from the server's disk */
const KEEP_ON_DISK_MS = 3 * 24 * 3600_000;
/** Previews nobody opened for this long leave the server's memory (they load again from disk) */
const KEEP_IN_MEMORY_MS = 2 * 3600_000;
const SAVE_DELAY_MS = 400;

const ID = /^pv[0-9a-f]{30}$/;
export const isPreviewId = (id: unknown): id is string => typeof id === 'string' && ID.test(id);
export const newPreviewId = () => `pv${randomBytes(15).toString('hex')}`;

/** Where the preview is shown: a page of AI Studio itself, served by app/preview/[id] */
export const previewPath = (id: string) => `/preview/${id}/`;

/** The preview address the server itself can open (for pictures of the page and checks) */
export function serverPreviewUrl(url: string) {
  if (!url.startsWith('/')) return url;
  return `http://127.0.0.1:${process.env.PORT || 3000}${url}`;
}

function dataDir() {
  return path.join(process.env.AI_STUDIO_DATA_DIR || path.join(os.tmpdir(), 'ai-studio'), 'previews');
}
const fileOf = (id: string) => path.join(dataDir(), `${id}.json`);

// On globalThis: every route bundle in this server process sees the same previews
type Store = { records: Map<string, PreviewRecord>; timers: Map<string, ReturnType<typeof setTimeout>>; lastCleanup: number };
const shared = globalThis as typeof globalThis & { __aiStudioPreviews?: Store };
const store: Store = (shared.__aiStudioPreviews ??= { records: new Map(), timers: new Map(), lastCleanup: 0 });

/**
 * A path inside the app, the same however it was written ("/home/user/app/src/App.jsx", "./src/App.jsx",
 * "src\\App.jsx" all give "src/App.jsx"). Refuses anything that would leave the app.
 */
export function appFilePath(p: string): string {
  const clean = String(p || '')
    .replace(/\\/g, '/')
    .replace(/^\/(home\/user\/app|vercel\/sandbox)(\/|$)/, '')
    .replace(/^(\.\/)+/, '')
    .replace(/^\/+/, '')
    .replace(/\/{2,}/g, '/')
    .replace(/\/$/, '');
  if (!clean || clean === '.') return '';
  if (clean.split('/').some((part) => part === '..' || part === '.')) throw new Error(`Path is outside the app: ${p}`);
  return clean;
}

const sizeOf = (files: Map<string, string>) => {
  let n = 0;
  for (const [k, v] of files) n += k.length + v.length;
  return n;
};

function scheduleSave(rec: PreviewRecord) {
  if (rec.memoryOnly) return;
  const old = store.timers.get(rec.id);
  if (old) clearTimeout(old);
  const timer = setTimeout(() => {
    store.timers.delete(rec.id);
    void saveNow(rec).catch((e) => console.warn('[preview] could not keep a preview on disk:', (e as Error).message));
  }, SAVE_DELAY_MS);
  timer.unref?.();
  store.timers.set(rec.id, timer);
}

async function saveNow(rec: PreviewRecord) {
  await fs.mkdir(dataDir(), { recursive: true });
  const target = fileOf(rec.id);
  const tmp = `${target}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify({ version: rec.version, owner: rec.owner, files: Object.fromEntries(rec.files) }));
  await fs.rename(tmp, target);
}

/** Forgets previews in memory that nobody used for a while, and old ones on disk */
function tidy() {
  const now = Date.now();
  for (const [id, rec] of store.records) {
    if (now - rec.touched > KEEP_IN_MEMORY_MS && !store.timers.has(id)) store.records.delete(id);
  }
  if (now - store.lastCleanup < 3600_000) return;
  store.lastCleanup = now;
  void (async () => {
    try {
      for (const name of await fs.readdir(dataDir())) {
        if (!/^pv[0-9a-f]{30}\.json$/.test(name)) continue;
        const full = path.join(dataDir(), name);
        const { mtimeMs } = await fs.stat(full);
        if (now - mtimeMs > KEEP_ON_DISK_MS && !store.records.has(name.slice(0, -5))) await fs.rm(full, { force: true });
      }
    } catch {}
  })();
}

/** A new, empty preview */
export function createPreview(owner: string | null = null, memoryOnly = false): PreviewRecord {
  tidy();
  const rec: PreviewRecord = { id: newPreviewId(), owner, files: new Map(), version: 1, touched: Date.now(), memoryOnly };
  store.records.set(rec.id, rec);
  scheduleSave(rec);
  return rec;
}

/** A preview by its id: from memory, or from the server's disk after a restart */
export async function loadPreview(id: string): Promise<PreviewRecord | null> {
  if (!isPreviewId(id)) return null;
  const known = store.records.get(id);
  if (known) {
    known.touched = Date.now();
    return known;
  }
  try {
    const raw = JSON.parse(await fs.readFile(fileOf(id), 'utf8')) as { version?: number; owner?: string | null; files?: Record<string, string> };
    const files = new Map<string, string>();
    for (const [k, v] of Object.entries(raw.files || {})) if (typeof v === 'string') files.set(k, v);
    const rec: PreviewRecord = { id, owner: raw.owner ?? null, files, version: (raw.version || 1) + 1, touched: Date.now() };
    // Someone else may have loaded it meanwhile
    const again = store.records.get(id);
    if (again) return again;
    store.records.set(id, rec);
    // Marks it as used, so the clean-up of old previews keeps it
    void fs.utimes(fileOf(id), new Date(), new Date()).catch(() => {});
    return rec;
  } catch {
    return null;
  }
}

export function writePreviewFile(rec: PreviewRecord, filePath: string, content: string) {
  const p = appFilePath(filePath);
  if (!p) throw new Error('A file needs a name');
  const before = rec.files.get(p);
  if (before === content) return;
  const grows = content.length - (before?.length ?? -p.length);
  if (grows > 0 && sizeOf(rec.files) + grows > MAX_PREVIEW_BYTES) {
    throw new Error('The app is larger than 8 MB of code, so this file was not added. Remove large files and try again.');
  }
  rec.files.set(p, content);
  rec.version++;
  rec.touched = Date.now();
  scheduleSave(rec);
}

export function deletePreviewFile(rec: PreviewRecord, filePath: string) {
  const p = appFilePath(filePath);
  if (!p || !rec.files.delete(p)) return;
  rec.version++;
  rec.touched = Date.now();
  scheduleSave(rec);
}

// Each person's latest preview, so it can be handed back to them after the server restarts
const ownerFile = (owner: string) => path.join(dataDir(), `owner-${createHash('sha256').update(owner).digest('hex').slice(0, 32)}.txt`);

export async function rememberOwnerPreview(owner: string, id: string) {
  try {
    await fs.mkdir(dataDir(), { recursive: true });
    await fs.writeFile(ownerFile(owner), id);
  } catch {}
}

/** This person's latest preview, if it is still on the server and is theirs */
export async function ownerPreview(owner: string): Promise<PreviewRecord | null> {
  try {
    const id = (await fs.readFile(ownerFile(owner), 'utf8')).trim();
    const rec = await loadPreview(id);
    return rec && rec.owner === owner ? rec : null;
  } catch {
    return null;
  }
}

/** Removes a memory-only preview for good: its address stops working at once */
export function dropPreview(id: string) {
  if (store.records.get(id)?.memoryOnly) store.records.delete(id);
}

/** Takes a preview out of memory; its files stay on disk for a few days, so its address keeps working */
export function releasePreview(id: string) {
  const rec = store.records.get(id);
  const timer = store.timers.get(id);
  if (timer && rec) {
    clearTimeout(timer);
    store.timers.delete(id);
    void saveNow(rec).catch(() => {});
  }
  store.records.delete(id);
}
