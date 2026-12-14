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
