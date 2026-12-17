/**
 * Free trials (supabase/migrations/20261218090000_free_trials.sql): an admin gives a customer free access
 * for a set time. The database decides whether a trial is running; these helpers only show it.
 */

export type TrialUnit = 'hours' | 'days' | 'weeks' | 'months';
export type TrialStatus = 'active' | 'expired' | 'revoked' | 'converted';

export interface Trial {
  id: string;
  user_id: string;
  status: TrialStatus;
  amount: number;
  unit: TrialUnit;
  starts_at: string;
  expires_at: string;
  ended_at: string | null;
  granted_by: string | null;
  ended_by: string | null;
  created_at: string;
  updated_at: string;
  /** The database's clock when this was read, to count down in step with it */
  server_now: string;
  /** From my_ai_access: this trial keeps the person from running AI now */
  blocked?: boolean;
  email?: string;
  full_name?: string | null;
}

export interface TrialEvent {
  event: 'granted' | 'extended' | 'shortened' | 'expiry_changed' | 'expired' | 'revoked' | 'converted';
  by: string | null;
  amount: number | null;
  unit: TrialUnit | null;
  old_expires_at: string | null;
  new_expires_at: string | null;
  at: string;
}

/** The same limits the database checks */
export const TRIAL_MAX: Record<TrialUnit, number> = { hours: 8760, days: 3650, weeks: 520, months: 120 };

export const TRIAL_PRESETS: { amount: number; unit: TrialUnit }[] = [
  { amount: 1, unit: 'hours' },
  { amount: 2, unit: 'hours' },
  { amount: 6, unit: 'hours' },
  { amount: 12, unit: 'hours' },
  { amount: 1, unit: 'days' },
  { amount: 3, unit: 'days' },
  { amount: 7, unit: 'days' },
  { amount: 15, unit: 'days' },
  { amount: 30, unit: 'days' },
  { amount: 60, unit: 'days' },
  { amount: 90, unit: 'days' },
];

export const TRIAL_STATUS_LABEL: Record<TrialStatus, string> = {
  active: 'Active',
  expired: 'Expired',
  revoked: 'Revoked',
  converted: 'Converted to paid',
};

export const TRIAL_EVENT_LABEL: Record<TrialEvent['event'], string> = {
  granted: 'Trial given',
  extended: 'Extended',
  shortened: 'Shortened',
  expiry_changed: 'End date changed',
  expired: 'Expired',
  revoked: 'Revoked',
  converted: 'Converted to paid',
};

/** "45 days", "1 hour" */
export function trialLength(amount: number, unit: TrialUnit): string {
  const one = unit.slice(0, -1);
  return `${amount.toLocaleString()} ${amount === 1 ? one : unit}`;
}

/** Checks a typed number the way the database will; null when it's fine */
export function trialAmountProblem(raw: string, unit: TrialUnit): string | null {
  if (!raw.trim()) return 'Enter a number.';
  if (!/^\d+$/.test(raw.trim())) return 'Enter a whole number, like 45.';
  const n = Number(raw);
  if (n < 1) return 'Enter 1 or more.';
  if (n > TRIAL_MAX[unit]) return `Up to ${TRIAL_MAX[unit].toLocaleString()} ${unit}.`;
  return null;
}

/** When a trial of this length, starting at `from`, ends (matches the database's calendar months) */
export function trialEndFrom(from: Date, amount: number, unit: TrialUnit): Date {
  const d = new Date(from);
  if (unit === 'hours') d.setTime(d.getTime() + amount * 3_600_000);
  else if (unit === 'days') d.setDate(d.getDate() + amount);
  else if (unit === 'weeks') d.setDate(d.getDate() + amount * 7);
  else d.setMonth(d.getMonth() + amount);
  return d;
}

/** Milliseconds between this browser's clock and the database's, from a reading of `server_now` */
export function clockOffset(serverNow: string, readAt: number): number {
  return new Date(serverNow).getTime() - readAt;
}

/** Days, hours, minutes and seconds left */
export function timeLeft(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return { days: Math.floor(s / 86400), hours: Math.floor((s % 86400) / 3600), minutes: Math.floor((s % 3600) / 60), seconds: s % 60, done: s === 0 };
}

/** "44d 23h 59m 59s", or "3h 05m 09s" when under a day */
export function timeLeftText(ms: number): string {
  const t = timeLeft(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  if (t.done) return 'Ended';
  if (t.days) return `${t.days}d ${two(t.hours)}h ${two(t.minutes)}m ${two(t.seconds)}s`;
  if (t.hours) return `${t.hours}h ${two(t.minutes)}m ${two(t.seconds)}s`;
  return `${t.minutes}m ${two(t.seconds)}s`;
}

/** How long a trial gives in all: what the admin picked, or the real length once it was extended or changed */
export function trialTotalText(t: Pick<Trial, 'amount' | 'unit' | 'starts_at' | 'expires_at'>): string {
  const start = new Date(t.starts_at);
  const end = new Date(t.expires_at).getTime();
  if (Math.abs(trialEndFrom(start, t.amount, t.unit).getTime() - end) < 60_000) return trialLength(t.amount, t.unit);
  const mins = Math.max(0, Math.round((end - start.getTime()) / 60_000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;
  if (d) return h ? `${plural(d, 'day')}, ${plural(h, 'hour')}` : plural(d, 'day');
  if (h) return m ? `${plural(h, 'hour')}, ${plural(m, 'minute')}` : plural(h, 'hour');
  return plural(m, 'minute');
}

export function formatWhen(iso: string | Date | null | undefined, withTime = true, short = false): string {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  const month = short ? 'short' : 'long';
  return d.toLocaleString(undefined, withTime
    ? { day: 'numeric', month, year: 'numeric', hour: 'numeric', minute: '2-digit' }
    : { day: 'numeric', month, year: 'numeric' });
}

export const TRIAL_ENDED_MESSAGE =
  'Your Free Trial Has Expired. Your free access period has ended. Please upgrade your account or contact our team to continue using premium features.';
