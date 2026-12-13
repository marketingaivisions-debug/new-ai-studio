'use client';

import { useEffect, useState } from 'react';

const HOLD_MS = 2200; // a finished phrase stays this long
const TYPE_MS = 62;
const ERASE_MS = 28;
const GAP_MS = 320; // empty line before the next phrase

/**
 * Types each phrase in turn, rubs it out and types the next, with a blinking cursor.
 * The first phrase is in the page from the start, so there is something to read before the script
 * runs. People who ask their device for less motion keep that first phrase, still.
 *
 * Pass a list that stays the same between renders (a constant), or the typing starts over.
 */
export default function Typewriter({ phrases, className = '' }: { phrases: readonly string[]; className?: string }) {
  const [text, setText] = useState(phrases[0] ?? '');

  useEffect(() => {
    if (phrases.length < 2) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let index = 0; // the phrase on screen
    let shown = phrases[0].length; // how many of its letters
    let erasing = true;
    let timer = 0;

    const step = () => {
      if (erasing) {
        shown -= 1;
        setText(phrases[index].slice(0, shown));
        if (shown > 0) {
          timer = window.setTimeout(step, ERASE_MS);
        } else {
          erasing = false;
          index = (index + 1) % phrases.length;
          timer = window.setTimeout(step, GAP_MS);
        }
      } else {
        shown += 1;
        setText(phrases[index].slice(0, shown));
        if (shown < phrases[index].length) {
          timer = window.setTimeout(step, TYPE_MS);
        } else {
          erasing = true;
          timer = window.setTimeout(step, HOLD_MS);
        }
      }
    };

    timer = window.setTimeout(step, HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [phrases]);

  return (
    <span className={className}>
      {text}
      <span className="lm-caret" />
    </span>
  );
}
