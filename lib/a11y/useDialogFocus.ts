'use client';

import { useEffect, useRef } from 'react';

const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'summary',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

// Open dialogs, newest last: only the top one reacts to Tab and Escape
const stack: symbol[] = [];

function focusables(root: HTMLElement) {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.closest('[inert]') && (el.offsetWidth > 0 || el.offsetHeight > 0 || el === document.activeElement),
  );
}

/**
 * Makes a dialog usable from the keyboard and with screen readers:
 *  - moves focus into it when it opens (an element marked data-autofocus, else the first text field,
 *    else the first control),
 *  - keeps Tab and Shift+Tab inside it,
 *  - closes it on Escape (only the topmost dialog when dialogs are stacked; not when the key comes
 *    from inside an element marked data-own-escape, which handles Escape itself),
 *  - returns focus to whatever opened it when it closes.
 * Put the returned ref on the element with role="dialog".
 */
export function useDialogFocus<T extends HTMLElement = HTMLDivElement>(open: boolean, onClose?: () => void) {
  const ref = useRef<T>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const id = Symbol('dialog');
    stack.push(id);
    const opener = document.activeElement as HTMLElement | null;

    const focusFirst = () => {
      const root = ref.current;
      if (!root || root.contains(document.activeElement)) return;
      const items = focusables(root);
      const target =
        root.querySelector<HTMLElement>('[data-autofocus]') ??
        items.find((el) => el.matches('input:not([type="radio"]):not([type="checkbox"]), textarea, select')) ??
        items[0] ??
        root;
      if (target === root && !root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    };
    // After the dialog's content has rendered
    const raf = requestAnimationFrame(focusFirst);

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== id) return;
      const root = ref.current;
      if (!root) return;
      if (e.key === 'Escape' && closeRef.current) {
        // A control that handles Escape itself (such as an inline editor) gets it instead
        if (e.target instanceof Element && e.target.closest('[data-own-escape]')) return;
        e.preventDefault();
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = focusables(root);
      if (!items.length) {
        e.preventDefault();
        root.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey && (active === first || !root.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !root.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    // Focus that escapes (a click on the page behind, a script) is pulled back in
    const onFocusIn = (e: FocusEvent) => {
      if (stack[stack.length - 1] !== id) return;
      const root = ref.current;
      if (root && e.target instanceof Node && !root.contains(e.target)) focusFirst();
    };

    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn);
      const i = stack.indexOf(id);
      if (i >= 0) stack.splice(i, 1);
      if (opener && opener.isConnected && typeof opener.focus === 'function') {
        requestAnimationFrame(() => opener.focus({ preventScroll: true }));
      }
    };
  }, [open]);

  return ref;
}
