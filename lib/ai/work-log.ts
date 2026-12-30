/**
 * What AI Studio is doing for one message, as steps the chat shows live (components/lovable/WorkLog.tsx):
 * reading the app, planning, thinking, each file as it is written, then the preview. Every step comes from
 * something that really happened; nothing here is on a timer. Plain functions, so they can be tested.
 */

export type WorkKind = 'start' | 'read' | 'plan' | 'think' | 'write' | 'check' | 'repair' | 'ready' | 'install' | 'apply';

export interface WorkStep {
  /** One step per key: the kind, or the file being written */
  key: string;
  kind: WorkKind;
  start: number;
  end?: number;
  /** The file being written */
  path?: string;
  lines?: number;
  /** Files read, or building blocks added */
  count?: number;
  names?: string[];
  /** The plan, in words */
  text?: string;
}

export interface WorkLog {
  edit: boolean;
  start: number;
  end?: number;
  steps: WorkStep[];
}

export const beginWork = (edit: boolean, now: number): WorkLog => ({
  edit,
  start: now,
  steps: [{ key: 'start', kind: 'start', start: now }],
});

const closed = (s: WorkStep, now: number): WorkStep => (s.end === undefined ? { ...s, end: now } : s);

/** Starts a step (the one before it is then done), or adds to it when it is already there */
export function workStep(log: WorkLog, step: Omit<WorkStep, 'key' | 'start' | 'end'> & { key?: string }, now: number): WorkLog {
  const key = step.key ?? step.kind;
  const known = log.steps.some((s) => s.key === key);
  if (known) return { ...log, steps: log.steps.map((s) => (s.key === key ? { ...s, ...step, key } : s)) };
  return { ...log, steps: [...log.steps.map((s) => closed(s, now)), { ...step, key, start: now }] };
}

const countLines = (s: string) => (s.trim() ? s.trim().split('\n').length : 0);

/** The files in what the AI has written so far: those that are finished, and the one it is on */
export function filesSoFar(raw: string): { path: string; lines: number; done: boolean }[] {
  const out: { path: string; lines: number; done: boolean }[] = [];
  const open = /<(file|edit) path="([^"]+)"[^>]*>/g;
  let m: RegExpExecArray | null;
  while ((m = open.exec(raw))) {
    const from = m.index + m[0].length;
    const end = raw.indexOf(`</${m[1]}>`, from);
    const file = { path: m[2], lines: countLines(end === -1 ? raw.slice(from) : raw.slice(from, end)), done: end !== -1 };
    const at = out.findIndex((f) => f.path === file.path);
    if (at === -1) out.push(file);
    else out[at] = file;
    if (end === -1) break;
    open.lastIndex = end;
  }
  return out;
}

/** Brings the log up to date with everything the AI has written so far */
export function workFromStream(log: WorkLog, raw: string, now: number): WorkLog {
  let next = log;
  for (const f of filesSoFar(raw)) {
    const key = `write:${f.path}`;
    const was = next.steps.find((s) => s.key === key);
    if (was?.end !== undefined && was.lines === f.lines) continue;
    next = workStep(next, { key, kind: 'write', path: f.path, lines: f.lines }, now);
    if (f.done) next = { ...next, steps: next.steps.map((s) => (s.key === key ? closed(s, now) : s)) };
  }
  return next;
}

/** Everything is done: what stays with the reply in the chat */
export const endWork = (log: WorkLog, now: number): WorkLog => ({ ...log, end: now, steps: log.steps.map((s) => closed(s, now)) });

/** "8s", "1m 05s" */
export function workTime(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}
