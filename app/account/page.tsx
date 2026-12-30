"use client";

import LearnButton from '@/components/lovable/guide/LearnButton';
import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, Loader2, LogOut, Monitor } from "lucide-react";
import Logo from "@/components/lovable/Logo";
import AccountMenu from "@/components/lovable/AccountMenu";
import { Dialog, ErrorNote, Field, PasswordChecklist, PasswordInput, TextInput } from "@/components/auth/AuthUI";
import { authClient, describeDevice, friendlyAuthError, passwordIsStrong, signOut, timeAgo, useLumenProfile } from "@/lib/auth/browser";
import { ROLE_LABEL } from "@/lib/auth/config";
import { currentVisit } from "@/lib/auth/visit";

type SessionRow = { id: string; user_agent: string | null; ip: string | null; signed_in_at: string; last_active: string; is_current: boolean };
type LoginRow = { event: string; ip: string | null; user_agent: string | null; created_at: string };

const EVENT_LABEL: Record<string, string> = {
  login: "Signed in",
  logout: "Signed out",
  replaced_other_device: "Signed in, earlier sign-in logged out",
  signed_out_by_other_device: "Logged out by a newer sign-in",
  blocked_pending: "Sign-in blocked: waiting for approval",
  blocked_rejected: "Sign-in blocked: not approved",
  blocked_suspended: "Sign-in blocked: suspended",
  signed_out_by_admin: "Signed out by an admin",
};

export default function AccountPage() {
  const { profile, reload } = useLumenProfile();
  // An admin inside this account: the password and signing out everywhere stay the customer's own
  const [visiting, setVisiting] = useState(false);
  useEffect(() => setVisiting(!!currentVisit()), []);
  const [name, setName] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [history, setHistory] = useState<LoginRow[] | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pwTouched, setPwTouched] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState("");
  const [everywhereOpen, setEverywhereOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (profile) setName(profile.full_name || "");
  }, [profile]);

  useEffect(() => {
    if (!profile) return;
    const sb = authClient()!;
    sb.rpc("my_sessions").then(({ data }) => setSessions((data as SessionRow[]) || []));
    sb.from("login_events")
      .select("event, ip, user_agent, created_at")
      .eq("user_id", profile.id)
      .order("created_at", { ascending: false })
      .limit(15)
      .then(({ data }) => setHistory((data as LoginRow[]) || []));
  }, [profile]);

  const saveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSavingName(true);
    const { error } = await authClient()!.rpc("update_my_profile", { p_full_name: name.trim() });
    setSavingName(false);
    if (error) toast.error(error.message);
    else {
      toast.success("Name updated.");
      reload();
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwTouched(true);
    setPwError("");
    if (!passwordIsStrong(password) || password !== confirm) return;
    setPwBusy(true);
    const { error } = await authClient()!.auth.updateUser({ password });
    setPwBusy(false);
    if (error) {
      setPwError(friendlyAuthError(error.message));
      return;
    }
    setPassword("");
    setConfirm("");
    setPwTouched(false);
    toast.success("Password changed.");
  };

  const weak = pwTouched && !passwordIsStrong(password) ? "Your password doesn't meet all the requirements yet." : undefined;
  const mismatch = pwTouched && confirm !== password ? "The passwords don't match." : undefined;

  return (
    <div className="lm-app min-h-screen relative overflow-x-clip">
      <div className="lm-sky lm-sky-soft" aria-hidden />
      <header className="h-60 border-b border-[var(--lm-line)] bg-[var(--lm-glass)] backdrop-blur sticky top-0 z-30">
        <div className="max-w-[1200px] mx-auto h-full px-16 sm:px-20 flex items-center justify-between">
          <Logo />
          <div className="flex items-center gap-6">
            <Link href="/" className="lm-btn lm-btn-ghost">
              <ArrowLeft className="w-14 h-14" />
              <span className="hidden sm:inline">Back to workspace</span>
            </Link>
            <AccountMenu />
          </div>
        </div>
      </header>

      <main className="relative z-10 max-w-[760px] mx-auto px-16 sm:px-20 py-32">
        <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.02em]">Account & security</h1>
        <p className="mt-4 text-[13px] text-[var(--lm-ink-2)]">Your profile, your password and where you are signed in. Look here now and then, to be sure that nobody else uses your account.</p>
        <LearnButton guide="account" className="mt-12" />

        {/* Profile */}
        <section className="lm-card p-20 mt-20">
          <h2 className="text-[15px] font-semibold">Profile</h2>
          {!profile ? (
            <div className="mt-12 h-80 rounded-10 bg-[var(--lm-chip)] animate-pulse" />
          ) : (
            <form onSubmit={saveName} className="mt-14 grid grid-cols-1 sm:grid-cols-2 gap-14">
              <Field label="Full name">{(id) => <TextInput id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="name" />}</Field>
              <Field label="Email address" tip="You sign in with this address, so it can’t be changed here. Ask our team if you need another one.">{(id) => <TextInput id={id} value={profile.email} disabled className="!bg-[var(--lm-bg)] !text-[var(--lm-ink-2)]" />}</Field>
              <div className="text-[13px]">
                <div className="text-[12px] text-[var(--lm-ink-3)]">Role</div>
                <div className="mt-2">{ROLE_LABEL[profile.role]}</div>
              </div>
              <div className="text-[13px]">
                <div className="text-[12px] text-[var(--lm-ink-3)]">Member since</div>
                <div className="mt-2">{new Date(profile.created_at).toLocaleDateString()}</div>
              </div>
              <div className="sm:col-span-2 flex justify-end">
                <button type="submit" className="lm-btn lm-btn-dark" disabled={savingName || !name.trim() || name.trim() === (profile.full_name || "")}>
                  {savingName && <Loader2 className="w-14 h-14 animate-spin" />} Save changes
                </button>
              </div>
            </form>
          )}
        </section>

        {/* Device */}
        <section className="lm-card p-20 mt-14">
          <div className="flex items-start justify-between gap-12">
            <div>
              <h2 className="text-[15px] font-semibold">Signed-in device</h2>
              <p className="mt-2 text-[13px] text-[var(--lm-ink-2)]">Your account works on one device at a time. Signing in somewhere else signs this device out.</p>
            </div>
          </div>
          {sessions === null ? (
            <div className="mt-12 h-56 rounded-10 bg-[var(--lm-chip)] animate-pulse" />
          ) : (
            <ul className="mt-14 flex flex-col gap-8">
              {sessions.map((s) => (
                <li key={s.id} className="flex items-center gap-12 rounded-12 border border-[var(--lm-line)] px-14 py-12">
                  <span className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">
                    <Monitor className="w-16 h-16" />
                  </span>
                  <div className="flex-1 min-w-0 text-[13px]">
                    <div className="font-medium">
                      {describeDevice(s.user_agent)} {s.is_current && <span className="ml-6 text-[11px] font-medium text-[var(--lm-ok)]">This device</span>}
                    </div>
                    <div className="text-[12px] text-[var(--lm-ink-3)]">
                      Signed in {timeAgo(s.signed_in_at)} · active {timeAgo(s.last_active)}
                      {s.ip ? ` · IP ${s.ip}` : ""}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {!visiting && <div className="mt-14 flex flex-wrap gap-8 justify-end">
            <button className="lm-btn lm-btn-outline" onClick={() => setEverywhereOpen(true)}>
              Sign out of all devices
            </button>
            <button
              className="lm-btn lm-btn-dark"
              disabled={leaving}
              onClick={async () => {
                setLeaving(true);
                await signOut();
              }}
            >
              {leaving ? <Loader2 className="w-14 h-14 animate-spin" /> : <LogOut className="w-14 h-14" />} Sign out
            </button>
          </div>}
        </section>

        {/* Password */}
        {!visiting && <section className="lm-card p-20 mt-14">
          <h2 className="text-[15px] font-semibold">Change password</h2>
          <p className="mt-2 text-[13px] leading-[19px] text-[var(--lm-ink-2)]">Choose one you use nowhere else. A few unrelated words are easy to remember and hard to guess.</p>
          <form onSubmit={changePassword} className="mt-14 flex flex-col gap-14" noValidate>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-14">
              <Field label="New password" error={weak}>
                {(id, d) => <PasswordInput id={id} aria-describedby={d} invalid={!!weak} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
              </Field>
              <Field label="Confirm new password" error={mismatch}>
                {(id, d) => <PasswordInput id={id} aria-describedby={d} invalid={!!mismatch} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
              </Field>
            </div>
            <PasswordChecklist password={password} />
            {pwError && <ErrorNote>{pwError}</ErrorNote>}
            <div className="flex justify-end">
              <button type="submit" className="lm-btn lm-btn-dark" disabled={pwBusy || !password}>
                {pwBusy && <Loader2 className="w-14 h-14 animate-spin" />} Update password
              </button>
            </div>
          </form>
        </section>}

        {/* History */}
        <section className="lm-card p-20 mt-14">
          <h2 className="text-[15px] font-semibold">Sign-in history</h2>
          <p className="mt-2 text-[13px] leading-[19px] text-[var(--lm-ink-2)]">When and where your account was used. If you see something you don&apos;t recognise, change your password and sign out of all devices.</p>
          {history === null ? (
            <div className="mt-12 h-80 rounded-10 bg-[var(--lm-chip)] animate-pulse" />
          ) : history.length === 0 ? (
            <p className="mt-8 text-[13px] text-[var(--lm-ink-3)]">Nothing here yet. Each time you sign in, it is added to this list.</p>
          ) : (
            <ul className="mt-12 divide-y divide-[var(--lm-line)] border border-[var(--lm-line)] rounded-12">
              {history.map((h, i) => (
                <li key={i} className="px-14 py-10 text-[13px]">
                  <div className="font-medium">{EVENT_LABEL[h.event] || h.event}</div>
                  <div className="text-[12px] text-[var(--lm-ink-3)]">
                    {new Date(h.created_at).toLocaleString()} · {describeDevice(h.user_agent)}
                    {h.ip ? ` · ${h.ip}` : ""}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      <Dialog open={everywhereOpen} onClose={() => setEverywhereOpen(false)} labelledBy="everywhere-title">
        <h2 id="everywhere-title" className="text-[18px] font-semibold">
          Sign out of all devices?
        </h2>
        <p className="mt-6 text-[14px] leading-[21px] text-[var(--lm-ink-2)]">This ends every session of your account, including this one. You&apos;ll need your password to sign in again.</p>
        <div className="mt-18 flex justify-end gap-8">
          <button className="lm-btn lm-btn-ghost" onClick={() => setEverywhereOpen(false)}>
            Cancel
          </button>
          <button
            className="lm-btn lm-btn-dark"
            disabled={leaving}
            onClick={async () => {
              setLeaving(true);
              await signOut({ everywhere: true });
            }}
          >
            {leaving && <Loader2 className="w-14 h-14 animate-spin" />} Sign out everywhere
          </button>
        </div>
      </Dialog>
    </div>
  );
}
