'use client';

import { brand } from '@/config/brand';
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

/**
 * "What's new": AI Studio's own product updates, newest first. Opened from the "New" pill on the home page.
 * To announce an update, add it at the top of UPDATES (the pill shows the first one).
 */

export interface ProductUpdate {
  date: string;
  title: string;
  /** Short name for the home page pill */
  pill: string;
  intro: string;
  /** About using your own AI: not shown to people whose plan doesn't include that */
  ownAi?: boolean;
  points: { title: string; text: string }[];
}

export const UPDATES: ProductUpdate[] = [
  {
    date: 'Dec 17, 2026',
    title: 'Google Antigravity on your own Google account',
    pill: 'connect Google Antigravity',
    ownAi: true,
    intro: 'Connect your own Google account and build with Google Antigravity, like Codex and your AI plan.',
    points: [
      { title: 'Your own account', text: 'Open More, then AI, and connect your Google account on Google\'s own page. Free accounts get a weekly allowance; Google AI Pro and Ultra get more.' },
      { title: 'Text only', text: 'Antigravity can\'t look at pictures here. For pictures, use your AI plan, Codex or your own key.' },
    ],
  },
  {
    date: 'Dec 17, 2026',
    title: `Show ${brand.shortName} a picture`,
    pill: 'attach pictures to your prompt',
    ownAi: true,
    intro: `Attach a screenshot, a sketch or a design you like, and ${brand.shortName} builds from it.`,
    points: [
      { title: 'Up to 4 pictures', text: 'Use the picture button next to the model menu, paste a picture, or drop it on the message box. On the home page and in the chat.' },
      { title: 'Works with your own AI', text: 'Your AI plan, Codex and your own API keys can all look at pictures. Free AI cannot.' },
    ],
  },
  {
    date: 'Dec 17, 2026',
    title: 'Free AI, and Codex on your own ChatGPT plan',
    pill: 'Free AI and Codex',
    ownAi: true,
    intro: 'Build for free with free AI models, or connect your own ChatGPT account through Codex.',
    points: [
      { title: 'Free AI', text: 'When your workspace turns it on, everyone gets free builds every day with free models, picked and rotated automatically.' },
      { title: 'Codex', text: 'Connect your own ChatGPT Plus, Pro, Business or Enterprise account under More, then AI. You sign in on OpenAI’s own page.' },
      { title: 'Google Gemini keys', text: 'Add your own Gemini key (Google gives free ones) under More, then AI.' },
    ],
  },
  {
    date: 'Dec 17, 2026',
    title: 'Your own API keys',
    pill: 'use your own API keys',
    ownAi: true,
    intro: 'Add your own key for OpenRouter, OpenAI, Groq and many more, and build with their models.',
    points: [{ title: 'Kept in your browser', text: 'Your key is saved only in your browser and sent only with your own builds.' }],
  },
  {
    date: 'Dec 16, 2026',
    title: 'Publish your app at its own address',
    pill: 'publish to your own address',
    intro: 'Publish an app in a click, choose its address, and update it any time.',
    points: [{ title: 'Your own domain', text: 'Connect a domain you own, or use a free address.' }],
  },
  {
    date: 'Dec 16, 2026',
    title: 'Everything for your app in one place',
    pill: 'database, users, payments and more',
    intro: 'Under More: database, users, storage, secrets, payments, connectors, SEO, Git and chat widgets.',
    points: [{ title: 'Connectors', text: 'Plug Gmail, Slack, Stripe and more into your app, or add any MCP server.' }],
  },
];

export const updatesFor = (ownAi: boolean) => (ownAi ? UPDATES : UPDATES.filter((u) => !u.ownAi));

export function WhatsNewDialog({ open, onClose, updates = UPDATES }: { open: boolean; onClose: () => void; updates?: ProductUpdate[] }) {
  const [at, setAt] = useState(0);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    setAt(0);
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const u = updates[at];

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-16 bg-black/60" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="whats-new-title"
        className="lm-card w-full max-w-[760px] max-h-[86vh] flex flex-col overflow-hidden text-left"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-12 px-20 pt-18 pb-14 border-b border-[var(--lm-line)]">
          <div>
            <div id="whats-new-title" className="text-[16px] font-semibold">
              What&apos;s new
            </div>
            <div className="text-[13px] text-[var(--lm-ink-2)] mt-2">Product updates and new things you can do</div>
          </div>
          <button ref={closeRef} type="button" className="lm-btn lm-btn-ghost !h-30 !w-30 !px-0 justify-center" aria-label="Close" onClick={onClose}>
            <X className="w-15 h-15" />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 md-max:flex-col">
          <nav className="w-[190px] md-max:w-full shrink-0 p-10 flex md:flex-col gap-4 overflow-auto border-r md-max:border-r-0 md-max:border-b border-[var(--lm-line)]">
            {updates.map((x, i) => (
              <button
                key={i}
                type="button"
                aria-current={i === at}
                onClick={() => setAt(i)}
                className={`text-left shrink-0 rounded-10 px-10 py-8 text-[13px] ${
                  i === at ? 'bg-[var(--lm-tab-on)] text-[var(--lm-ink)] font-medium' : 'text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)]'
                }`}
              >
                <div className="text-[11px] text-[var(--lm-ink-3)]">{x.date}</div>
                <div className="leading-[17px] mt-2">{x.title}</div>
              </button>
            ))}
          </nav>
          <article className="flex-1 min-w-0 overflow-auto p-20 lm-scroll">
            <div className="text-[12px] text-[var(--lm-ink-3)]">{u.date}</div>
            <h2 className="text-[18px] font-semibold mt-4">{u.title}</h2>
            <p className="text-[14px] leading-[22px] text-[var(--lm-ink-2)] mt-8">{u.intro}</p>
            <ul className="mt-16 flex flex-col gap-14">
              {u.points.map((p) => (
                <li key={p.title}>
                  <div className="text-[14px] font-medium">{p.title}</div>
                  <div className="text-[13px] leading-[20px] text-[var(--lm-ink-2)] mt-2">{p.text}</div>
                </li>
              ))}
            </ul>
          </article>
        </div>
      </div>
    </div>
  );
}
