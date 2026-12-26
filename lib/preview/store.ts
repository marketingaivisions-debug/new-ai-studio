import { createHash, randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { freeDiskSpace } from '@/lib/server/disk-space';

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

const dataRoot = () => process.env.AI_STUDIO_DATA_DIR || path.join(os.tmpdir(), 'ai-studio');
const dataDir = () => path.join(dataRoot(), 'previews');
/** Used while the lasting disk is full: previews kept here work until the server restarts */
const spareDir = () => path.join(os.tmpdir(), 'ai-studio-spare', 'previews');
const nameOf = (id: string) => `${id}.json`;

/** Writes a whole file or nothing, so a full disk never leaves half a preview behind */
async function writeWhole(dir: string, name: string, text: string) {
  await fs.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `${name}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
  try {
    await fs.writeFile(tmp, text);
    await fs.rename(tmp, path.join(dir, name));
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

async function keep(name: string, text: string) {
  try {
    await writeWhole(dataDir(), name, text);
    await fs.rm(path.join(spareDir(), name), { force: true }).catch(() => {});
  } catch (e) {
    console.warn('[preview] the lasting disk could not keep a preview, using the spare one:', (e as Error).message);
    if ((e as NodeJS.ErrnoException).code === 'ENOSPC') cleanDisk(60_000);
    await writeWhole(spareDir(), name, text);
  }
}

/** The newest copy of a kept file, and where it is */
async function readKept(name: string): Promise<{ file: string; text: string } | null> {
  const copies = await Promise.all(
    [dataDir(), spareDir()].map(async (dir) => {
      const file = path.join(dir, name);
      const at = await fs.stat(file).then((s) => s.mtimeMs, () => -1);
      return { file, at };
    }),
  );
  for (const { file, at } of copies.sort((a, b) => b.at - a.at)) {
    if (at < 0) continue;
    const text = await fs.readFile(file, 'utf8').catch(() => '');
    if (text.trim()) return { file, text };
  }
  return null;
}

// On globalThis: every route bundle in this server process sees the same previews
type Store = { records: Map<string, PreviewRecord>; timers: Map<string, ReturnType<typeof setTimeout>>; lastCleanup: number; lastDiskClean?: number };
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
  const old = store.timers.get(rec.id);
  if (old) clearTimeout(old);
  const timer = setTimeout(() => {
    store.timers.delete(rec.id);
    void saveNow(rec).catch((e) => console.warn('[preview] could not keep a preview on disk:', (e as Error).message));
  }, SAVE_DELAY_MS);
  timer.unref?.();
  store.timers.set(rec.id, timer);
}

const saveNow = (rec: PreviewRecord) => keep(nameOf(rec.id), JSON.stringify({ version: rec.version, owner: rec.owner, files: Object.fromEntries(rec.files) }));

/** Clears leftovers from the lasting disk, at most once in `every` */
function cleanDisk(every: number) {
  const now = Date.now();
  if (now - (store.lastDiskClean ?? 0) < every) return;
  store.lastDiskClean = now;
  void freeDiskSpace(dataRoot());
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
    for (const dir of [dataDir(), spareDir()]) {
      try {
        for (const name of await fs.readdir(dir)) {
          if (!/^pv[0-9a-f]{30}\.json$/.test(name)) continue;
          const full = path.join(dir, name);
          const { mtimeMs } = await fs.stat(full);
          if (now - mtimeMs > KEEP_ON_DISK_MS && !store.records.has(name.slice(0, -5))) await fs.rm(full, { force: true });
        }
      } catch {}
    }
    cleanDisk(6 * 3600_000);
  })();
}

/** A new, empty preview */
export function createPreview(owner: string | null = null): PreviewRecord {
  tidy();
  const rec: PreviewRecord = { id: newPreviewId(), owner, files: new Map(), version: 1, touched: Date.now() };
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
    const kept = await readKept(nameOf(id));
    if (!kept) return null;
    const raw = JSON.parse(kept.text) as { version?: number; owner?: string | null; files?: Record<string, string> };
    const files = new Map<string, string>();
    for (const [k, v] of Object.entries(raw.files || {})) if (typeof v === 'string') files.set(k, v);
    const rec: PreviewRecord = { id, owner: raw.owner ?? null, files, version: (raw.version || 1) + 1, touched: Date.now() };
    // Someone else may have loaded it meanwhile
    const again = store.records.get(id);
    if (again) return again;
    store.records.set(id, rec);
    // Marks it as used, so the clean-up of old previews keeps it
    void fs.utimes(kept.file, new Date(), new Date()).catch(() => {});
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
const ownerFile = (owner: string) => `owner-${createHash('sha256').update(owner).digest('hex').slice(0, 32)}.txt`;

export async function rememberOwnerPreview(owner: string, id: string) {
  try {
    await keep(ownerFile(owner), id);
  } catch {}
}

/** This person's latest preview, if it is still on the server and is theirs */
export async function ownerPreview(owner: string): Promise<PreviewRecord | null> {
  try {
    const id = (await readKept(ownerFile(owner)))?.text.trim();
    if (!id) return null;
    const rec = await loadPreview(id);
    return rec && rec.owner === owner ? rec : null;
  } catch {
    return null;
  }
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
