'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2, MailCheck } from 'lucide-react';
import { AuthHeading, ErrorNote, InfoNote } from './AuthUI';
import { authClient, friendlyAuthError } from '@/lib/auth/browser';
import { emailCodeEnabled } from '@/lib/auth/config';
import { suggestEmailFix } from '@/lib/auth/emailTypos';

// Both must match Supabase (Authentication → Sign In / Providers → Email):
// "Email OTP length" is 8 digits and "Email OTP expiration" is 3600 seconds (1 hour).
// The emails in supabase/templates say "expires in 1 hour" too: change them together.
export const OTP_LENGTH = 8;
const OTP_EXPIRY_MIN = 60;
const EXPIRY_TEXT = '1 hour'; // OTP_EXPIRY_MIN in words
const MAX_ATTEMPTS = 5;
const MAX_RESENDS = 3;
const RESEND_COOLDOWN = 60;

/**
 * One box per digit of the one-time code: type, paste, arrow keys and backspace all work.
 * Long codes (8+) get a wider gap in the middle so they read in two groups, like "1234 5678".
 */
export function OtpInput({ value, onChange, disabled, invalid, onComplete }: { value: string; onChange: (v: string) => void; disabled?: boolean; invalid?: boolean; onComplete?: (v: string) => void }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length: OTP_LENGTH }, (_, i) => value[i] || '');

  const setAt = (i: number, d: string) => {
    const next = (value.slice(0, i) + d + value.slice(i + 1)).replace(/\D/g, '').slice(0, OTP_LENGTH);
    onChange(next);
    if (next.length === OTP_LENGTH) onComplete?.(next);
  };

  return (
    <div className={`flex ${OTP_LENGTH >= 8 ? 'gap-6' : 'gap-8'}`} role="group" aria-label="Verification code">
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          value={d}
          disabled={disabled}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          aria-label={`Digit ${i + 1}`}
          aria-invalid={invalid || undefined}
          maxLength={OTP_LENGTH}
          className={`lm-input !h-48 !px-0 flex-1 min-w-0 text-center text-[20px] font-semibold tabular-nums ${OTP_LENGTH >= 8 && OTP_LENGTH % 2 === 0 && i === OTP_LENGTH / 2 ? 'ml-6' : ''} ${invalid ? '!border-[var(--lm-danger-ink)]' : ''}`}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const typed = e.target.value.replace(/\D/g, '');
            if (!typed) return;
            if (typed.length > 1) {
              // pasted or autofilled the whole code
              const full = (value.slice(0, i) + typed).slice(0, OTP_LENGTH);
              onChange(full);
              refs.current[Math.min(full.length, OTP_LENGTH - 1)]?.focus();
              if (full.length === OTP_LENGTH) onComplete?.(full);
              return;
            }
            setAt(i, typed);
            refs.current[i + 1]?.focus();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace') {
              e.preventDefault();
              if (d) setAt(i, '');
              else if (i > 0) {
                onChange(value.slice(0, i - 1) + value.slice(i));
                refs.current[i - 1]?.focus();
              }
            } else if (e.key === 'ArrowLeft' && i > 0) refs.current[i - 1]?.focus();
            else if (e.key === 'ArrowRight' && i < OTP_LENGTH - 1) refs.current[i + 1]?.focus();
          }}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, OTP_LENGTH);
            if (!pasted) return;
            e.preventDefault();
            onChange(pasted);
            refs.current[Math.min(pasted.length, OTP_LENGTH - 1)]?.focus();
            if (pasted.length === OTP_LENGTH) onComplete?.(pasted);
          }}
        />
      ))}
    </div>
  );
}

/**
 * The step after signing up: confirm the email address. The screen asks for what the email has
 * (see `emailCodeEnabled` in lib/auth/config):
 *   - a link only (Supabase's built-in email): "Check your email", open the link, then sign in;
 *   - a code and a link (the branded email): enter the code here.
 * Limits: 5 wrong tries per code, codes and links expire, and up to 3 resends a minute apart.
 * `sentAt` is when the latest email was sent, if known. It is missing when someone tries to sign in
 * before confirming, so the screen then says "confirm your email first".
 * `onFixEmail` lets the sign-up page reopen its form with a corrected address (see the note below).
 */
export default function VerifyEmail({ email, sentAt, onBack, onFixEmail }: { email: string; sentAt?: number | null; onBack?: () => void; onFixEmail?: (fixed: string) => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempts, setAttempts] = useState(0);
  const [resends, setResends] = useState(0);
  const [cooldown, setCooldown] = useState(sentAt ? RESEND_COOLDOWN : 0);
  const [sent, setSent] = useState<number | null>(sentAt ?? null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const minutesLeft = sent ? Math.ceil((sent + OTP_EXPIRY_MIN * 60_000 - now) / 60_000) : null;
  const expired = minutesLeft !== null && minutesLeft <= 0;
  const locked = attempts >= MAX_ATTEMPTS;

  const verify = async (value = code) => {
    if (busy || locked || expired) return;
    if (value.length !== OTP_LENGTH) {
      setError(`Enter all ${OTP_LENGTH} digits of the code.`);
      return;
    }
    const sb = authClient();
    if (!sb) return;
    setBusy(true);
    setError('');
    setNotice('');
    const { data, error } = await sb.auth.verifyOtp({ email: email.trim(), token: value, type: 'signup' });
    if (error || !data.session) {
      setBusy(false);
      const used = attempts + 1;
      setAttempts(used);
      setCode('');
      const left = MAX_ATTEMPTS - used;
      const msg = error?.message || '';
      if (/rate limit|too many|security purposes/i.test(msg)) setError('Too many tries. Wait a minute, then try again.');
      else if (left <= 0) setError('Too many wrong codes. Send yourself a new code to try again.');
      else if (/expired|invalid|not found/i.test(msg) || !msg) setError(`That code is wrong or has expired. ${left} ${left === 1 ? 'try' : 'tries'} left.`);
      else setError(friendlyAuthError(msg));
      return;
    }
    // Verified and signed in: the login page checks approval and the one-device rule.
    window.location.href = '/login?step=claim&verified=1';
  };

  const resend = async () => {
    if (resends >= MAX_RESENDS || cooldown > 0) return;
    const sb = authClient();
    if (!sb) return;
    setResending(true);
    setError('');
    const { error } = await sb.auth.resend({
      type: 'signup',
      email: email.trim(),
      options: { emailRedirectTo: `${window.location.origin}/auth/callback?flow=signup` },
    });
    setResending(false);
    if (error) {
      setError(friendlyAuthError(error.message));
      return;
    }
    setResends((n) => n + 1);
    setCooldown(RESEND_COOLDOWN);
    setSent(Date.now());
    setAttempts(0);
    setCode('');
    setNotice(emailCodeEnabled ? 'We sent a new code. Earlier codes no longer work.' : 'We sent a new link. Earlier links no longer work.');
  };

  // An account made with a misspelled address ("name@gmil.com") can never be confirmed:
  // say so here instead of letting the person wait for an email that cannot arrive.
  const fixed = suggestEmailFix(email);
  const fixLabel = 'Sign up again with that address';
  const fixClass = 'font-medium underline underline-offset-2 hover:no-underline';
  const typoNote = fixed && (
    <InfoNote tone="warn">
      That address looks mistyped, so the email may never arrive. Did you mean <b className="break-words">{fixed}</b>?{' '}
      {onFixEmail ? (
        <button type="button" className={`text-left ${fixClass}`} onClick={() => onFixEmail(fixed)}>
          {fixLabel}
        </button>
      ) : (
        <Link href="/signup" className={fixClass}>
          {fixLabel}
        </Link>
      )}
    </InfoNote>
  );

  const resendButton = (what: 'code' | 'link') => (
    <button type="button" className="lm-btn lm-btn-ghost w-full h-40" onClick={resend} disabled={resending || cooldown > 0 || resends >= MAX_RESENDS}>
      {resending && <Loader2 className="w-14 h-14 animate-spin" />}
      {resends >= MAX_RESENDS ? 'Resend limit reached' : cooldown > 0 ? `Didn't get it? Resend in ${cooldown}s` : `Didn't get it? Send a new ${what}`}
    </button>
  );

  // The email only has a confirmation link: nothing to type here.
  if (!emailCodeEnabled) {
    const address = <b className="text-[var(--lm-ink)] break-words">{email.trim()}</b>;
    return (
      <>
        <div className="w-44 h-44 rounded-full flex items-center justify-center mb-16 bg-[var(--lm-chip)]">
          <MailCheck className="w-20 h-20" />
        </div>
        <AuthHeading
          title={sentAt ? 'Check your email' : 'Confirm your email first'}
          sub={
            sentAt ? (
              <>We sent a confirmation link to {address}. Open the link to confirm your email address.</>
            ) : (
              <>Open the confirmation link in the email we sent to {address} when you signed up.</>
            )
          }
        />
        <p className="mt-12 text-[13px] leading-[19px] text-[var(--lm-ink-3)]">
          The link works once and expires {EXPIRY_TEXT} after it&apos;s sent. Can&apos;t find the email? Check your spam or junk folder.
        </p>

        <div className="mt-20 flex flex-col gap-8">
          {typoNote}
          {notice && <InfoNote tone="ok">{notice}</InfoNote>}
          {error && <ErrorNote>{error}</ErrorNote>}
          {onBack ? (
            <button type="button" className="lm-btn lm-btn-dark w-full h-42 text-[14px]" onClick={onBack}>
              I&apos;ve confirmed my email
            </button>
          ) : (
            <Link href="/login" className="lm-btn lm-btn-dark w-full h-42 text-[14px]">
              I&apos;ve confirmed my email
            </Link>
          )}
          {resendButton('link')}
        </div>

        <p className="mt-12 text-[12px] leading-[18px] text-[var(--lm-ink-3)] text-center">After you confirm, an administrator reviews your account before you can sign in.</p>
      </>
    );
  }

  return (
    <>
      <div className="w-44 h-44 rounded-full flex items-center justify-center mb-16 bg-[var(--lm-chip)]">
        <MailCheck className="w-20 h-20" />
      </div>
      <AuthHeading
        title="Verify your email"
        sub={
          <>
            Enter the {OTP_LENGTH}-digit code we sent to <b className="text-[var(--lm-ink)] break-words">{email.trim()}</b>. You can also open the link in that email.
          </>
        }
      />

      <form
        className="mt-20 flex flex-col gap-12"
        onSubmit={(e) => {
          e.preventDefault();
          verify();
        }}
        noValidate
      >
        <OtpInput value={code} onChange={(v) => { setCode(v); if (error) setError(''); }} disabled={busy || locked || expired} invalid={!!error} onComplete={(v) => verify(v)} />
        <div className="text-[12px] text-[var(--lm-ink-3)] min-h-18">
          {expired
            ? 'This code has expired. Send yourself a new one.'
            : minutesLeft !== null
              ? `The code expires in ${minutesLeft} min and works once.`
              : 'Use the most recent code we sent you. Codes expire and work once.'}
        </div>
        {typoNote}
        {notice && <InfoNote tone="ok">{notice}</InfoNote>}
        {error && <ErrorNote>{error}</ErrorNote>}
        <button type="submit" className="lm-btn lm-btn-dark w-full h-42 text-[14px]" disabled={busy || locked || expired || code.length !== OTP_LENGTH} aria-busy={busy}>
          {busy && <Loader2 className="w-16 h-16 animate-spin" />}
          Verify email
        </button>
      </form>

      <div className="mt-8 flex flex-col gap-4">
        <p className="text-center text-[12px] leading-[18px] text-[var(--lm-ink-3)]">Can&apos;t find the email? Check your spam or junk folder.</p>
        {resendButton('code')}
        {onBack ? (
          <button className="lm-btn lm-btn-ghost w-full h-40" onClick={onBack}>
            Back to sign in
          </button>
        ) : (
          <Link href="/login" className="lm-btn lm-btn-ghost w-full h-40">
            Back to sign in
          </Link>
        )}
      </div>

      <p className="mt-12 text-[12px] leading-[18px] text-[var(--lm-ink-3)] text-center">After you verify, an administrator reviews your account before you can sign in.</p>
    </>
  );
}
