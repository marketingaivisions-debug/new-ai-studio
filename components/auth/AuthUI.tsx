'use client';

import InfoTip from '@/components/lovable/guide/InfoTip';
import { useEffect, useId, useState } from 'react';
import { Check, Eye, EyeOff, Info, Loader2, Sparkles } from 'lucide-react';
import { brand } from '@/config/brand';
import { BrandLockup } from '@/components/lovable/Logo';
import { PASSWORD_RULES } from '@/lib/auth/browser';
import { useDialogFocus } from '@/lib/a11y/useDialogFocus';

/** Centered card under the home page's aurora sky, used by every sign-in page. */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="lm-app min-h-screen relative overflow-x-clip flex flex-col">
      <div className="lm-sky" aria-hidden />
      <header className="relative z-10">
        {/* On the same centre line as the card below it */}
        <div className="px-16 pt-28 pb-24 sm:pt-36 flex justify-center">
          <BrandLockup />
        </div>
      </header>
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-16 pb-56">
        <div className="mb-18 inline-flex items-center gap-8 h-30 px-12 rounded-full bg-[var(--lm-chip)] border border-[var(--lm-line-2)] text-[13px] text-[var(--lm-ink-2)] backdrop-blur">
          <Sparkles className="w-14 h-14" />
          {brand.tagline}
        </div>
        {children}
      </main>
    </div>
  );
}

export function AuthCard({ children, wide = false }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`lm-card lm-glass-card w-full ${wide ? 'max-w-[440px]' : 'max-w-[400px]'} p-24 sm:p-32 lm-fade-in`}>
      {children}
    </div>
  );
}

export function AuthHeading({ title, sub }: { title: string; sub?: React.ReactNode }) {
  return (
    <>
      <h1 className="text-[26px] leading-[32px] font-semibold tracking-[-0.02em] text-[var(--lm-ink)]">{title}</h1>
      {sub && <p className="mt-6 text-[14px] leading-[21px] text-[var(--lm-ink-2)]">{sub}</p>}
    </>
  );
}

export function Field({
  label,
  error,
  aside,
  tip,
  hint,
  suggestion,
  onUseSuggestion,
  children,
}: {
  label: string;
  error?: string;
  aside?: React.ReactNode;
  /** Explains a term or a harder choice, behind an ⓘ beside the label */
  tip?: string;
  /** What to write and why, always shown under the box */
  hint?: string;
  /** A likely correction of what was typed, offered under the box as "Did you mean …?" */
  suggestion?: string | null;
  /** Makes the box offer suggestions; called with the suggestion when the person takes it */
  onUseSuggestion?: (value: string) => void;
  children: (id: string, describedBy?: string) => React.ReactNode;
}) {
  const id = useId();
  const errId = `${id}-err`;
  const hintId = `${id}-hint`;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-4">
          <label htmlFor={id} className="text-[13px] font-medium text-[var(--lm-ink)]">
            {label}
          </label>
          {tip && <InfoTip about={label}>{tip}</InfoTip>}
        </span>
        {aside}
      </div>
      {children(id, error ? errId : hint ? hintId : undefined)}
      {hint && !error && (
        <span id={hintId} className="text-[12px] leading-[17px] text-[var(--lm-ink-3)]">
          {hint}
        </span>
      )}
      {error && (
        <span id={errId} className="text-[12px] text-[var(--lm-danger-ink)]">
          {error}
        </span>
      )}
      {onUseSuggestion && (
        // Always in the page so screen readers announce the offer when it appears; takes no room while empty
        <p aria-live="polite" className="empty:-mt-6 text-[12px] leading-[18px] text-[var(--lm-ink-2)]">
          {suggestion && (
            <>
              Did you mean{' '}
              <button
                type="button"
                className="max-w-full text-left break-words font-medium text-[var(--lm-ink)] underline underline-offset-2 hover:no-underline"
                onClick={() => {
                  onUseSuggestion(suggestion);
                  document.getElementById(id)?.focus();
                }}
              >
                {suggestion}
              </button>
              ?
            </>
          )}
        </p>
      )}
    </div>
  );
}

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  const { invalid, className = '', ...rest } = props;
  return (
    <input
      {...rest}
      aria-invalid={invalid || undefined}
      className={`lm-input h-42 ${invalid ? '!border-[var(--lm-danger-ink)]' : ''} ${className}`}
    />
  );
}

export function PasswordInput(props: React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  const [show, setShow] = useState(false);
  const { invalid, ...rest } = props;
  return (
    <span className="relative block">
      <TextInput {...rest} invalid={invalid} type={show ? 'text' : 'password'} className="pr-44" />
      <button
        type="button"
        className="absolute right-4 top-1/2 -translate-y-1/2 w-36 h-36 rounded-8 flex items-center justify-center text-[var(--lm-ink-3)] hover:text-[var(--lm-ink)]"
        onClick={() => setShow((v) => !v)}
        aria-label={show ? 'Hide password' : 'Show password'}
      >
        {show ? <EyeOff className="w-16 h-16" /> : <Eye className="w-16 h-16" />}
      </button>
    </span>
  );
}

export function PasswordChecklist({ password }: { password: string }) {
  return (
    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-12 gap-y-4 mt-2" aria-label="Password requirements">
      {PASSWORD_RULES.map((r) => {
        const ok = r.test(password);
        return (
          <li key={r.label} className={`flex items-center gap-6 text-[12px] ${ok ? 'text-[var(--lm-ok)]' : 'text-[var(--lm-ink-3)]'}`}>
            <span className={`w-14 h-14 rounded-full flex items-center justify-center ${ok ? 'bg-[var(--lm-ok-bg)]' : 'bg-[var(--lm-chip)]'}`}>
              {ok && <Check className="w-10 h-10" />}
            </span>
            {r.label}
          </li>
        );
      })}
    </ul>
  );
}

export function Checkbox({
  checked,
  onChange,
  children,
  invalid,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: React.ReactNode;
  invalid?: boolean;
}) {
  return (
    <label className="flex items-start gap-10 cursor-pointer select-none text-[13px] leading-[19px] text-[var(--lm-ink-2)]">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className={`mt-2 w-16 h-16 shrink-0 accent-[var(--lm-brand)] ${invalid ? 'outline outline-1 outline-[color:var(--lm-danger-ink)] rounded-4' : ''}`}
      />
      <span>{children}</span>
    </label>
  );
}

export function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="rounded-10 border border-[var(--lm-danger-line)] bg-[var(--lm-danger-bg)] px-12 py-10 text-[13px] leading-[19px] text-[var(--lm-danger-ink)]">
      {children}
    </div>
  );
}

export function InfoNote({ children, tone = 'info' }: { children: React.ReactNode; tone?: 'info' | 'warn' | 'ok' }) {
  const styles = {
    info: 'border-[var(--lm-line-2)] bg-[var(--lm-chip)] text-[var(--lm-ink-2)]',
    warn: 'border-[var(--lm-warn-line)] bg-[var(--lm-warn-bg)] text-[var(--lm-warn-ink)]',
    ok: 'border-[var(--lm-ok-line)] bg-[var(--lm-ok-bg)] text-[var(--lm-ok-ink)]',
  }[tone];
  return (
    <div role="status" className={`flex gap-8 rounded-10 border px-12 py-10 text-[13px] leading-[19px] ${styles}`}>
      <Info className="w-14 h-14 mt-2 shrink-0" />
      {/* min-w-0: a long address inside the note wraps instead of pushing the note wider than the card */}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function SubmitButton({ busy, children, disabled }: { busy?: boolean; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button type="submit" className="lm-btn lm-btn-dark w-full h-42 text-[14px]" disabled={busy || disabled} aria-busy={busy}>
      {busy && <Loader2 className="w-16 h-16 animate-spin" />}
      {children}
    </button>
  );
}

export function OrDivider() {
  return (
    <div className="flex items-center gap-12 my-18 text-[12px] text-[var(--lm-ink-3)]">
      <span className="flex-1 h-1 bg-[var(--lm-line)]" />
      or
      <span className="flex-1 h-1 bg-[var(--lm-line)]" />
    </div>
  );
}

export function GoogleButton({ onClick, busy, label = 'Continue with Google' }: { onClick: () => void; busy?: boolean; label?: string }) {
  return (
    <button type="button" className="lm-btn lm-btn-outline w-full h-42 text-[14px]" onClick={onClick} disabled={busy}>
      {busy ? (
        <Loader2 className="w-16 h-16 animate-spin" />
      ) : (
        <svg viewBox="0 0 24 24" className="w-16 h-16" aria-hidden>
          <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z" />
          <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z" />
          <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.3a12 12 0 0 0 0 10.8z" />
          <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z" />
        </svg>
      )}
      {label}
    </button>
  );
}

/** Small modal dialog with a dimmed backdrop. Closes on Escape when `onClose` is given. */
export function Dialog({ open, onClose, children, labelledBy }: { open: boolean; onClose?: () => void; children: React.ReactNode; labelledBy?: string }) {
  const ref = useDialogFocus(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-16">
      <div className="absolute inset-0 bg-[var(--lm-scrim)] backdrop-blur-[2px] lm-fade-in" onClick={onClose} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        className="lm-card relative w-full max-w-[420px] max-h-[calc(100dvh-32px)] overflow-y-auto lm-scroll p-24 bg-[var(--lm-raised)] lm-pop-in"
      >
        {children}
      </div>
    </div>
  );
}
