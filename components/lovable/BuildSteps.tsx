'use client';

import { useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Loader2 } from 'lucide-react';

/**
 * Plain-language progress for the chat: instead of file names (Header.jsx, index.css), people see what is
 * being made ("Building the header", "Built the checkout section").
 */

const KNOWN: Record<string, string> = {
  app: 'page layout',
  main: 'app setup',
  index: 'styles',
  header: 'header',
  navbar: 'navigation',
  nav: 'navigation',
  navigation: 'navigation',
  hero: 'hero section',
  footer: 'footer',
  faq: 'questions section',
  cta: 'call to action',
  pricing: 'pricing section',
  testimonials: 'testimonials',
  contact: 'contact section',
  about: 'about section',
  layout: 'page layout',
  router: 'page navigation',
  routes: 'page navigation',
};

/** "src/components/ThankYou.jsx" -> "thank you section"; "src/index.css" -> "styles" */
export function partName(path: string): string {
  const file = path.split('/').pop() || path;
  const ext = (file.split('.').pop() || '').toLowerCase();
  const base = file.replace(/\.[^.]+$/, '');
  if (ext === 'css') return 'styles';
  if (ext === 'json') return 'project settings';
  if (/config$/i.test(base)) return 'project settings';
  const key = base.toLowerCase();
  if (KNOWN[key]) return KNOWN[key];
  const words = base
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .toLowerCase()
    .trim();
  if (/(section|page|form|modal|card|list|bar|button|grid)$/.test(words)) return words;
  if (path.includes('/pages/')) return `${words} page`;
  if (path.includes('/hooks/') || path.includes('/lib/') || path.includes('/utils/')) return `${words} helper`;
  return `${words} section`;
}

/** Each part once, in the order it was made */
function uniqueParts(paths: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of paths) {
    const n = partName(p);
    if (!seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function useElapsed(running: boolean) {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);
  return Math.max(0, Math.round((now - start) / 1000));
}

interface LiveProps {
  /** Paths already written, in order */
  done: string[];
  /** Path being written right now */
  current?: string | null;
  isThinking?: boolean;
  thinkingDuration?: number;
  /** Raw stream so far, to tell "planning" from "not started" */
  hasStream?: boolean;
  children?: React.ReactNode;
}

/** The card shown while AI Studio is building */
export function LiveBuildSteps({ done, current, isThinking, thinkingDuration, hasStream, children }: LiveProps) {
  const seconds = useElapsed(true);
  const doneParts = uniqueParts(done);
  const currentPart = current ? partName(current) : null;

  const headline = isThinking
    ? 'Understanding your request'
    : currentPart
      ? `Building the ${currentPart}`
      : doneParts.length
        ? 'Putting the pieces together'
        : hasStream
          ? 'Planning the page'
          : 'Getting started';

  return (
    <div className="min-w-0 flex-1 lm-card !rounded-16 p-12">
      <div className="flex items-center justify-between gap-8">
        <div className="flex items-center gap-8 min-w-0">
          <Loader2 className="w-14 h-14 animate-spin shrink-0 text-[var(--lm-ink-3)]" aria-hidden />
          <span className="text-[14px] font-medium lm-shimmer-text truncate">{headline}…</span>
        </div>
        <span className="text-[11px] text-[var(--lm-ink-3)] shrink-0 tabular-nums">{seconds}s</span>
      </div>

      {(thinkingDuration || doneParts.length > 0 || currentPart) && (
        <ol className="mt-10 flex flex-col gap-6" aria-label="Progress">
          {!!thinkingDuration && (
            <li className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-2)]">
              <Check className="w-14 h-14 shrink-0 text-[var(--lm-ok)]" aria-hidden /> Thought it through ({thinkingDuration}s)
            </li>
          )}
          {doneParts.map((p) => (
            <li key={p} className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-2)] animate-fade-in-up">
              <Check className="w-14 h-14 shrink-0 text-[var(--lm-ok)]" aria-hidden /> Built the {p}
            </li>
          ))}
          {currentPart && !doneParts.includes(currentPart) && (
            <li className="flex items-center gap-8 text-[13px] text-[var(--lm-ink)]">
              <span className="w-14 h-14 shrink-0 flex items-center justify-center" aria-hidden>
                <span className="w-8 h-8 rounded-full bg-[var(--lm-brand)] animate-pulse" />
              </span>
              {cap(currentPart)}
            </li>
          )}
        </ol>
      )}
      {children}
    </div>
  );
}

/** After a build: one line, with the parts behind a toggle */
export function BuildSummary({ files, edit = false }: { files: string[]; edit?: boolean }) {
  const [open, setOpen] = useState(false);
  const parts = uniqueParts(files);
  if (!parts.length) return null;
  const label = edit
    ? parts.length === 1
      ? `Changed the ${parts[0]}`
      : `Changed ${parts.length} parts`
    : `Built ${parts.length} part${parts.length === 1 ? '' : 's'} of your app`;
  return (
    <div className="mt-8">
      <button
        type="button"
        className="inline-flex items-center gap-6 text-[12px] text-[var(--lm-ink-3)] hover:text-[var(--lm-ink)] transition-colors"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <Check className="w-12 h-12 text-[var(--lm-ok)]" aria-hidden />
        {label}
        {parts.length > 1 && (open ? <ChevronDown className="w-12 h-12" /> : <ChevronRight className="w-12 h-12" />)}
      </button>
      {open && parts.length > 1 && (
        <ul className="mt-6 ml-18 flex flex-col gap-4">
          {parts.map((p) => (
            <li key={p} className="text-[12px] text-[var(--lm-ink-2)]">
              {cap(p)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Parts that are setup, not something you can see on the page */
const SETUP = new Set(['styles', 'project settings', 'app setup', 'page layout', 'page navigation']);

function Lines({ widths }: { widths: string[] }) {
  return (
    <div className="flex flex-col gap-6">
      {widths.map((w, i) => (
        <span key={i} className="h-6 rounded-full bg-white/15" style={{ width: w }} />
      ))}
    </div>
  );
}

/** A rough drawing of one part, so the page can be seen taking shape */
function Wire({ part }: { part: string }) {
  if (part === 'header' || part === 'navigation') {
    return (
      <div className="flex items-center justify-between">
        <span className="h-10 w-80 rounded-full bg-white/30" />
        <div className="flex items-center gap-10">
          <span className="h-6 w-40 rounded-full bg-white/15" />
          <span className="h-6 w-40 rounded-full bg-white/15" />
          <span className="h-18 w-64 rounded-6 bg-indigo-500/60" />
        </div>
      </div>
    );
  }
  if (part === 'hero section') {
    return (
      <div className="py-10 flex flex-col gap-10">
        <span className="h-6 w-120 rounded-full bg-indigo-400/50" />
        <span className="h-14 w-[70%] rounded-full bg-white/35" />
        <span className="h-14 w-[50%] rounded-full bg-white/35" />
        <Lines widths={['60%', '45%']} />
        <span className="mt-4 h-22 w-110 rounded-6 bg-indigo-500/60" />
      </div>
    );
  }
  if (part === 'footer') {
    return (
      <div className="flex items-center justify-between">
        <span className="h-6 w-120 rounded-full bg-white/15" />
        <span className="h-6 w-80 rounded-full bg-white/15" />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-10">
      <span className="h-10 w-[40%] rounded-full bg-white/30" />
      <div className="grid grid-cols-3 gap-8">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-44 rounded-8 bg-white/[0.07] border border-white/10 p-8">
            <Lines widths={['70%', '50%']} />
          </div>
        ))}
      </div>
    </div>
  );
}

interface StageProps {
  done: string[];
  current?: string | null;
  isThinking?: boolean;
  /** An edit to an app that already exists */
  isEdit?: boolean;
  /** Code is written and is being put on the live preview */
  applying?: 'analyzing' | 'installing' | 'applying' | null;
}

/**
 * Covers the live preview while AI Studio works, so people watch their page being put together
 * ("Building the hero section…") instead of a blank "Sandbox ready" placeholder.
 */
export function PreviewBuildStage({ done, current, isThinking, isEdit, applying }: StageProps) {
  const seconds = useElapsed(true);
  const doneParts = uniqueParts(done);
  const currentPart = current ? partName(current) : null;
  const visible = doneParts.filter((p) => !SETUP.has(p));
  const showCurrent = currentPart && !SETUP.has(currentPart) && !visible.includes(currentPart);

  const headline = applying
    ? applying === 'installing'
      ? 'Adding the building blocks your app needs'
      : 'Putting it on your live preview'
    : isThinking
      ? isEdit
        ? 'Working out your change'
        : 'Planning your page'
      : currentPart
        ? `${isEdit ? 'Changing' : 'Building'} the ${currentPart}`
        : doneParts.length
          ? 'Putting the pieces together'
          : 'Getting started';

  const sub = applying
    ? 'The preview appears here in a moment.'
    : `${doneParts.length} part${doneParts.length === 1 ? '' : 's'} ready · ${seconds}s`;

  return (
    <div className="absolute inset-0 z-10 bg-[#0d0f14] text-white overflow-hidden flex flex-col" role="status" aria-live="polite">
      <div className="shrink-0 flex items-center justify-between gap-12 px-20 py-14 border-b border-white/10">
        <div className="flex items-center gap-10 min-w-0">
          <Loader2 className="w-16 h-16 animate-spin shrink-0 text-white/70" aria-hidden />
          <span className="text-[15px] font-medium truncate">{headline}…</span>
        </div>
        <span className="text-[12px] text-white/50 shrink-0 tabular-nums">{sub}</span>
      </div>

      <div className="flex-1 min-h-0 overflow-hidden px-20 py-18">
        <div className="max-w-[880px] mx-auto flex flex-col gap-12">
          {visible.map((p) => (
            <div key={p} className="relative rounded-12 border border-white/10 bg-white/[0.04] p-16 animate-fade-in-up">
              <span className="absolute -top-9 left-12 px-6 text-[11px] text-white/60 bg-[#0d0f14] inline-flex items-center gap-4">
                <Check className="w-11 h-11 text-[var(--lm-ok)]" aria-hidden /> {cap(p)}
              </span>
              <Wire part={p} />
            </div>
          ))}
          {showCurrent && (
            <div className="relative rounded-12 border border-dashed border-indigo-400/70 bg-indigo-500/[0.06] p-16 animate-pulse">
              <span className="absolute -top-9 left-12 px-6 text-[11px] text-white bg-[#0d0f14]">{cap(currentPart!)}…</span>
              <Wire part={currentPart!} />
            </div>
          )}
          {!visible.length && !showCurrent && (
            <div className="flex flex-col gap-12 opacity-60">
              {[0, 1, 2].map((i) => (
                <div key={i} className="rounded-12 border border-white/10 bg-white/[0.03] p-16 animate-pulse" style={{ animationDelay: `${i * 150}ms` }}>
                  <Lines widths={['35%', '80%', '60%']} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
