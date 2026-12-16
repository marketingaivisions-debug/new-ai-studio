'use client';

import { useState } from 'react';
import { Check, EyeOff, Globe, Loader2 } from 'lucide-react';
import { ViewHeader } from './parts';

const CHOICES = [
  { hidden: false, icon: Globe, title: 'Anyone, and search engines', text: 'Anyone with the link can open it, and search engines such as Google may show it.' },
  { hidden: true, icon: EyeOff, title: 'Only with the link', text: 'Search engines are asked to leave it out. Anyone who has the link can still open it.' },
];

/** Who can find the website */
export default function VisibilityView({ hidden, online, onChange, onBack }: { hidden: boolean; online: boolean; onChange: (hidden: boolean) => Promise<void>; onBack: () => void }) {
  const [saving, setSaving] = useState<boolean | null>(null);
  return (
    <>
      <ViewHeader title="Who can see your website" onBack={onBack} />
      <div role="radiogroup" aria-label="Who can see your website" className="flex flex-col gap-8">
        {CHOICES.map((c) => {
          const on = c.hidden === hidden;
          return (
            <button
              key={c.title}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={saving !== null}
              className={`flex gap-10 text-left rounded-14 border p-12 ${on ? 'border-[var(--lm-brand)] shadow-[0_0_0_3px_var(--lm-brand-ring)]' : 'border-[var(--lm-line)] hover:bg-[var(--lm-chip)]'}`}
              onClick={async () => {
                if (on) return;
                setSaving(c.hidden);
                await onChange(c.hidden);
                setSaving(null);
              }}
            >
              <c.icon className="w-16 h-16 shrink-0 mt-2 text-[var(--lm-ink-2)]" aria-hidden />
              <span className="flex-1 min-w-0">
                <span className="block text-[13px] font-semibold">{c.title}</span>
                <span className="block mt-2 text-[12px] leading-[18px] text-[var(--lm-ink-2)]">{c.text}</span>
              </span>
              <span className="w-14 shrink-0 mt-2">
                {saving === c.hidden ? <Loader2 className="w-14 h-14 animate-spin" /> : on ? <Check className="w-14 h-14 text-[var(--lm-brand)]" aria-hidden /> : null}
              </span>
            </button>
          );
        })}
      </div>
      <p className="text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
        {online ? 'A change takes effect when you publish again. ' : ''}To let only some people in, ask AI to add a sign-in page to your app.
      </p>
    </>
  );
}
