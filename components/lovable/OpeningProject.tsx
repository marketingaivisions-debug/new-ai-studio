'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AlertTriangle, Check, Loader2, Moon, RotateCcw } from 'lucide-react';

export type OpenStep = 'preparing' | 'loading' | 'showing';

const STEPS: { id: OpenStep; label: string }[] = [
  { id: 'preparing', label: 'Starting the live preview' },
  { id: 'loading', label: 'Putting your project in it' },
  { id: 'showing', label: 'Showing your app' },
];

/**
 * Covers the preview while a saved project is being opened, when that failed, and when its preview has
 * ended, so people always see what is going on and what they can do.
 */
export default function OpeningProject({
  name,
  picture,
  step,
  error,
  gone,
  onOpen,
}: {
  name: string;
  /** The project's saved preview picture, if it has one */
  picture?: string | null;
  /** What is happening now; null when nothing is (it failed, or the preview ended) */
  step: OpenStep | null;
  error?: string | null;
  /** The project doesn't exist any more, so trying again is no use */
  gone?: boolean;
  onOpen: () => void;
}) {
  const [seconds, setSeconds] = useState(0);
  const [pictureReady, setPictureReady] = useState(false);
  const running = step !== null;
  useEffect(() => {
    if (!running) return;
    setSeconds(0);
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [running]);

  const title = name ? `“${name}”` : 'your project';
  const at = STEPS.findIndex((s) => s.id === step);

  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center p-20 overflow-auto bg-[var(--lm-bg)]">
      {picture && (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={picture}
          alt=""
          className={`absolute inset-0 w-full h-full object-cover object-top blur-sm transition-opacity duration-500 ${pictureReady ? 'opacity-20' : 'opacity-0'}`}
          onLoad={() => setPictureReady(true)}
        />
      )}
      {running ? (
        <div className="relative lm-card w-full max-w-[380px] p-24" role="status">
          <div className="text-[16px] font-semibold break-words">Opening {title}</div>
          <div className="mt-4 text-[13px] text-[var(--lm-ink-2)]">
            {seconds < 45 ? 'This usually takes less than half a minute.' : 'This is taking longer than usual. Still working on it.'}
          </div>
          <ol className="mt-18 flex flex-col gap-12">
            {STEPS.map((s, i) => (
              <li key={s.id} className={`flex items-center gap-10 text-[14px] ${i <= at ? 'text-[var(--lm-ink)]' : 'text-[var(--lm-ink-3)]'}`}>
                <span className="w-16 h-16 shrink-0 inline-flex items-center justify-center" aria-hidden>
                  {i < at ? (
                    <Check className="w-16 h-16 text-[var(--lm-ok)]" />
                  ) : i === at ? (
                    <Loader2 className="w-16 h-16 animate-spin" />
                  ) : (
                    <span className="w-6 h-6 rounded-full bg-[var(--lm-ink-3)]" />
                  )}
                </span>
                {s.label}
              </li>
            ))}
          </ol>
          <div className="mt-18 text-[13px] text-[var(--lm-ink-3)]">You can already write your next change in the chat.</div>
        </div>
      ) : (
        <div className="relative lm-card w-full max-w-[380px] p-24" role={error ? 'alert' : 'status'}>
          {error ? <AlertTriangle className="w-20 h-20 text-[var(--lm-danger)]" aria-hidden /> : <Moon className="w-20 h-20 text-[var(--lm-ink-3)]" aria-hidden />}
          <div className="mt-10 text-[16px] font-semibold break-words">{error ? `Could not open ${title}` : 'The preview has gone to sleep'}</div>
          <div className="mt-4 text-[13px] text-[var(--lm-ink-2)] break-words">
            {error || 'Previews stop after about 30 minutes, or when you open another project. Open it again to carry on.'}
          </div>
          {!gone && <div className="mt-8 text-[13px] text-[var(--lm-ink-2)]">Your saved project is safe.</div>}
          <div className="mt-18 flex flex-wrap gap-8">
            {!gone && (
              <button className="lm-btn lm-btn-accent" onClick={onOpen}>
                <RotateCcw className="w-14 h-14" /> {error ? 'Try again' : 'Open again'}
              </button>
            )}
            <Link href="/projects" className="lm-btn lm-btn-outline">
              All projects
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
