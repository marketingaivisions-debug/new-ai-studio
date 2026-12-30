'use client';

import { useState } from 'react';
import { CircleHelp } from 'lucide-react';
import { toast } from 'sonner';
import type { GuideId } from '@/lib/guide/guides';

type Panel = typeof import('./GuidePanel').default;

/**
 * "Learn How It Works": opens a feature's guide (lib/guide/guides.ts) in a panel over the page the person is on.
 * The guides are loaded with the first press, so pages stay as light as they were.
 * `icon` is for bars with no room for words.
 */
export default function LearnButton({ guide, icon, className = '' }: { guide: GuideId; icon?: boolean; className?: string }) {
  const [Panel, setPanel] = useState<Panel | null>(null);
  const [open, setOpen] = useState(false);

  const show = async () => {
    try {
      if (!Panel) {
        const loaded = (await import('./GuidePanel')).default;
        setPanel(() => loaded);
      }
      setOpen(true);
    } catch {
      toast.error('This guide could not be opened. Check your connection, reload the page and try again.');
    }
  };

  return (
    <>
      <button
        type="button"
        data-guide={guide}
        aria-haspopup="dialog"
        onClick={show}
        {...(icon ? { title: 'Learn How It Works', 'aria-label': 'Learn How It Works' } : {})}
        className={`${icon ? 'lm-btn lm-btn-ghost lm-icon-btn shrink-0' : 'lm-learn'} ${className}`}
      >
        <CircleHelp className={icon ? 'w-16 h-16' : 'w-13 h-13'} aria-hidden /> {!icon && 'Learn How It Works'}
      </button>
      {Panel && <Panel guide={guide} open={open} onClose={() => setOpen(false)} />}
    </>
  );
}
