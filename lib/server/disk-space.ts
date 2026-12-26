/**
 * Keeps the server's lasting disk (AI_STUDIO_DATA_DIR, a small Railway volume) from filling up. When it is full, previews
 * are lost at every restart and AI sign-ins can't be saved.
 *
 * Only leftovers are removed: half-written preview files, old files in the folders where the AI programs keep caches and
 * logs, and Antigravity's copies of finished runs. Sign-ins and settings are never touched. What takes the room is written to the server's log.
 */
import type { Dirent } from 'fs';
import { promises as fs } from 'fs';
import path from 'path';

const HOUR = 3600_000;
/** Folders of an AI program that only hold things it can make again */
const DISPOSABLE = new Set(['.cache', '.claude/debug', '.claude/shell-snapshots', '.codex/log', '.codex/logs', '.npm/_cacache', '.npm/_logs']);

/** One folder per person in each of these */
const PLAN_FOLDERS = ['ai-plans', 'codex-plans', 'antigravity-plans'];
/**
 * Antigravity keeps a copy of every run, whole prompt and answer included. AI Studio starts each run fresh and never opens
 * an old one (streamWithAntigravity), and no run lasts an hour.
 */
const FINISHED_RUNS = ['.gemini/antigravity-cli/conversations', '.gemini/antigravity-cli/brain'];

/** Sign-ins are tiny files: only big ones are worth removing, and never one whose name sounds like a sign-in */
const MIN_BYTES = 100 * 1024;
const PRIVATE = /auth|token|cred|key|secret|login|session|cookie|account/i;

const entries = (dir: string): Promise<Dirent[]> => fs.readdir(dir, { withFileTypes: true }).catch(() => []);

/** Removes the big files in a folder (never a link's target) that nobody changed for `age`; answers how many bytes went */
async function removeOld(dir: string, age: number): Promise<number> {
  let freed = 0;
  for (const e of await entries(dir)) {
    const full = path.join(dir, e.name);
    if (PRIVATE.test(e.name)) continue;
    if (e.isDirectory()) {
      freed += await removeOld(full, age);
    } else if (e.isFile()) {
      const s = await fs.lstat(full).catch(() => null);
      if (s && s.size >= MIN_BYTES && Date.now() - s.mtimeMs > age && (await fs.rm(full, { force: true }).then(() => true, () => false))) freed += s.size;
    }
  }
  return freed;
}

/** Empties a folder of everything nobody changed for `age` (a link itself goes, never its target) */
async function empty(dir: string, age: number): Promise<number> {
  let freed = 0;
  for (const e of await entries(dir)) {
    const full = path.join(dir, e.name);
    const s = await fs.lstat(full).catch(() => null);
    const old = !!s && Date.now() - s.mtimeMs > age;
    if (e.isDirectory()) {
      freed += await empty(full, age);
      if (old) await fs.rmdir(full).catch(() => {}); // Only goes when nothing is left in it
      continue;
    }
    if (s && old && (await fs.rm(full, { force: true }).then(() => true, () => false))) freed += s.size;
  }
  return freed;
}

/** The disposable folders of one person's AI programs: at the top of their folder, or one program folder down */
async function disposableIn(home: string): Promise<string[]> {
  const roots = [home, ...(await entries(home)).filter((e) => e.isDirectory()).map((e) => path.join(home, e.name))];
  const found: string[] = [];
  for (const root of roots) {
    for (const d of DISPOSABLE) {
      const full = path.join(root, d);
      if (await fs.lstat(full).then((s) => s.isDirectory(), () => false)) found.push(full);
    }
  }
  return found;
}

/** Bytes in a folder; `note` hears about each folder up to `depth` levels down */
async function measure(dir: string, depth: number, note: (dir: string, bytes: number) => void): Promise<number> {
  let total = 0;
  for (const e of await entries(dir)) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) total += await measure(full, depth - 1, note);
    else if (e.isFile()) total += (await fs.lstat(full).catch(() => null))?.size ?? 0;
  }
  if (depth >= 0) note(dir, total);
  return total;
}

const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;

let running: Promise<void> | null = null;

/** `root`: the lasting folder. One clean-up at a time; never throws. */
export function freeDiskSpace(root: string): Promise<void> {
  return (running ??= clean(root).catch((e) => console.warn('[disk] clean-up stopped:', (e as Error).message)).finally(() => {
    running = null;
  }));
}

async function clean(root: string) {
  let freed = 0;
  const previews = path.join(root, 'previews');
  for (const e of await entries(previews)) {
    if (!e.isFile() || !e.name.endsWith('.tmp')) continue;
    const full = path.join(previews, e.name);
    const s = await fs.lstat(full).catch(() => null);
    if (s && Date.now() - s.mtimeMs > 600_000 && (await fs.rm(full, { force: true }).then(() => true, () => false))) freed += s.size;
  }
  for (const kind of PLAN_FOLDERS) {
    for (const e of await entries(path.join(root, kind))) {
      if (!e.isDirectory() || !/^[0-9a-f]{32}(\.previous)?$/.test(e.name)) continue;
      const home = path.join(root, kind, e.name);
      for (const dir of await disposableIn(home)) freed += await removeOld(dir, 24 * HOUR);
      if (kind === 'antigravity-plans') for (const dir of FINISHED_RUNS) freed += await empty(path.join(home, dir), HOUR);
    }
  }

  const sizes: [string, number][] = [];
  const total = await measure(root, 6, (dir, bytes) => {
    if (dir !== root && bytes > 5 * 1024 * 1024) sizes.push([path.relative(root, dir).replace(/[0-9a-f]{32}/g, (h) => h.slice(0, 6)), bytes]);
  });
  const disk = await fs.statfs(root).catch(() => null);
  const room = disk ? `, ${mb(disk.bavail * disk.bsize)} free of ${mb(disk.blocks * disk.bsize)}` : '';
  console.log(`[disk] ${mb(total)} kept${room}; removed ${mb(freed)} of old leftovers. Biggest: ${sizes.sort((a, b) => b[1] - a[1]).slice(0, 25).map(([d, n]) => `${d} ${mb(n)}`).join('; ') || 'nothing over 5 MB'}`);
}
