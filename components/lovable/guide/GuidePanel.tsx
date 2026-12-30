'use client';

import { useId } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Lightbulb, ListOrdered, Sparkles, Target, X } from 'lucide-react';
import { useDialogFocus } from '@/lib/a11y/useDialogFocus';
import { GUIDES, type GuideId } from '@/lib/guide/guides';

function Part({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <section className="py-16 border-b border-[var(--lm-line)] last:border-0">
      <h3 className="flex items-center gap-8 text-[13px] font-semibold [&_svg]:w-15 [&_svg]:h-15 [&_svg]:text-[var(--lm-accent-2)]">
        {icon} {title}
      </h3>
      <div className="mt-8 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">{children}</div>
    </section>
  );
}

/** One feature's guide: a panel at the side on wide screens, from the bottom on phones. The page behind it stays as it was. */
export default function GuidePanel({ guide, open, onClose }: { guide: GuideId; open: boolean; onClose: () => void }) {
  const ref = useDialogFocus(open, onClose);
  const id = useId();
  if (!open) return null;
  const g = GUIDES[guide];

  return createPortal(
    // A click in here is not a click on whatever the button sits in
    <div className="lm-app font-sans fixed inset-0 z-[120] !bg-transparent flex justify-end sm-max:items-end" onClick={(e) => e.stopPropagation()}>
      <div className="absolute inset-0 bg-[var(--lm-scrim)] backdrop-blur-[2px] lm-fade-in" onClick={onClose} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className="lm-guide relative w-full sm:w-[420px] h-full sm-max:h-auto sm-max:max-h-[88dvh] flex flex-col bg-[var(--lm-raised)] border-[var(--lm-line)] sm:border-l sm-max:border-t sm-max:rounded-t-20 text-left"
      >
        <header className="shrink-0 flex items-start justify-between gap-12 px-20 pt-18 pb-14 border-b border-[var(--lm-line)]">
          <div className="min-w-0">
            <div className="text-[12px] font-medium text-[var(--lm-accent-2)]">How it works</div>
            <h2 id={id} className="mt-2 text-[18px] leading-[24px] font-semibold tracking-tight">
              {g.title}
            </h2>
          </div>
          <button type="button" data-autofocus className="lm-btn lm-btn-ghost lm-icon-btn -mr-8 -mt-4" onClick={onClose} aria-label="Close guide" title="Close">
            <X className="w-16 h-16" />
          </button>
        </header>
        <div className="flex-1 min-h-0 overflow-y-auto lm-scroll px-20 pb-12" tabIndex={0} role="region" aria-label={`${g.title} guide`}>
          <Part icon={<BookOpen aria-hidden />} title="Overview">
            {g.overview}
          </Part>
          <Part icon={<Target aria-hidden />} title="Purpose">
            {g.purpose}
          </Part>
          <Part icon={<ListOrdered aria-hidden />} title="How to use it">
            <ol className="flex flex-col gap-8">
              {g.steps.map((s, i) => (
                <li key={i} className="flex gap-10">
                  <span className="shrink-0 w-20 h-20 rounded-full bg-[var(--lm-chip)] text-[var(--lm-ink)] text-[11px] font-semibold flex items-center justify-center" aria-hidden>
                    {i + 1}
                  </span>
                  <span className="min-w-0">{s}</span>
                </li>
              ))}
            </ol>
          </Part>
          <Part icon={<Sparkles aria-hidden />} title="Example">
            <div className="rounded-12 bg-[var(--lm-chip)] px-14 py-12 text-[var(--lm-ink)]">{g.example}</div>
          </Part>
          <Part icon={<Lightbulb aria-hidden />} title="Pro tips">
            <ul className="flex flex-col gap-8 list-disc pl-16 marker:text-[var(--lm-ink-3)]">
              {g.tips.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </Part>
        </div>
        <footer className="shrink-0 px-20 py-12 border-t border-[var(--lm-line)] flex justify-end">
          <button type="button" className="lm-btn lm-btn-dark" onClick={onClose}>
            Got it
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
