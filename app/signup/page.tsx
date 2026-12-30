"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { brand } from "@/config/brand";
import {
  AuthCard,
  AuthHeading,
  AuthShell,
  Checkbox,
  ErrorNote,
  Field,
  GoogleButton,
  OrDivider,
  PasswordChecklist,
  PasswordInput,
  SubmitButton,
  TextInput,
} from "@/components/auth/AuthUI";
import { authClient, friendlyAuthError, passwordIsStrong, useEmailSuggestion, useGoogleEnabled } from "@/lib/auth/browser";
import { authEnabled, safeNext } from "@/lib/auth/config";
import VerifyEmail from "@/components/auth/VerifyEmail";

const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

function SignupForm() {
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState("");
  const [sentAt, setSentAt] = useState<number | null>(null);
  const googleEnabled = useGoogleEnabled();
  // "Did you mean name@gmail.com?": an account made with a misspelled address can never be confirmed
  const emailFix = useEmailSuggestion(email);

  const errors = {
    name: !name.trim() ? "Enter your full name." : name.trim().length > 100 ? "Use 100 characters or fewer." : undefined,
    email: !isEmail(email) ? "Enter a valid email address." : undefined,
    password: !passwordIsStrong(password) ? "Your password doesn't meet all the requirements yet." : undefined,
    confirm: !confirm ? "Confirm your password." : confirm !== password ? "The passwords don't match." : undefined,
    agree: !terms || !privacy ? "Accept the Terms of Service and the Privacy Policy to continue." : undefined,
  };
  const show = (k: keyof typeof errors) => (touched ? errors[k] : undefined);

  const callbackUrl = () => `${window.location.origin}/auth/callback?flow=signup`;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setError("");
    if (Object.values(errors).some(Boolean)) return;
    const sb = authClient();
    if (!sb) return;
    setBusy(true);
    const { data, error } = await sb.auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: callbackUrl(),
        data: { full_name: name.trim(), terms_accepted_at: new Date().toISOString() },
      },
    });
    setBusy(false);
    if (error) {
      setError(friendlyAuthError(error.message));
      return;
    }
    // Supabase answers an already-registered email with a user that has no identities.
    if (data.user && (data.user.identities?.length ?? 0) === 0) {
      setError("There's already an account with this email. Sign in instead, or reset your password.");
      return;
    }
    if (data.session) {
      // Email confirmation is switched off in Supabase: the account still waits for approval.
      await sb.auth.signOut({ scope: "local" }).catch(() => {});
      window.location.href = "/login?reason=pending";
      return;
    }
    setPassword("");
    setConfirm("");
    setSentAt(Date.now());
  };

  const signUpWithGoogle = async () => {
    setTouched(true);
    if (errors.agree) return;
    const sb = authClient();
    if (!sb) return;
    setGoogleBusy(true);
    window.localStorage.setItem("lumen.rememberChoice", "1");
    const { error } = await sb.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback?flow=oauth&next=${encodeURIComponent(next)}` },
    });
    if (error) {
      setGoogleBusy(false);
      setError(friendlyAuthError(error.message));
    }
  };

  if (!authEnabled) {
    return (
      <AuthCard>
        <AuthHeading title="Sign-up isn't set up" sub={`${brand.name} has no account system configured yet.`} />
      </AuthCard>
    );
  }

  if (sentAt) {
    return (
      <AuthCard>
        <VerifyEmail
          email={email}
          sentAt={sentAt}
          onFixEmail={(fixed) => {
            // Back to the form with the corrected address; the passwords were emptied after the first try
            setEmail(fixed);
            setTouched(false);
            setError("");
            setSentAt(null);
          }}
        />
      </AuthCard>
    );
  }

  return (
    <AuthCard wide>
      <AuthHeading title="Create your account" sub={`Start turning ideas into apps with ${brand.name}.`} />

      {googleEnabled && (
        <>
          <div className="mt-24">
            <GoogleButton onClick={signUpWithGoogle} busy={googleBusy} label="Sign up with Google" />
          </div>
          <OrDivider />
        </>
      )}

      <form onSubmit={submit} className={`${googleEnabled ? "" : "mt-24"} flex flex-col gap-14`} noValidate>
        <Field label="Full name" hint="Shown in your account, and to our team when they approve it." error={show("name")}>
          {(id, d) => <TextInput id={id} aria-describedby={d} invalid={!!show("name")} autoComplete="name" placeholder="Jane Cooper" value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={100} />}
        </Field>
        <Field label="Email address" hint="You sign in with it, so use one you can open." error={show("email")} suggestion={emailFix} onUseSuggestion={setEmail}>
          {(id, d) => <TextInput id={id} aria-describedby={d} invalid={!!show("email")} type="email" autoComplete="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Field label="Password" error={show("password")}>
          {(id, d) => <PasswordInput id={id} aria-describedby={d} invalid={!!show("password")} autoComplete="new-password" placeholder="Create a strong password" value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        <PasswordChecklist password={password} />
        <Field label="Confirm password" error={show("confirm")}>
          {(id, d) => <PasswordInput id={id} aria-describedby={d} invalid={!!show("confirm")} autoComplete="new-password" placeholder="Type it again" value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
        </Field>
        <div className="flex flex-col gap-8 mt-2">
          <Checkbox checked={terms} onChange={setTerms} invalid={!!show("agree") && !terms}>
            I accept the{" "}
            <Link href="/terms" target="_blank" className="font-medium text-[var(--lm-ink)] underline underline-offset-2">
              Terms of Service
            </Link>
          </Checkbox>
          <Checkbox checked={privacy} onChange={setPrivacy} invalid={!!show("agree") && !privacy}>
            I have read and accept the{" "}
            <Link href="/privacy" target="_blank" className="font-medium text-[var(--lm-ink)] underline underline-offset-2">
              Privacy Policy
            </Link>
          </Checkbox>
          {show("agree") && <span className="text-[12px] text-[var(--lm-danger-ink)]">{show("agree")}</span>}
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
        <SubmitButton busy={busy}>Create account</SubmitButton>
      </form>

      <p className="mt-20 text-center text-[13px] text-[var(--lm-ink-2)]">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-[var(--lm-ink)] hover:underline underline-offset-2">
          Sign in
        </Link>
      </p>
    </AuthCard>
  );
}

export default function SignupPage() {
  return (
    <AuthShell>
      <Suspense fallback={<AuthCard><Loader2 className="w-20 h-20 animate-spin mx-auto" /></AuthCard>}>
        <SignupForm />
      </Suspense>
    </AuthShell>
  );
}
