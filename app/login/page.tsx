"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Clock, Loader2, MailCheck, MonitorSmartphone, ShieldAlert } from "lucide-react";
import { brand } from "@/config/brand";
import {
  AuthCard,
  AuthHeading,
  AuthShell,
  Checkbox,
  Dialog,
  ErrorNote,
  Field,
  GoogleButton,
  InfoNote,
  OrDivider,
  PasswordChecklist,
  PasswordInput,
  SubmitButton,
  TextInput,
} from "@/components/auth/AuthUI";
import {
  authClient,
  claimSession,
  describeDevice,
  friendlyAuthError,
  passwordIsStrong,
  setRememberMe,
  signOut,
  timeAgo,
  useEmailSuggestion,
  useGoogleEnabled,
} from "@/lib/auth/browser";
import { authEnabled, safeNext } from "@/lib/auth/config";
import { suggestEmailFix } from "@/lib/auth/emailTypos";
import VerifyEmail from "@/components/auth/VerifyEmail";

type View = "form" | "forgot" | "forgot_sent" | "update" | "pending" | "blocked" | "unverified";
type Conflict = { device: string | null; ip: string | null; last_active: string; signed_in_at: string };

const REASONS: Record<string, { text: string; tone: "info" | "warn" | "ok" }> = {
  other_device: { text: "You were signed out because your account signed in somewhere else. It can be signed in on one device or browser at a time.", tone: "warn" },
  signed_out: { text: "You've signed out.", tone: "info" },
  expired: { text: "Your session ended. Sign in again to continue.", tone: "info" },
  // From a sign-up email link (see app/auth/callback)
  verified: { text: "Your email is verified. Sign in to continue.", tone: "ok" },
  link_used: { text: "That link was already used or has expired. If you already verified your email, sign in.", tone: "info" },
};

const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

function LoginFlow() {
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [view, setView] = useState<View>(params.get("mode") === "update" ? "update" : "form");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [remember, setRemember] = useState(true);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState(params.get("error") || "");
  const [notice, setNotice] = useState<{ text: string; tone: "info" | "warn" | "ok" } | null>(
    params.get("verified") ? null : REASONS[params.get("reason") || ""] || null,
  );
  const [blocked, setBlocked] = useState<{ status: string; reason?: string | null } | null>(
    ["suspended", "rejected"].includes(params.get("reason") || "") ? { status: params.get("reason")! } : null,
  );
  const [conflict, setConflict] = useState<Conflict | null>(null);
  // Signed in with a temporary password from an admin: they choose their own before going on
  const [tempMode, setTempMode] = useState(params.get("reason") === "temp_password");
  const googleEnabled = useGoogleEnabled();
  // "Did you mean name@gmail.com?": a misspelled address looks like a wrong password, and its reset email never comes
  const emailFix = useEmailSuggestion(email);
  const applyEmailFix = (fixed: string) => {
    setEmail(fixed);
    setError(""); // the error was about the address as it was typed before
  };
  const claimedOnce = useRef(false);
  const sessionClaimed = useRef(false);
  const passwordSaved = useRef(false);

  useEffect(() => {
    if (params.get("reason") === "pending") setView("pending");
    if (["suspended", "rejected"].includes(params.get("reason") || "")) setView("blocked");
  }, [params]);

  // A reset link can also be used by someone who still has a temporary password
  useEffect(() => {
    if (view !== "update" || tempMode) return;
    authClient()
      ?.rpc("session_state")
      .then(({ data }) => {
        if ((data as { must_change_password?: boolean } | null)?.must_change_password) setTempMode(true);
      });
  }, [view, tempMode]);

  const leave = (dest: string) => {
    window.location.href = dest; // full load so the server sees the new session
  };

  /** After the password (or Google, or an email link) is accepted: approval + one-device check. */
  const finishSignIn = useCallback(
    async (force = false) => {
      const sb = authClient();
      if (!sb) return;
      setBusy(true);
      setError("");
      let leaving = false;
      try {
        const res = await claimSession(force);
        if (res.status === "ok") {
          const stored = window.localStorage.getItem("lumen.rememberChoice");
          setRememberMe(stored === null ? true : stored === "1");
          setConflict(null);
          if (res.must_change_password) {
            sessionClaimed.current = true;
            passwordSaved.current = false;
            setTempMode(true);
            setTouched(false);
            setPassword("");
            setConfirm("");
            setView("update");
            return;
          }
          // Signed in: the form stays busy and untouched until the next page replaces it.
          // (Emptying it here made a correct sign-in look like a password error.)
          leaving = true;
          leave(next);
          return;
        }
        if (res.status === "conflict") {
          setConflict(res);
          return;
        }
        await sb.auth.signOut({ scope: "local" }).catch(() => {});
        setTouched(false);
        setPassword("");
        if (res.status === "pending") {
          setView("pending");
        } else if (res.status === "suspended" || res.status === "rejected") {
          setBlocked({ status: res.status, reason: res.reason });
          setView("blocked");
        } else {
          setError("Your session could not be started. Sign in again.");
        }
      } catch (err) {
        setError(friendlyAuthError(err instanceof Error ? err.message : String(err)));
      } finally {
        if (!leaving) setBusy(false);
      }
    },
    [next],
  );

  // Back to this page with the browser's Back button (restored as it was left): make it usable again
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setBusy(false);
      setGoogleBusy(false);
      setTouched(false);
      setPassword("");
      setConfirm("");
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  // Coming back from Google or an email link: the session exists, finish the checks.
  useEffect(() => {
    if (params.get("step") !== "claim" || claimedOnce.current) return;
    claimedOnce.current = true;
    authClient()
      ?.auth.getSession()
      .then(({ data }) => {
        if (data.session) {
          if (params.get("verified")) setNotice({ text: "Your email is verified.", tone: "ok" });
          finishSignIn(false);
        }
      });
  }, [params, finishSignIn]);

  const signIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setError("");
    if (!isEmail(email) || !password) return;
    const sb = authClient();
    if (!sb) return;
    setBusy(true);
    setNotice(null); // a note about an earlier sign-out is about the past
    window.localStorage.setItem("lumen.rememberChoice", remember ? "1" : "0");
    const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      setBusy(false);
      if (/email not confirmed/i.test(error.message)) {
        setView("unverified");
        return;
      }
      setError(friendlyAuthError(error.message));
      return;
    }
    await finishSignIn(false);
  };

  const continueWithGoogle = async () => {
    const sb = authClient();
    if (!sb) return;
    setGoogleBusy(true);
    window.localStorage.setItem("lumen.rememberChoice", remember ? "1" : "0");
    const { error } = await sb.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback?flow=oauth&next=${encodeURIComponent(next)}` },
    });
    if (error) {
      setGoogleBusy(false);
      setError(friendlyAuthError(error.message));
    }
  };

  const cancelConflict = async () => {
    setConflict(null);
    setTouched(false);
    setPassword("");
    setConfirm("");
    await authClient()?.auth.signOut({ scope: "local" }).catch(() => {});
    // Also when this happens right after choosing a new password: that page needs a sign-in, so it can't stay
    setView("form");
    setNotice({
      text: passwordSaved.current
        ? "Your new password is saved. Sign-in was cancelled, so your account stays signed in on the other device."
        : "Sign-in cancelled. Your account stays signed in on the other device.",
      tone: "info",
    });
  };

  const sendReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setError("");
    if (!isEmail(email)) return;
    setBusy(true);
    const { error } = await authClient()!.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/auth/callback?flow=recovery`,
    });
    setBusy(false);
    if (error) setError(friendlyAuthError(error.message));
    else setView("forgot_sent");
  };

  const saveNewPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setError("");
    if (!passwordIsStrong(password) || password !== confirm) return;
    const sb = authClient()!;
    setBusy(true);
    if (!passwordSaved.current) {
      const { error } = await sb.auth.updateUser({ password });
      if (error) {
        setBusy(false);
        setError(
          /session|jwt|not authenticated/i.test(error.message)
            ? tempMode
              ? "Your sign-in has ended. Sign in again with the temporary password."
              : "This reset link has expired or was already used. Request a new one."
            : friendlyAuthError(error.message),
        );
        return;
      }
      passwordSaved.current = true;
    }
    // Clears "must choose own password" when it was set (does nothing otherwise)
    const { error: finishError } = await sb.rpc("complete_password_change");
    if (finishError) {
      setBusy(false);
      setError("Your new password is saved, but we couldn't finish signing you in. Select Save password again.");
      return;
    }
    // touched is reset too, so the emptied boxes aren't marked as errors while the next page loads
    setTouched(false);
    setPassword("");
    setConfirm("");
    setNotice({ text: "Your password was changed.", tone: "ok" });
    if (sessionClaimed.current) {
      leave(next);
      return;
    }
    await finishSignIn(false);
  };

  const backToSignIn = () => {
    setView("form");
    setError("");
    setTouched(false);
    setBlocked(null);
  };

  if (!authEnabled) {
    return (
      <AuthCard>
        <AuthHeading title="Sign-in isn't set up" sub={`Add NEXT_PUBLIC_LUMEN_AUTH_URL and NEXT_PUBLIC_LUMEN_AUTH_KEY to .env.local, then rebuild ${brand.name}.`} />
        <Link href="/" className="lm-btn lm-btn-dark w-full h-42 mt-20">
          Continue to {brand.name} <ArrowRight className="w-14 h-14" />
        </Link>
      </AuthCard>
    );
  }

  // ---------- status screens ----------
  if (view === "pending") {
    return (
      <AuthCard>
        <StatusIcon tone="warn">
          <Clock className="w-20 h-20" />
        </StatusIcon>
        <AuthHeading
          title="Waiting for approval"
          sub={`Your account is verified and waiting for an administrator to approve it. You can sign in to ${brand.name} as soon as it's approved.`}
        />
        <button className="lm-btn lm-btn-outline w-full h-42 mt-20" onClick={backToSignIn}>
          Back to sign in
        </button>
      </AuthCard>
    );
  }

  if (view === "blocked") {
    const suspended = blocked?.status !== "rejected";
    return (
      <AuthCard>
        <StatusIcon tone="error">
          <ShieldAlert className="w-20 h-20" />
        </StatusIcon>
        <AuthHeading
          title={suspended ? "Account suspended" : "Request not approved"}
          sub={
            suspended
              ? "This account has been suspended, so it can't sign in. Contact the administrator if you think this is a mistake."
              : "An administrator didn't approve this account. Contact the administrator if you think this is a mistake."
          }
        />
        {blocked?.reason && (
          <div className="mt-14">
            <InfoNote>Reason: {blocked.reason}</InfoNote>
          </div>
        )}
        <button className="lm-btn lm-btn-outline w-full h-42 mt-20" onClick={backToSignIn}>
          Back to sign in
        </button>
      </AuthCard>
    );
  }

  if (view === "unverified") {
    return (
      <AuthCard>
        <VerifyEmail email={email} onBack={backToSignIn} />
      </AuthCard>
    );
  }

  if (view === "forgot_sent") {
    // This screen looks the same whether or not the address has an account, so a typo must be easy to spot and fix
    const fixed = suggestEmailFix(email);
    const changeEmail = (to?: string) => {
      if (to) setEmail(to);
      setTouched(false);
      setError("");
      setView("forgot");
    };
    return (
      <AuthCard>
        <StatusIcon>
          <MailCheck className="w-20 h-20" />
        </StatusIcon>
        <AuthHeading
          title="Check your email"
          sub={<>If there&apos;s an account for <b className="text-[var(--lm-ink)] break-words">{email.trim()}</b>, we sent a link to reset its password. The link works once and expires after a short time.</>}
        />
        {fixed && (
          <div className="mt-16">
            <InfoNote tone="warn">
              That address looks mistyped, so the email may never arrive.{" "}
              <button type="button" className="max-w-full text-left break-words font-medium underline underline-offset-2 hover:no-underline" onClick={() => changeEmail(fixed)}>
                Use {fixed} instead
              </button>
            </InfoNote>
          </div>
        )}
        <p className="mt-12 text-[13px] leading-[19px] text-[var(--lm-ink-3)]">
          No email after a few minutes? Check that the address above is spelled correctly, then look in your spam or junk folder. Open the link in this same browser.
        </p>
        <button className="lm-btn lm-btn-outline w-full h-42 mt-20" onClick={backToSignIn}>
          Back to sign in
        </button>
        <button className="lm-btn lm-btn-ghost w-full h-40 mt-8" onClick={() => changeEmail()}>
          Use a different email address
        </button>
      </AuthCard>
    );
  }

  if (view === "forgot") {
    const emailErr = touched && !isEmail(email) ? "Enter a valid email address." : undefined;
    return (
      <AuthCard>
        <AuthHeading title="Reset your password" sub="Enter the email you signed up with and we'll send you a reset link." />
        <form onSubmit={sendReset} className="mt-24 flex flex-col gap-14" noValidate>
          <Field label="Email address" error={emailErr} suggestion={emailFix} onUseSuggestion={applyEmailFix}>
            {(id, d) => (
              <TextInput id={id} aria-describedby={d} invalid={!!emailErr} type="email" autoComplete="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
            )}
          </Field>
          {error && <ErrorNote>{error}</ErrorNote>}
          <SubmitButton busy={busy}>Send reset link</SubmitButton>
        </form>
        <button className="lm-btn lm-btn-ghost w-full h-40 mt-8" onClick={backToSignIn}>
          Back to sign in
        </button>
      </AuthCard>
    );
  }

  if (view === "update") {
    const weak = touched && !passwordIsStrong(password) ? "Your password doesn't meet all the requirements yet." : undefined;
    const mismatch = touched && confirm !== password ? "The passwords don't match." : undefined;
    return (
      <AuthCard>
        {tempMode ? (
          <AuthHeading
            title="Choose your own password"
            sub="You signed in with a temporary password from your administrator. Choose your own to continue. Only you will know it."
          />
        ) : (
          <AuthHeading title="Choose a new password" sub="You'll use it to sign in from now on." />
        )}
        <form onSubmit={saveNewPassword} className="mt-24 flex flex-col gap-14" noValidate>
          <Field label="New password" error={weak}>
            {(id, d) => <PasswordInput id={id} aria-describedby={d} invalid={!!weak} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />}
          </Field>
          <PasswordChecklist password={password} />
          <Field label="Confirm new password" error={mismatch}>
            {(id, d) => <PasswordInput id={id} aria-describedby={d} invalid={!!mismatch} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
          </Field>
          {error && <ErrorNote>{error}</ErrorNote>}
          <SubmitButton busy={busy}>{tempMode ? "Save and continue" : "Save password"}</SubmitButton>
        </form>
        {tempMode && (
          <>
            <p className="mt-14 text-center text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
              By continuing, you agree to the{" "}
              <Link href="/terms" target="_blank" className="underline underline-offset-2 hover:text-[var(--lm-ink)]">
                Terms
              </Link>{" "}
              and{" "}
              <Link href="/privacy" target="_blank" className="underline underline-offset-2 hover:text-[var(--lm-ink)]">
                Privacy Policy
              </Link>
              .
            </p>
            <button type="button" className="lm-btn lm-btn-ghost w-full h-40 mt-8" disabled={busy} onClick={() => signOut({ redirect: "/login?reason=signed_out" })}>
              Sign out
            </button>
          </>
        )}
        <ConflictDialog conflict={conflict} busy={busy} onConfirm={() => finishSignIn(true)} onCancel={cancelConflict} />
      </AuthCard>
    );
  }

  // ---------- sign-in form ----------
  const emailErr = touched && !isEmail(email) ? "Enter a valid email address." : undefined;
  const passErr = touched && !password ? "Enter your password." : undefined;
  return (
    <AuthCard>
      <AuthHeading title="Welcome back" sub={`Sign in to keep building with ${brand.name}.`} />

      {(notice || params.get("step") === "claim") && (
        <div className="mt-16">
          {notice ? (
            <InfoNote tone={notice.tone}>{notice.text}</InfoNote>
          ) : (
            <InfoNote>
              <span className="inline-flex items-center gap-6">
                <Loader2 className="w-12 h-12 animate-spin" /> Finishing sign-in…
              </span>
            </InfoNote>
          )}
        </div>
      )}

      {googleEnabled && (
        <>
          <div className="mt-24">
            <GoogleButton onClick={continueWithGoogle} busy={googleBusy} />
          </div>
          <OrDivider />
        </>
      )}

      <form onSubmit={signIn} className={`${googleEnabled ? "" : "mt-24"} flex flex-col gap-14`} noValidate>
        <Field label="Email address" error={emailErr} suggestion={emailFix} onUseSuggestion={applyEmailFix}>
          {(id, d) => (
            <TextInput id={id} aria-describedby={d} invalid={!!emailErr} type="email" autoComplete="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          )}
        </Field>
        <Field
          label="Password"
          error={passErr}
          aside={
            <button type="button" className="text-[12px] text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)] underline-offset-2 hover:underline" onClick={() => { setView("forgot"); setTouched(false); setError(""); }}>
              Forgot password?
            </button>
          }
        >
          {(id, d) => <PasswordInput id={id} aria-describedby={d} invalid={!!passErr} autoComplete="current-password" placeholder="Your password" value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        <Checkbox checked={remember} onChange={setRemember}>
          Remember me on this device
        </Checkbox>
        {error && <ErrorNote>{error}</ErrorNote>}
        <SubmitButton busy={busy}>{busy ? "Signing in…" : "Sign in"}</SubmitButton>
      </form>

      <p className="mt-20 text-center text-[13px] text-[var(--lm-ink-2)]">
        Don&apos;t have an account?{" "}
        <Link href={`/signup${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-medium text-[var(--lm-ink)] hover:underline underline-offset-2">
          Sign up
        </Link>
      </p>

      <ConflictDialog conflict={conflict} busy={busy} onConfirm={() => finishSignIn(true)} onCancel={cancelConflict} />
    </AuthCard>
  );
}

function ConflictDialog({ conflict, busy, onConfirm, onCancel }: { conflict: Conflict | null; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <Dialog open={!!conflict} onClose={busy ? undefined : onCancel} labelledBy="conflict-title">
      <StatusIcon tone="warn">
        <MonitorSmartphone className="w-20 h-20" />
      </StatusIcon>
      <h2 id="conflict-title" className="text-[20px] leading-[26px] font-semibold tracking-[-0.01em]">
        Signed in on another device
      </h2>
      <p className="mt-6 text-[14px] leading-[21px] text-[var(--lm-ink-2)]">
        Your account can only be used on one device at a time. To continue here, log out from the other device.
      </p>
      {conflict && (
        <div className="mt-14 rounded-12 border border-[var(--lm-line)] bg-[var(--lm-bg)] px-14 py-12 text-[13px]">
          <div className="font-medium text-[var(--lm-ink)]">{describeDevice(conflict.device)}</div>
          <div className="mt-2 text-[var(--lm-ink-3)]">
            Last active {timeAgo(conflict.last_active)}
            {conflict.ip ? ` · IP ${conflict.ip}` : ""}
          </div>
        </div>
      )}
      <div className="mt-20 flex flex-col gap-8">
        <button className="lm-btn lm-btn-dark w-full h-42 text-[14px]" onClick={onConfirm} disabled={busy}>
          {busy && <Loader2 className="w-16 h-16 animate-spin" />}
          Log out from other device
        </button>
        <button className="lm-btn lm-btn-ghost w-full h-40" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}

function StatusIcon({ children, tone = "info" }: { children: React.ReactNode; tone?: "info" | "warn" | "error" }) {
  const bg = { info: "bg-[var(--lm-chip)] text-[var(--lm-ink)]", warn: "bg-[var(--lm-warn-bg)] text-[var(--lm-warn-ink)]", error: "bg-[var(--lm-danger-bg)] text-[var(--lm-danger-ink)]" }[tone];
  return <div className={`w-44 h-44 rounded-full flex items-center justify-center mb-16 ${bg}`}>{children}</div>;
}

export default function LoginPage() {
  return (
    <AuthShell>
      <Suspense fallback={<AuthCard><Loader2 className="w-20 h-20 animate-spin mx-auto" /></AuthCard>}>
        <LoginFlow />
      </Suspense>
    </AuthShell>
  );
}
