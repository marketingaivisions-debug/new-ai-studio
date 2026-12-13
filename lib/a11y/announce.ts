'use client';

/**
 * Speaks short status updates to screen reader users ("Claude is writing your app", "Saved")
 * through two hidden live regions: polite (waits for a pause) and assertive (errors, interrupts).
 * Sighted users see the same information in the page already.
 */

const regions: Partial<Record<'polite' | 'assertive', HTMLElement>> = {};
let last = { text: '', at: 0 };

function region(mode: 'polite' | 'assertive') {
  let el = regions[mode];
  if (el && el.isConnected) return el;
  el = document.createElement('div');
  el.setAttribute('aria-live', mode);
  el.setAttribute('aria-atomic', 'true');
  el.setAttribute('role', mode === 'assertive' ? 'alert' : 'status');
  el.className = 'lm-sr-only';
  el.dataset.lumenAnnouncer = mode;
  document.body.appendChild(el);
  regions[mode] = el;
  return el;
}

export function announce(text: string, mode: 'polite' | 'assertive' = 'polite') {
  if (typeof document === 'undefined') return;
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!clean) return;
  // The same message twice in a row within a few seconds is said once
  const now = Date.now();
  if (clean === last.text && now - last.at < 4000) return;
  last = { text: clean, at: now };
  const el = region(mode);
  // Clearing first makes screen readers treat a repeated message as new
  el.textContent = '';
  setTimeout(() => {
    el.textContent = clean;
  }, 60);
}
