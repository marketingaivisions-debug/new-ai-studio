"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarCheck, CalendarClock, Gift, Hourglass, Lock } from "lucide-react";
import { authClient } from "@/lib/auth/browser";
import { authEnabled } from "@/lib/auth/config";
import { useMyPlan } from "@/lib/billing-client";
import { clockOffset, formatWhen, timeLeft, trialTotalText, type Trial } from "@/lib/trials";

/**
 * The signed-in person's free trial on the home page (lib/trials.ts). The end time comes from the server
 * (my_trial), and the countdown runs on the server's clock, so refreshing, signing out and in, or opening it
 * on another device shows the same time left. It reads the trial again every minute and whenever the tab
 * comes back, so a change an admin makes shows up in every open tab.
 */
export default function TrialCard({ className = "" }: { className?: string }) {
  const [trial, setTrial] = useState<Trial | null>(null);
  const plans = !!useMyPlan().mine?.plan;
  const offset = useRef(0);
  const [, tick] = useState(0);

  const load = useCallback(() => {
    if (!authEnabled) return;
    const readAt = Date.now();
    authClient()
      ?.rpc("my_trial")
      .then(({ data, error }) => {
        if (error || !data) return;
        const t = data as Trial | { status: "none"; server_now: string };
        offset.current = clockOffset(t.server_now, readAt);
        setTrial(t.status === "none" ? null : (t as Trial));
      });
  }, []);

  useEffect(() => {
    load();
    const every = setInterval(load, 60_000);
    const back = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      clearInterval(every);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
    };
  }, [load]);

  const running = trial?.status === "active";
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [running]);

  const leftMs = trial ? new Date(trial.expires_at).getTime() - (Date.now() + offset.current) : 0;
  const ended = !!trial && (trial.status !== "active" || leftMs <= 0);
  // Reached the end while open: show it ended at once, and ask the server to confirm
  const ranOut = !!trial && trial.status === "active" && leftMs <= 0;
  useEffect(() => {
    if (!ranOut) return;
    const t = setTimeout(load, 1500);
    return () => clearTimeout(t);
  }, [ranOut, load]);

  if (!trial || trial.status === "converted") return null;
  const given = trialTotalText(trial);

  if (ended) {
    return (
      <section role="status" aria-live="polite" className={`lm-trial lm-trial-ended ${className}`}>
        <div className="flex items-start gap-12">
          <span className="lm-trial-icon !bg-[var(--lm-warn-bg)] !text-[var(--lm-warn-ink)]">
            <Lock className="w-18 h-18" />
          </span>
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold">{trial.status === "revoked" ? "Your Free Trial Has Ended" : "Your Free Trial Has Expired"}</h2>
            <p className="mt-4 text-[13px] text-[var(--lm-ink-2)]">
              {trial.status === "revoked" ? "An administrator ended your free access." : "Your free access period has ended."} Please upgrade your account or contact our team to
              continue using premium features.
            </p>
            {plans && (
              <a href="/billing" className="lm-btn lm-btn-dark mt-10">
                Choose a plan
              </a>
            )}
            <p className="mt-8 text-[12px] text-[var(--lm-ink-3)]">
              {given} trial · started {formatWhen(trial.starts_at)} · ended {formatWhen(trial.ended_at || trial.expires_at)}
            </p>
          </div>
        </div>
      </section>
    );
  }

  const t = timeLeft(leftMs);
  const two = (n: number) => String(n).padStart(2, "0");
  const parts = [
    { v: String(t.days), l: t.days === 1 ? "Day" : "Days" },
    { v: two(t.hours), l: "Hours" },
    { v: two(t.minutes), l: "Minutes" },
    { v: two(t.seconds), l: "Seconds" },
  ];
  const total = new Date(trial.expires_at).getTime() - new Date(trial.starts_at).getTime();
  const used = Math.min(100, Math.max(0, ((total - leftMs) / total) * 100));
  const soon = leftMs < 24 * 3600 * 1000;

  return (
    <section aria-label="Your free trial" className={`lm-trial ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-12">
        <div className="flex items-start gap-12 min-w-0">
          <span className="lm-trial-icon">
            <Gift className="w-18 h-18" />
          </span>
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold">Your Free Trial is Active!</h2>
            <p className="mt-2 text-[13px] text-[var(--lm-ink-2)]">You have received {given} of free access.</p>
          </div>
        </div>
        {soon && <span className="lm-trial-soon">Ends soon</span>}
      </div>

      <div className="mt-14 grid grid-cols-4 gap-6 sm:gap-8" role="timer" aria-label={`Time remaining: ${t.days} days, ${t.hours} hours, ${t.minutes} minutes`}>
        {parts.map((p) => (
          <div key={p.l} className="lm-trial-cell">
            <div className="text-[22px] sm:text-[26px] font-semibold tabular-nums leading-none">{p.v}</div>
            <div className="mt-6 text-[11px] text-[var(--lm-ink-3)]">{p.l}</div>
          </div>
        ))}
      </div>
      <div className="mt-12 h-6 rounded-full bg-[var(--lm-chip)] overflow-hidden" aria-hidden>
        <div className="h-full rounded-full bg-[var(--lm-brand)] transition-[width] duration-1000" style={{ width: `${used}%` }} />
      </div>

      <dl className="mt-12 grid grid-cols-1 sm:grid-cols-3 gap-8 text-[12px]">
        <div className="flex items-center gap-6">
          <Hourglass className="w-13 h-13 text-[var(--lm-ink-3)]" />
          <dt className="text-[var(--lm-ink-3)]">Total trial given</dt>
          <dd className="font-medium">{given}</dd>
        </div>
        <div className="flex items-center gap-6">
          <CalendarCheck className="w-13 h-13 text-[var(--lm-ink-3)]" />
          <dt className="text-[var(--lm-ink-3)]">Started</dt>
          <dd className="font-medium">{formatWhen(trial.starts_at, true, true)}</dd>
        </div>
        <div className="flex items-center gap-6">
          <CalendarClock className="w-13 h-13 text-[var(--lm-ink-3)]" />
          <dt className="text-[var(--lm-ink-3)]">Expires</dt>
          <dd className="font-medium">{formatWhen(trial.expires_at, true, true)}</dd>
        </div>
      </dl>
    </section>
  );
}
