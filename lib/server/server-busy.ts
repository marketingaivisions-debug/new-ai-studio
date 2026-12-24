/**
 * When the AI Studio server has no room left to start another program ("Resource temporarily unavailable", the
 * system's EAGAIN), a plain message for the person, and a count of what is running for the server's log.
 */
import { brand } from '@/config/brand';
import { readdirSync, readFileSync } from 'fs';

const BUSY = /resource temporarily unavailable|os error 11\b|\bEAGAIN\b|failed to fork|cannot allocate memory|\bENOMEM\b/i;

export const SERVER_BUSY_MESSAGE =
  `The ${brand.shortName} server is too busy to start your AI right now. Wait a minute and send your message again. If it keeps happening, tell your admin.`;

export const isServerBusy = (message: string) => BUSY.test(message);

const read = (file: string) => {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
};

let lastReport = 0;

/** What is running: processes, threads, finished ones nobody cleared, and the most common names. Linux only. */
export function processReport(): string {
  if (process.platform !== 'linux') return 'not on Linux';
  let total = 0;
  let threads = 0;
  let finished = 0;
  const names = new Map<string, number>();
  for (const pid of readdirSync('/proc').filter((d) => /^\d+$/.test(d))) {
    const stat = read(`/proc/${pid}/stat`);
    const m = stat.match(/^\d+ \((.*)\) (\S) (?:\S+ ){16}(\d+)/);
    if (!m) continue;
    total++;
    threads += Number(m[3]) || 0;
    if (m[2] === 'Z') finished++;
    const key = m[2] === 'Z' ? `${m[1]} (finished)` : m[1];
    names.set(key, (names.get(key) || 0) + 1);
  }
  const top = [...names.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, c]) => `${n}×${c}`).join(', ');
  const limit = read('/sys/fs/cgroup/pids.max') || read('/sys/fs/cgroup/pids/pids.max') || '?';
  const now = read('/sys/fs/cgroup/pids.current') || read('/sys/fs/cgroup/pids/pids.current') || '?';
  return `processes ${total}, threads ${threads}, finished but not cleared ${finished}, system count ${now} of ${limit}, top process ${read('/proc/1/comm') || '?'}; most: ${top}`;
}

/** The person's message for a busy server, after logging what is running (at most once a minute) */
export function serverBusy(where: string, raw: string): string {
  if (Date.now() - lastReport > 60_000) {
    lastReport = Date.now();
    try {
      console.error(`[server-busy] ${where}: ${raw.trim().split('\n').slice(-1)[0].slice(0, 200)} | ${processReport()}`);
    } catch {}
  }
  return SERVER_BUSY_MESSAGE;
}
