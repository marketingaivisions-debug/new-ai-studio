'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';

/**
 * The small ⓘ beside a term or setting that needs a word of explanation. Shows on hover, on keyboard focus and on a tap.
 * Never put it inside a <label>: a click on the label's words would then go to this button instead of the field.
 */
export default function InfoTip({ about, children, className = '' }: { about: string; children: string; className?: string }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  const [spot, setSpot] = useState<{ left: number; top: number } | null>(null);

  const close = useCallback(() => {
    pinned.current = false;
    setOpen(false);
  }, []);

  // Above the icon, or under it where there is no room, and always inside the screen
  useLayoutEffect(() => {
    if (!open) return setSpot(null);
    const b = button.current!.getBoundingClientRect();
    const t = bubble.current!.getBoundingClientRect();
    const left = Math.min(Math.max(8, b.left + b.width / 2 - t.width / 2), window.innerWidth - t.width - 8);
    const above = b.top - t.height - 8;
    setSpot({ left, top: above >= 8 ? above : b.bottom + 8 });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !button.current?.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Closes only the hint, not the window it is in
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open, close]);

  return (
    <>
      <button
        ref={button}
        type="button"
        data-tip
        aria-label={`About ${about}`}
        aria-describedby={open ? id : undefined}
        className={`lm-tip-btn ${className}`}
        onPointerEnter={(e) => e.pointerType === 'mouse' && setOpen(true)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && !pinned.current && setOpen(false)}
        onFocus={(e) => e.currentTarget.matches(':focus-visible') && setOpen(true)}
        onBlur={close}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          pinned.current = !pinned.current;
          setOpen(pinned.current);
        }}
      >
        <Info className="w-13 h-13" aria-hidden />
      </button>
      {open &&
        createPortal(
          <span ref={bubble} id={id} role="tooltip" className="lm-tip lm-fade-in font-sans" style={spot ? { left: spot.left, top: spot.top } : { left: 0, top: 0, visibility: 'hidden' }}>
            {children}
          </span>,
          document.body,
        )}
    </>
  );
}
