"use client";

import LearnButton from '@/components/lovable/guide/LearnButton';
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CalendarClock, Check, Gift, History, Loader2, Minus, Plus, Search, Timer, X } from "lucide-react";
import { Dialog, ErrorNote } from "@/components/auth/AuthUI";
import { authClient } from "@/lib/auth/browser";
import {
  clockOffset,
  formatWhen,
  timeLeftText,
  trialAmountProblem,
  trialEndFrom,
  trialLength,
  trialTotalText,
  TRIAL_EVENT_LABEL,
  TRIAL_PRESETS,
  TRIAL_STATUS_LABEL,
  type Trial,
  type TrialEvent,
  type TrialStatus,
  type TrialUnit,
} from "@/lib/trials";

/**
 * Free trials in the admin panel (lib/trials.ts, supabase/migrations/20261218090000_free_trials.sql):
 * the time picker with its confirmation, the trials list, a person's trial in their account details,
 * and the trial history. The database checks every rule again; these screens only ask.
 */

export interface TrialPerson {
  id: string;
  email: string;
  full_name: string | null;
  role?: string;
  status?: string;
}

const rpcMessage = (e: { message?: string } | null | undefined) => e?.message || "Something went wrong. Try again.";

// ------------------------------------------------------------ the database's clock

/** Difference between this browser's clock and the database's, from the last reading */
let offsetMs = 0;
export function syncClock(serverNow: string | undefined, readAt = Date.now()) {
  if (serverNow) offsetMs = clockOffset(serverNow, readAt);
}
export const serverNow = () => Date.now() + offsetMs;

/** Re-renders every second while `on` */
export function useTick(on = true) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => set((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [on]);
}

const STATUS_STYLE: Record<TrialStatus, string> = {
  active: "bg-[var(--lm-ok-bg)] text-[var(--lm-ok-ink)]",
  expired: "bg-[var(--lm-warn-bg)] text-[var(--lm-warn-ink)]",
  revoked: "bg-[var(--lm-danger-bg)] text-[var(--lm-danger-ink)]",
  converted: "bg-[var(--lm-brand-ring)] text-[var(--lm-brand)]",
};

/** The status, worked out again from the database's clock so it turns Expired on time */
export const liveStatus = (t: Trial): TrialStatus => (t.status === "active" && new Date(t.expires_at).getTime() <= serverNow() ? "expired" : t.status);

export function TrialStatusPill({ trial }: { trial: Trial }) {
  const s = liveStatus(trial);
  return <span className={`inline-flex items-center h-22 px-8 rounded-full text-[12px] font-medium whitespace-nowrap ${STATUS_STYLE[s]}`}>{TRIAL_STATUS_LABEL[s]}</span>;
}

export function TrialCountdown({ trial }: { trial: Trial }) {
  const s = liveStatus(trial);
  useTick(s === "active");
  if (s !== "active") return <span className="text-[var(--lm-ink-3)]">—</span>;
  return <span className="tabular-nums font-medium">{timeLeftText(new Date(trial.expires_at).getTime() - serverNow())}</span>;
}

/** A small "Trial · 3d 04h left" chip for the users list */
export function TrialChip({ trial }: { trial: Trial }) {
  const s = liveStatus(trial);
  useTick(s === "active");
  if (s === "converted") return null;
  const text = s === "active" ? `Trial · ${timeLeftText(new Date(trial.expires_at).getTime() - serverNow())}` : `Trial ${TRIAL_STATUS_LABEL[s].toLowerCase()}`;
  return (
    <span className={`inline-flex items-center gap-4 h-20 px-6 rounded-full text-[11px] font-medium whitespace-nowrap tabular-nums ${STATUS_STYLE[s]}`} title={`Free trial: ${TRIAL_STATUS_LABEL[s]}, ends ${formatWhen(trial.expires_at)}`}>
      <Gift className="w-11 h-11" /> {text}
    </span>
  );
}

/** The newest trial of each of these people, for the users list */
export function useTrialsFor(ids: string[], version = 0) {
  const [byUser, setByUser] = useState<Record<string, Trial>>({});
  const key = ids.join(",");
  useEffect(() => {
    if (!key) return;
    const readAt = Date.now();
    authClient()!
      .rpc("admin_trials_for", { p_users: key.split(",") })
      .then(({ data, error }) => {
        if (error || !data) return;
        const map = data as Record<string, Trial>;
        const any = Object.values(map)[0];
        syncClock(any?.server_now, readAt);
        setByUser(map);
      });
  }, [key, version]);
  return byUser;
}

// ------------------------------------------------------------ choosing a length of time

type Mode = "grant" | "extend" | "reduce";
const UNITS: TrialUnit[] = ["hours", "days", "weeks", "months"];
const UNIT_TITLE: Record<TrialUnit, string> = { hours: "Hours", days: "Days", weeks: "Weeks", months: "Months" };

const QUESTION: Record<Mode, string> = {
  grant: "How much time do you want to give this user for free?",
  extend: "How many additional days or hours do you want to give this user?",
  reduce: "How much time do you want to take off this trial?",
};

/** Pick a length (a preset or any custom number), check the summary, then confirm */
export function TrialDurationDialog({
  open,
  mode,
  person,
  trial,
  onClose,
  onDone,
}: {
  open: boolean;
  mode: Mode;
  person: TrialPerson;
  trial?: Trial | null;
  onClose: () => void;
  onDone: (t: Trial) => void;
}) {
  const [choice, setChoice] = useState<{ amount: number; unit: TrialUnit } | null>(null);
  const [customUnit, setCustomUnit] = useState<TrialUnit | null>(null);
  const [customRaw, setCustomRaw] = useState("");
  const [step, setStep] = useState<"pick" | "confirm">("pick");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [startedAt, setStartedAt] = useState(0);

  useEffect(() => {
    if (!open) return;
    setChoice(null);
    setCustomUnit(null);
    setCustomRaw("");
    setStep("pick");
    setError("");
    setBusy(false);
  }, [open]);

  const customProblem = customUnit ? trialAmountProblem(customRaw, customUnit) : null;
  const picked = useMemo(
    () => (customUnit ? (customProblem ? null : { amount: Number(customRaw), unit: customUnit }) : choice),
    [customUnit, customProblem, customRaw, choice]
  );
  const isCustom = !!customUnit;

  // What the summary shows; the database works out the real times when it saves
  const preview = useMemo(() => {
    if (!picked) return null;
    const now = new Date(startedAt || serverNow());
    if (mode === "grant") return { start: now, end: trialEndFrom(now, picked.amount, picked.unit), oldEnd: null as Date | null };
    const oldEnd = new Date(trial!.expires_at);
    if (mode === "extend") return { start: new Date(trial!.starts_at), end: trialEndFrom(oldEnd.getTime() > now.getTime() ? oldEnd : now, picked.amount, picked.unit), oldEnd };
    return { start: new Date(trial!.starts_at), end: trialEndFrom(oldEnd, -picked.amount, picked.unit), oldEnd };
  }, [picked, mode, trial, startedAt]);

  const reducePast = mode === "reduce" && preview && preview.end.getTime() <= serverNow();

  const total = (a: Date, b: Date) => {
    const mins = Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000));
    const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
    return [d && `${d.toLocaleString()} ${d === 1 ? "day" : "days"}`, h && `${h} ${h === 1 ? "hour" : "hours"}`, !d && m && `${m} minutes`].filter(Boolean).join(", ") || "under a minute";
  };

  const submit = async () => {
    if (!picked) return;
    setBusy(true);
    setError("");
    const readAt = Date.now();
    const sb = authClient()!;
    const { data, error: e } =
      mode === "grant"
        ? await sb.rpc("admin_grant_trial", { p_user: person.id, p_amount: picked.amount, p_unit: picked.unit })
        : await sb.rpc("admin_change_trial", { p_trial: trial!.id, p_action: mode, p_amount: picked.amount, p_unit: picked.unit });
    setBusy(false);
    if (e) return setError(rpcMessage(e));
    const t = data as Trial;
    syncClock(t.server_now, readAt);
    toast.success(
      mode === "grant"
        ? `Free trial activated for ${person.email}: ${trialLength(picked.amount, picked.unit)}.`
        : mode === "extend"
          ? `Trial extended by ${trialLength(picked.amount, picked.unit)}. It now ends ${formatWhen(t.expires_at)}.`
          : `Trial shortened. It now ends ${formatWhen(t.expires_at)}.`
    );
    onDone(t);
  };

  const label = picked ? `${trialLength(picked.amount, picked.unit)}${isCustom ? " (custom)" : ""}` : "";
  const title = mode === "grant" ? "Give a free trial" : mode === "extend" ? "Extend free trial" : "Shorten free trial";

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} labelledBy="trial-dialog-title">
      <div className="flex items-start justify-between gap-12">
        <div>
          <h2 id="trial-dialog-title" className="text-[17px] font-semibold flex items-center gap-8">
            <Gift className="w-18 h-18 text-[var(--lm-brand)]" /> {title}
          </h2>
          <p className="mt-4 text-[13px] text-[var(--lm-ink-2)] truncate">{person.full_name ? `${person.full_name} · ${person.email}` : person.email}</p>
        </div>
        <button className="lm-btn lm-btn-ghost lm-icon-btn -mr-8 -mt-4" onClick={onClose} disabled={busy} aria-label="Close">
          <X className="w-16 h-16" />
        </button>
      </div>

      {step === "pick" ? (
        <>
          <p className="mt-16 text-[14px] font-medium">{QUESTION[mode]}</p>
          {mode !== "grant" && trial && (
            <p className="mt-4 text-[12px] text-[var(--lm-ink-3)]">
              Ends now: {formatWhen(trial.expires_at)}
              {liveStatus(trial) === "active" && <> · <TrialCountdown trial={trial} /> left</>}
            </p>
          )}
          <div className="mt-12 grid grid-cols-3 sm:grid-cols-4 gap-6" role="radiogroup" aria-label="Preset lengths">
            {TRIAL_PRESETS.map((p) => {
              const on = !isCustom && choice?.amount === p.amount && choice.unit === p.unit;
              return (
                <button
                  key={`${p.amount}${p.unit}`}
                  role="radio"
                  aria-checked={on}
                  onClick={() => {
                    setCustomUnit(null);
                    setChoice(p);
                  }}
                  className={`h-36 px-6 rounded-10 text-center cursor-pointer text-[13px] font-medium border-1 border-solid transition-colors ${
                    on ? "border-[var(--lm-brand)] bg-[var(--lm-brand-ring)] text-[var(--lm-ink)]" : "border-[var(--lm-line-2)] text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)] hover:text-[var(--lm-ink)]"
                  }`}
                >
                  {trialLength(p.amount, p.unit)}
                </button>
              );
            })}
          </div>

          <div className="mt-14 text-[12px] font-semibold text-[var(--lm-ink-3)] tracking-[0.04em]">CUSTOM</div>
          <div className="mt-6 grid grid-cols-2 sm:grid-cols-4 gap-6" role="radiogroup" aria-label="Custom length">
            {UNITS.map((u) => (
              <button
                key={u}
                role="radio"
                aria-checked={customUnit === u}
                onClick={() => {
                  setCustomUnit(u);
                  setChoice(null);
                }}
                className={`h-34 px-6 rounded-10 text-center cursor-pointer text-[12px] font-medium border-1 border-solid transition-colors ${
                  customUnit === u ? "border-[var(--lm-brand)] bg-[var(--lm-brand-ring)] text-[var(--lm-ink)]" : "border-[var(--lm-line-2)] text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)] hover:text-[var(--lm-ink)]"
                }`}
              >
                Custom {UNIT_TITLE[u]}
              </button>
            ))}
          </div>
          {customUnit && (
            <label className="mt-10 block text-[13px]">
              <span className="text-[var(--lm-ink-2)]">Enter Number of {UNIT_TITLE[customUnit]}</span>
              <input
                autoFocus
                inputMode="numeric"
                className="lm-input mt-6 w-full"
                placeholder={customUnit === "days" ? "For example 45" : "For example 10"}
                value={customRaw}
                onChange={(e) => setCustomRaw(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
                onKeyDown={(e) => e.key === "Enter" && picked && (setStartedAt(serverNow()), setStep("confirm"))}
                aria-invalid={!!customRaw && !!customProblem}
              />
              {customRaw && customProblem && <span className="mt-4 block text-[12px] text-[var(--lm-danger-ink)]">{customProblem}</span>}
            </label>
          )}

          <div className="mt-20 flex justify-end gap-8">
            <button className="lm-btn lm-btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button
              className="lm-btn lm-btn-accent"
              disabled={!picked}
              onClick={() => {
                setStartedAt(serverNow());
                setStep("confirm");
              }}
            >
              Continue
            </button>
          </div>
        </>
      ) : (
        preview && (
          <>
            <p className="mt-16 text-[14px] font-medium">Check the details</p>
            <dl className="mt-10 rounded-12 border-1 border-solid border-[var(--lm-line)] divide-y divide-[var(--lm-line)] text-[13px]">
              {[
                ["User", person.full_name || "—"],
                ["Email", person.email],
                [mode === "grant" ? "Trial duration" : mode === "extend" ? "Time added" : "Time taken off", label],
                ...(mode === "grant"
                  ? [["Total trial time", total(preview.start, preview.end)]]
                  : [["Time left after this", total(new Date(serverNow()), preview.end)], ["Ends now", formatWhen(preview.oldEnd)]]),
                ["Trial start", formatWhen(preview.start)],
                [mode === "grant" ? "Trial expiry" : "New expiry", formatWhen(preview.end)],
              ].map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-12 px-12 py-8">
                  <dt className="text-[var(--lm-ink-3)]">{k}</dt>
                  <dd className="font-medium text-right">{v}</dd>
                </div>
              ))}
            </dl>
            {mode === "grant" && person.status === "pending" && (
              <p className="mt-8 text-[12px] text-[var(--lm-ink-2)]">This also approves their account, so they can sign in.</p>
            )}
            {reducePast && <ErrorNote>That would end the trial in the past. Choose less time, or revoke the trial instead.</ErrorNote>}
            {error && <ErrorNote>{error}</ErrorNote>}
            <p className="mt-8 text-[11px] text-[var(--lm-ink-3)]">Times are worked out by the server when you confirm, so they can differ by a few seconds.</p>
            <div className="mt-16 flex justify-between gap-8">
              <button className="lm-btn lm-btn-ghost" onClick={() => setStep("pick")} disabled={busy}>
                Back
              </button>
              <button className="lm-btn lm-btn-accent" onClick={submit} disabled={busy || !!reducePast}>
                {busy ? <Loader2 className="w-14 h-14 animate-spin" /> : <Check className="w-14 h-14" />}
                {mode === "grant" ? "Activate Free Trial" : mode === "extend" ? "Extend trial" : "Shorten trial"}
              </button>
            </div>
          </>
        )
      )}
    </Dialog>
  );
}

// ------------------------------------------------------------ other changes

function toLocalInput(iso: string) {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function SetExpiryDialog({ open, trial, person, onClose, onDone }: { open: boolean; trial: Trial; person: TrialPerson; onClose: () => void; onDone: (t: Trial) => void }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (open) {
      setValue(toLocalInput(trial.expires_at));
      setError("");
    }
  }, [open, trial.expires_at]);
  const when = value ? new Date(value) : null;
  const problem = !when || isNaN(when.getTime()) ? "Choose a date and time." : when.getTime() <= serverNow() ? "Choose a time in the future." : null;
  const save = async () => {
    if (problem || !when) return;
    setBusy(true);
    const readAt = Date.now();
    const { data, error: e } = await authClient()!.rpc("admin_change_trial", { p_trial: trial.id, p_action: "set_expiry", p_expires_at: when.toISOString() });
    setBusy(false);
    if (e) return setError(rpcMessage(e));
    syncClock((data as Trial).server_now, readAt);
    toast.success(`Trial now ends ${formatWhen((data as Trial).expires_at)}.`);
    onDone(data as Trial);
  };
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} labelledBy="expiry-title">
      <h2 id="expiry-title" className="text-[17px] font-semibold flex items-center gap-8">
        <CalendarClock className="w-18 h-18 text-[var(--lm-brand)]" /> Change end date
      </h2>
      <p className="mt-4 text-[13px] text-[var(--lm-ink-2)]">{person.email} · ends now {formatWhen(trial.expires_at)}</p>
      <label className="mt-16 block text-[13px]">
        <span className="text-[var(--lm-ink-2)]">New end date and time (your time zone)</span>
        <input type="datetime-local" className="lm-input mt-6 w-full" value={value} onChange={(e) => setValue(e.target.value)} />
      </label>
      {value && problem && <p className="mt-4 text-[12px] text-[var(--lm-danger-ink)]">{problem}</p>}
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="mt-20 flex justify-end gap-8">
        <button className="lm-btn lm-btn-ghost" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button className="lm-btn lm-btn-accent" onClick={save} disabled={busy || !!problem}>
          {busy && <Loader2 className="w-14 h-14 animate-spin" />} Save end date
        </button>
      </div>
    </Dialog>
  );
}

export function EndTrialDialog({ open, action, trial, person, onClose, onDone }: { open: boolean; action: "revoke" | "convert"; trial: Trial; person: TrialPerson; onClose: () => void; onDone: (t: Trial) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (open) setError("");
  }, [open]);
  const go = async () => {
    setBusy(true);
    const { data, error: e } = await authClient()!.rpc("admin_change_trial", { p_trial: trial.id, p_action: action });
    setBusy(false);
    if (e) return setError(rpcMessage(e));
    toast.success(action === "revoke" ? `Free trial revoked for ${person.email}.` : `${person.email} is now marked as paid. Their access is no longer limited by the trial.`);
    onDone(data as Trial);
  };
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} labelledBy="end-trial-title">
      <h2 id="end-trial-title" className="text-[17px] font-semibold">
        {action === "revoke" ? `Revoke ${person.email}'s free trial?` : `Mark ${person.email} as paid?`}
      </h2>
      <p className="mt-8 text-[13px] text-[var(--lm-ink-2)]">
        {action === "revoke"
          ? "Their free access ends right now and they can no longer build with AI. You can give them a new trial later."
          : "The trial ends and their access is no longer limited by it. Use this once they have paid."}
      </p>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="mt-20 flex justify-end gap-8">
        <button className="lm-btn lm-btn-ghost" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button className={`lm-btn ${action === "revoke" ? "lm-btn-dark !bg-[var(--lm-danger-ink)]" : "lm-btn-accent"}`} onClick={go} disabled={busy}>
          {busy && <Loader2 className="w-14 h-14 animate-spin" />} {action === "revoke" ? "Revoke trial" : "Mark as paid"}
        </button>
      </div>
    </Dialog>
  );
}

export function TrialHistoryDialog({ open, person, onClose }: { open: boolean; person: TrialPerson; onClose: () => void }) {
  const [rows, setRows] = useState<(Trial & { events: TrialEvent[] })[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    setRows(null);
    const readAt = Date.now();
    authClient()!
      .rpc("admin_trial_history", { p_user: person.id })
      .then(({ data, error: e }) => {
        if (e) return setError(rpcMessage(e));
        const list = (data as (Trial & { events: TrialEvent[] })[]) || [];
        syncClock(list[0]?.server_now, readAt);
        setRows(list);
      });
  }, [open, person.id]);
  return (
    <Dialog open={open} onClose={onClose} labelledBy="trial-history-title">
      <div className="flex items-start justify-between gap-12">
        <div>
          <h2 id="trial-history-title" className="text-[17px] font-semibold flex items-center gap-8">
            <History className="w-18 h-18 text-[var(--lm-brand)]" /> Trial history
          </h2>
          <p className="mt-4 text-[13px] text-[var(--lm-ink-2)]">{person.email}</p>
        </div>
        <button className="lm-btn lm-btn-ghost lm-icon-btn -mr-8 -mt-4" onClick={onClose} aria-label="Close">
          <X className="w-16 h-16" />
        </button>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!rows && !error && <Loader2 className="mt-16 w-16 h-16 animate-spin text-[var(--lm-ink-3)]" />}
      {rows?.length === 0 && <p className="mt-16 text-[13px] text-[var(--lm-ink-3)]">No free trials yet.</p>}
      <div className="mt-14 flex flex-col gap-12">
        {rows?.map((t) => (
          <section key={t.id} className="rounded-12 border-1 border-solid border-[var(--lm-line)] p-12">
            <div className="flex items-center justify-between gap-8">
              <div className="text-[13px] font-semibold">{trialTotalText(t)}</div>
              <TrialStatusPill trial={t} />
            </div>
            <div className="mt-4 text-[12px] text-[var(--lm-ink-3)]">
              {formatWhen(t.starts_at)} → {formatWhen(t.expires_at)}
            </div>
            <ol className="mt-10 flex flex-col gap-6 border-l-1 border-solid border-[var(--lm-line-2)] pl-10">
              {t.events.map((e, i) => (
                <li key={i} className="text-[12px]">
                  <span className="font-medium">{TRIAL_EVENT_LABEL[e.event]}</span>
                  {e.amount && e.unit ? <> · {trialLength(e.amount, e.unit)}</> : null}
                  <span className="text-[var(--lm-ink-3)]"> · {e.by || "—"} · {formatWhen(e.at)}</span>
                  {e.old_expires_at && e.new_expires_at && e.old_expires_at !== e.new_expires_at && (
                    <div className="text-[var(--lm-ink-3)]">
                      End: {formatWhen(e.old_expires_at)} → {formatWhen(e.new_expires_at)}
                    </div>
                  )}
                  {e.event === "granted" && e.new_expires_at && <div className="text-[var(--lm-ink-3)]">Ends {formatWhen(e.new_expires_at)}</div>}
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------ the buttons

type Open = null | "grant" | "extend" | "reduce" | "expiry" | "revoke" | "convert" | "history";

/** Everything an admin can do with one person's trial, and the dialogs behind it */
export function TrialControls({
  person,
  trial,
  canManage,
  onChanged,
  compact = false,
}: {
  person: TrialPerson;
  trial: Trial | null;
  canManage: boolean;
  onChanged: (t: Trial | null) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState<Open>(null);
  const status = trial ? liveStatus(trial) : null;
  const canGive = canManage && (!person.role || person.role === "customer") && !["rejected", "suspended"].includes(person.status || "");
  const editable = trial && (status === "active" || status === "expired");
  const done = (t: Trial) => {
    setOpen(null);
    onChanged(t);
  };
  const btn = `lm-btn lm-btn-outline ${compact ? "!h-28 !px-8 !text-[12px]" : "!h-32"}`;
  return (
    <>
      <div className="flex flex-wrap gap-6">
        {canGive && (!trial || status === "revoked" || status === "converted" || (status === "expired" && !compact)) && (
          <button className={`${btn} !border-[var(--lm-brand)]`} onClick={() => setOpen("grant")}>
            <Gift className="w-13 h-13" /> {trial ? "Give new trial" : "Give free trial"}
          </button>
        )}
        {canManage && editable && (
          <>
            <button className={btn} onClick={() => setOpen("extend")}>
              <Plus className="w-13 h-13" /> Extend
            </button>
            {status === "active" && (
              <button className={btn} onClick={() => setOpen("reduce")}>
                <Minus className="w-13 h-13" /> Shorten
              </button>
            )}
            <button className={btn} onClick={() => setOpen("expiry")}>
              <CalendarClock className="w-13 h-13" /> End date
            </button>
            {status === "active" && (
              <button className={`${btn} !text-[var(--lm-danger-ink)]`} onClick={() => setOpen("revoke")}>
                <X className="w-13 h-13" /> Revoke
              </button>
            )}
            <button className={btn} onClick={() => setOpen("convert")}>
              <Check className="w-13 h-13" /> Mark paid
            </button>
          </>
        )}
        {trial && (
          <button className={btn} onClick={() => setOpen("history")}>
            <History className="w-13 h-13" /> {compact ? "History" : "Trial history"}
          </button>
        )}
      </div>
      <TrialDurationDialog open={open === "grant"} mode="grant" person={person} onClose={() => setOpen(null)} onDone={done} />
      {trial && (
        <>
          <TrialDurationDialog open={open === "extend"} mode="extend" person={person} trial={trial} onClose={() => setOpen(null)} onDone={done} />
          <TrialDurationDialog open={open === "reduce"} mode="reduce" person={person} trial={trial} onClose={() => setOpen(null)} onDone={done} />
          <SetExpiryDialog open={open === "expiry"} trial={trial} person={person} onClose={() => setOpen(null)} onDone={done} />
          <EndTrialDialog open={open === "revoke"} action="revoke" trial={trial} person={person} onClose={() => setOpen(null)} onDone={done} />
          <EndTrialDialog open={open === "convert"} action="convert" trial={trial} person={person} onClose={() => setOpen(null)} onDone={done} />
          <TrialHistoryDialog open={open === "history"} person={person} onClose={() => setOpen(null)} />
        </>
      )}
    </>
  );
}

/** The "Free trial" part of a person's account details */
export function UserTrialSection({ person, canManage, onChanged }: { person: TrialPerson; canManage: boolean; onChanged?: () => void }) {
  const [trial, setTrial] = useState<Trial | null | undefined>(undefined);
  const load = useCallback(() => {
    const readAt = Date.now();
    authClient()!
      .rpc("admin_trials_for", { p_users: [person.id] })
      .then(({ data, error }) => {
        if (error) return setTrial(null);
        const t = (data as Record<string, Trial>)?.[person.id] ?? null;
        syncClock(t?.server_now, readAt);
        setTrial(t);
      });
  }, [person.id]);
  useEffect(load, [load]);
  if (person.role && person.role !== "customer" && !trial) return null;
  return (
    <section className="mt-20 rounded-12 border-1 border-solid border-[var(--lm-line)] p-14" aria-label="Free trial">
      <div className="flex items-center justify-between gap-8">
        <h3 className="text-[13px] font-semibold flex items-center gap-6">
          <Gift className="w-14 h-14 text-[var(--lm-brand)]" /> Free trial
        </h3>
        {trial && <TrialStatusPill trial={trial} />}
      </div>
      {trial === undefined ? (
        <Loader2 className="mt-10 w-14 h-14 animate-spin text-[var(--lm-ink-3)]" />
      ) : trial ? (
        <dl className="mt-10 grid grid-cols-2 gap-x-12 gap-y-8 text-[13px]">
          <div>
            <dt className="text-[12px] text-[var(--lm-ink-3)]">Trial given</dt>
            <dd className="mt-2">{trialTotalText(trial)}</dd>
          </div>
          <div>
            <dt className="text-[12px] text-[var(--lm-ink-3)]">Time remaining</dt>
            <dd className="mt-2">
              <TrialCountdown trial={trial} />
            </dd>
          </div>
          <div>
            <dt className="text-[12px] text-[var(--lm-ink-3)]">Trial start</dt>
            <dd className="mt-2">{formatWhen(trial.starts_at)}</dd>
          </div>
          <div>
            <dt className="text-[12px] text-[var(--lm-ink-3)]">Trial expiry</dt>
            <dd className="mt-2">{formatWhen(trial.expires_at)}</dd>
          </div>
          {trial.granted_by && (
            <div className="col-span-2">
              <dt className="text-[12px] text-[var(--lm-ink-3)]">Given by</dt>
              <dd className="mt-2">{trial.granted_by}</dd>
            </div>
          )}
        </dl>
      ) : (
        <p className="mt-8 text-[12px] text-[var(--lm-ink-3)]">No free trial. This person has full access.</p>
      )}
      <div className="mt-12">
        <TrialControls
          person={person}
          trial={trial ?? null}
          canManage={canManage}
          onChanged={(t) => {
            setTrial(t);
            onChanged?.();
          }}
        />
      </div>
    </section>
  );
}

// ------------------------------------------------------------ the Free trials section

const FILTERS: { id: "" | TrialStatus; label: string }[] = [
  { id: "", label: "All" },
  { id: "active", label: "Active" },
  { id: "expired", label: "Expired" },
  { id: "revoked", label: "Revoked" },
  { id: "converted", label: "Converted to paid" },
];

export function TrialsTab({ canManage }: { canManage: boolean }) {
  const [status, setStatus] = useState<"" | TrialStatus>("");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Trial[] | null>(null);
  const [error, setError] = useState("");
  const [picking, setPicking] = useState(false);
  const [giveTo, setGiveTo] = useState<TrialPerson | null>(null);
  const [key, setKey] = useState(0);
  useTick(true);

  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setRows(null);
    setError("");
    const readAt = Date.now();
    authClient()!
      .rpc("admin_list_trials", { p_status: status || null, p_search: q || null, p_limit: 200, p_offset: 0 })
      .then(({ data, error: e }) => {
        if (e) return setError(rpcMessage(e));
        const list = (data as Trial[]) || [];
        syncClock(list[0]?.server_now, readAt);
        setRows(list);
      });
  }, [status, q, key]);

  // Refresh once a minute so trials the server ended show as Expired
  useEffect(() => {
    const t = setInterval(() => setKey((k) => k + 1), 60_000);
    return () => clearInterval(t);
  }, []);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of rows || []) c[liveStatus(r)] = (c[liveStatus(r)] || 0) + 1;
    return c;
  }, [rows]);

  return (
    <div>
      <div className="mb-18 flex flex-wrap items-end justify-between gap-12">
        <div className="min-w-0">
          <h1 className="text-[22px] leading-[28px] font-semibold tracking-[-0.02em]">Free trials</h1>
          <p className="mt-4 max-w-[640px] text-[13px] leading-[19px] text-[var(--lm-ink-2)]">Let someone try everything for a set time before they pay. See who has free access and how much time is left, and make it longer or shorter whenever you like.</p>
          <LearnButton guide="admin-trials" className="mt-10" />
        </div>
        {canManage && (
          <button className="lm-btn lm-btn-accent" onClick={() => setPicking(true)}>
            <Gift className="w-14 h-14" /> Give a free trial
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-8 mb-12">
        <div className="flex flex-wrap gap-4" role="tablist" aria-label="Trial status">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              role="tab"
              aria-selected={status === f.id}
              onClick={() => setStatus(f.id)}
              className={`h-30 px-10 rounded-8 text-[12px] font-medium ${status === f.id ? "bg-[var(--lm-tab-on)] text-[var(--lm-ink)] shadow-[inset_0_0_0_1px_var(--lm-line-2)]" : "text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)]"}`}
            >
              {f.label}
              {status === "" && f.id && counts[f.id] ? <span className="ml-4 text-[var(--lm-ink-3)]">{counts[f.id]}</span> : null}
            </button>
          ))}
        </div>
        <div className="relative ml-auto w-full sm:w-[240px]">
          <Search className="w-14 h-14 absolute left-10 top-1/2 -translate-y-1/2 text-[var(--lm-ink-3)]" />
          <input className="lm-input w-full !pl-30" placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search trials" />
        </div>
      </div>

      <div className="lm-card overflow-x-auto">
        {error && <div className="p-16"><ErrorNote>{error}</ErrorNote></div>}
        {!rows && !error && (
          <div className="p-16 flex flex-col gap-10">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-18 rounded-6 bg-[var(--lm-chip)] animate-pulse" />
            ))}
          </div>
        )}
        {rows?.length === 0 && (
          <div className="py-48 px-20 flex flex-col items-center text-center">
            <div className="w-40 h-40 rounded-full bg-[var(--lm-chip)] flex items-center justify-center text-[var(--lm-ink-2)]">
              <Timer className="w-20 h-20" />
            </div>
            <div className="mt-10 text-[14px] font-semibold">{status || q ? "No trials match" : "No free trials yet"}</div>
            <div className="mt-2 text-[13px] text-[var(--lm-ink-3)]">{status || q ? "Try another search, or choose another status above." : "People with free access show here. Give someone a free trial with the button above, or from their account in User management."}</div>
          </div>
        )}
        {!!rows?.length && (
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-left text-[12px] text-[var(--lm-ink-3)] border-b-1 border-solid border-[var(--lm-line)]">
                <th className="font-medium px-16 h-40">User</th>
                <th className="font-medium px-12 whitespace-nowrap">Trial given</th>
                <th className="font-medium px-12 whitespace-nowrap">Trial start</th>
                <th className="font-medium px-12 whitespace-nowrap">Trial expiry</th>
                <th className="font-medium px-12 whitespace-nowrap">Time remaining</th>
                <th className="font-medium px-12">Status</th>
                <th className="font-medium px-12">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => {
                const person: TrialPerson = { id: t.user_id, email: t.email || "", full_name: t.full_name ?? null, role: "customer" };
                return (
                  <tr key={t.id} className="border-b-1 border-solid last:border-b-0 border-[var(--lm-line)] align-middle">
                    <td className="px-16 py-10">
                      <div className="font-medium truncate max-w-[200px]">{t.full_name || "—"}</div>
                      <div className="text-[12px] text-[var(--lm-ink-3)] truncate max-w-[220px]">{t.email}</div>
                    </td>
                    <td className="px-12 whitespace-nowrap">{trialTotalText(t)}</td>
                    <td className="px-12 whitespace-nowrap">{formatWhen(t.starts_at)}</td>
                    <td className="px-12 whitespace-nowrap">{formatWhen(t.expires_at)}</td>
                    <td className="px-12 whitespace-nowrap">
                      <TrialCountdown trial={t} />
                    </td>
                    <td className="px-12">
                      <TrialStatusPill trial={t} />
                    </td>
                    <td className="px-12 py-8 min-w-[260px]">
                      <TrialControls compact person={person} trial={t} canManage={canManage} onChanged={() => setKey((k) => k + 1)} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <PickPersonDialog
        open={picking}
        onClose={() => setPicking(false)}
        onPick={(p) => {
          setPicking(false);
          setGiveTo(p);
        }}
      />
      {giveTo && (
        <TrialDurationDialog
          open
          mode="grant"
          person={giveTo}
          onClose={() => setGiveTo(null)}
          onDone={() => {
            setGiveTo(null);
            setKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
}

/** Find a customer to give a trial to */
function PickPersonDialog({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (p: TrialPerson) => void }) {
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<TrialPerson[] | null>(null);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      authClient()!
        .rpc("admin_list_users", { p_search: search.trim() || null, p_status: null, p_role: "customer", p_limit: 8, p_offset: 0, p_claude: null })
        .then(({ data }) => setRows(((data as TrialPerson[]) || []).filter((p) => !["rejected", "suspended"].includes(p.status || ""))));
    }, 250);
    return () => clearTimeout(t);
  }, [open, search]);
  return (
    <Dialog open={open} onClose={onClose} labelledBy="pick-person-title">
      <h2 id="pick-person-title" className="text-[17px] font-semibold">
        Who gets the free trial?
      </h2>
      <div className="relative mt-12">
        <Search className="w-14 h-14 absolute left-10 top-1/2 -translate-y-1/2 text-[var(--lm-ink-3)]" />
        <input autoFocus className="lm-input w-full !pl-30" placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <ul className="mt-10 flex flex-col max-h-[300px] overflow-y-auto">
        {rows === null && <Loader2 className="m-12 w-14 h-14 animate-spin text-[var(--lm-ink-3)]" />}
        {rows?.length === 0 && <li className="p-10 text-[13px] text-[var(--lm-ink-3)]">No customers found.</li>}
        {rows?.map((p) => (
          <li key={p.id}>
            <button className="w-full text-left px-10 py-8 rounded-8 hover:bg-[var(--lm-chip)]" onClick={() => onPick(p)}>
              <div className="text-[13px] font-medium truncate">{p.full_name || p.email}</div>
              <div className="text-[12px] text-[var(--lm-ink-3)] truncate">
                {p.email}
                {p.status === "pending" && " · waiting for approval"}
              </div>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-14 flex justify-end">
        <button className="lm-btn lm-btn-ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}

