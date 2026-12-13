'use client';

import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AlertTriangle } from 'lucide-react';
import { Dialog } from '@/components/auth/AuthUI';

export type ConfirmOptions = {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button, for deleting or disconnecting things */
  danger?: boolean;
};

let seq = 0;

function ConfirmDialog({ opts, done }: { opts: ConfirmOptions; done: (ok: boolean) => void }) {
  const [open, setOpen] = useState(true);
  const id = `lm-confirm-${++seq}`;
  const finish = (ok: boolean) => {
    setOpen(false);
    done(ok);
  };
  return (
    <Dialog open={open} onClose={() => finish(false)} labelledBy={`${id}-title`}>
      <div className="flex gap-12">
        {opts.danger && (
          <span className="shrink-0 w-32 h-32 rounded-8 bg-[#fdecea] text-[var(--lm-danger)] flex items-center justify-center" aria-hidden>
            <AlertTriangle className="w-16 h-16" />
          </span>
        )}
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="text-[16px] font-semibold leading-[22px] text-[var(--lm-ink)]">
            {opts.title}
          </h2>
          {opts.message && <p className="mt-6 text-[13px] leading-[20px] text-[var(--lm-ink-2)] whitespace-pre-line">{opts.message}</p>}
        </div>
      </div>
      <div className="mt-20 flex justify-end gap-8">
        {/* Cancel gets focus first, so Enter never deletes by accident */}
        <button className="lm-btn lm-btn-outline" onClick={() => finish(false)} data-autofocus>
          {opts.cancelLabel || 'Cancel'}
        </button>
        <button
          className={`lm-btn ${opts.danger ? 'lm-btn-danger' : 'lm-btn-dark'}`}
          onClick={() => finish(true)}
        >
          {opts.confirmLabel || 'Confirm'}
        </button>
      </div>
    </Dialog>
  );
}

/** A styled replacement for window.confirm(). Resolves true when the person confirms. */
export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  if (typeof document === 'undefined') return Promise.resolve(false);
  return new Promise((resolve) => {
    const host = document.createElement('div');
    host.className = 'lm-app';
    document.body.appendChild(host);
    const root = createRoot(host);
    const done = (ok: boolean) => {
      resolve(ok);
      // Let focus return to the opener before the dialog's DOM goes away
      setTimeout(() => {
        root.unmount();
        host.remove();
      }, 50);
    };
    root.render(<ConfirmDialog opts={opts} done={done} />);
  });
}
