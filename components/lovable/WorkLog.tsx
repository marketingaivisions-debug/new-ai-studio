'use client';

import { brand } from '@/config/brand';
import { useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import { workTime, type WorkLog, type WorkStep } from '@/lib/ai/work-log';
import { partName } from './BuildSteps';

/**
 * What AI Studio does for a message, step by step: live while it works (LiveWork), and folded up with the reply
 * once it is done (WorkSummary). The steps come from lib/ai/work-log.ts.
 */

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function words(s: WorkStep, edit: boolean): { now: string; done: string; detail?: string } {
  switch (s.kind) {
    case 'start':
      return { now: 'Reading your message', done: 'Read your message' };
    case 'read':
      return { now: 'Reading your app', done: s.count ? `Read your app (${plural(s.count, 'file')})` : 'Read your app' };
    case 'plan':
      return { now: edit ? 'Planning the change' : 'Planning the design', done: edit ? 'Planned the change' : 'Planned the design' };
    case 'think':
      return { now: 'Thinking it through', done: 'Thought it through' };
    case 'write': {
      const part = partName(s.path!);
      const detail = `${s.path!.split('/').pop()}${s.lines ? ` · ${plural(s.lines, 'line')}` : ''}`;
      return { now: `${edit ? 'Changing' : 'Building'} the ${part}`, done: `${edit ? 'Changed' : 'Built'} the ${part}`, detail };
    }
    case 'check':
      return { now: 'Checking it against your request', done: 'Checked it against your request' };
    case 'repair':
      return { now: 'Adding what was still missing', done: 'Added what was still missing', detail: s.names?.join(', ') };
    case 'ready':
      return { now: 'Starting your live preview', done: 'Started your live preview' };
    case 'install':
      return { now: 'Adding building blocks', done: 'Added building blocks', detail: s.names?.join(', ') };
    case 'apply':
      return { now: 'Putting it on your live preview', done: 'Put it on your live preview' };
  }
}

function Row({ step, edit }: { step: WorkStep; edit: boolean }) {
  const [open, setOpen] = useState(false);
  const running = step.end === undefined;
  const { now, done, detail } = words(step, edit);
  const took = running ? 0 : step.end! - step.start;
  return (
    <li className="lm-fade-in">
      <div className="flex items-center gap-8 text-[13px] leading-[20px]">
        {running ? (
          <span className="w-14 h-14 shrink-0 flex items-center justify-center" aria-hidden>
            <span className="w-8 h-8 rounded-full bg-[var(--lm-brand)] animate-pulse" />
          </span>
        ) : (
          <Check className="w-14 h-14 shrink-0 text-[var(--lm-ok)]" aria-hidden />
        )}
        <span className={`shrink-0 max-w-full ${running ? 'text-[var(--lm-ink)]' : 'text-[var(--lm-ink-2)]'}`}>{running ? now : done}</span>
        {detail && <span className="min-w-0 truncate text-[12px] text-[var(--lm-ink-3)]" title={step.path ?? detail}>{detail}</span>}
        {took >= 1000 && step.kind !== 'write' && <span className="ml-auto shrink-0 text-[11px] tabular-nums text-[var(--lm-ink-3)]">{workTime(took)}</span>}
      </div>
      {step.text && (
        <div className="ml-22 mt-2">
          <button
            type="button"
            className="inline-flex items-center gap-4 text-[12px] text-[var(--lm-ink-3)] hover:text-[var(--lm-ink)] transition-colors"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? <ChevronDown className="w-12 h-12" aria-hidden /> : <ChevronRight className="w-12 h-12" aria-hidden />}
            {open ? 'Hide the plan' : 'See the plan'}
          </button>
          {open && (
            <div className="mt-6 max-h-[260px] overflow-y-auto lm-scroll whitespace-pre-wrap break-words rounded-10 border border-solid border-[var(--lm-line)] bg-[var(--lm-chip)] px-12 py-10 text-[12px] leading-[18px] text-[var(--lm-ink-2)]">
              {step.text}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

const Steps = ({ log }: { log: WorkLog }) => (
  <ol className="flex flex-col gap-6" aria-label={`What ${brand.shortName} did`}>
    {log.steps.map((s) => (
      <Row key={s.key} step={s} edit={log.edit} />
    ))}
  </ol>
);

/** The card in the chat while AI Studio works */
export function LiveWork({ log, children }: { log: WorkLog; children?: React.ReactNode }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const current = [...log.steps].reverse().find((s) => s.end === undefined);
  const headline = current ? words(current, log.edit).now : 'Putting the pieces together';
  return (
    <div className="min-w-0 flex-1 lm-card !rounded-16 p-12">
      <div className="flex items-center justify-between gap-8 mb-10">
        <div className="flex items-center gap-8 min-w-0">
          <Loader2 className="w-14 h-14 animate-spin shrink-0 text-[var(--lm-ink-3)]" aria-hidden />
          <span className="text-[14px] font-medium lm-shimmer-text truncate" role="status">
            {headline}…
          </span>
        </div>
        <span className="text-[11px] text-[var(--lm-ink-3)] shrink-0 tabular-nums">{workTime(now - log.start)}</span>
      </div>
      <Steps log={log} />
      {children}
    </div>
  );
}

/** Above a finished reply: one quiet line, with every step behind it */
export function WorkSummary({ log }: { log: WorkLog }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-6">
      <button
        type="button"
        className="inline-flex items-center gap-4 text-[12px] leading-[22px] text-[var(--lm-ink-3)] hover:text-[var(--lm-ink)] transition-colors"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        Worked for {workTime((log.end ?? log.start) - log.start)} · {plural(log.steps.length, 'step')}
        {open ? <ChevronDown className="w-12 h-12" aria-hidden /> : <ChevronRight className="w-12 h-12" aria-hidden />}
      </button>
      {open && (
        <div className="mt-4 mb-8 pl-10 border-0 border-l border-solid border-[var(--lm-line-2)]">
          <Steps log={log} />
        </div>
      )}
    </div>
  );
}
