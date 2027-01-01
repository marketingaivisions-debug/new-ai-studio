import { formatTokens, type CompanyAiStatus } from './company-ai';

/**
 * The limit bars people see: how much of today's and this month's tokens is used, and when they start again.
 * The numbers come from the same counts the server refuses a build with (my_company_ai).
 */
export interface LimitBar {
  id: 'today' | 'month';
  label: string;
  /** 0 to 100. Never 100 before the limit is really reached, and never 0 once something was used */
  percent: number;
  detail: string;
  /** "Resets at 12:00 AM", or '' when it isn't known */
  resets: string;
  /** Close to the limit, and at it */
  level: 'ok' | 'near' | 'full';
}

export type Usage = Pick<CompanyAiStatus, 'windowTokens' | 'monthlyTokens' | 'usedWindow' | 'usedMonth' | 'monthEnds'>;

const INDIA = 'Asia/Kolkata';
const INDIA_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;

/** Daily tokens start again at midnight in India (company_ai_day_start) */
export const nextDayStart = (now: number) => new Date((Math.floor((now + INDIA_MS) / DAY_MS) + 1) * DAY_MS - INDIA_MS);

export function percentUsed(used: number, limit: number): number {
  if (used >= limit) return 100;
  if (used <= 0) return 0;
  return Math.min(99, Math.max(1, Math.round((used / limit) * 100)));
}

const level = (percent: number): LimitBar['level'] => (percent >= 90 ? 'full' : percent >= 75 ? 'near' : 'ok');

/** `zone`: the viewer's own time zone unless given, so the time is right wherever they are */
export function limitBars(u: Usage, now = Date.now(), zone?: string): LimitBar[] {
  const bars: LimitBar[] = [];
  const add = (id: LimitBar['id'], label: string, used: number, limit: number | null, resets: string) => {
    // A limit of 0 is no allowance at all, not one that is used up
    if (!limit) return;
    const percent = percentUsed(used, limit);
    bars.push({ id, label, percent, detail: `${formatTokens(used)} of ${formatTokens(limit)} tokens used`, resets, level: level(percent) });
  };
  const time = nextDayStart(now).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
  add('today', 'Daily limit', u.usedWindow, u.windowTokens, `Resets at ${time}`);
  const ends = u.monthEnds ? new Date(u.monthEnds) : null;
  add(
    'month',
    'Monthly limit',
    u.usedMonth,
    u.monthlyTokens,
    ends && ends.getTime() > now ? `Resets ${ends.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: INDIA })}` : '',
  );
  return bars;
}

/** The limit that will stop this person first */
export const tightest = (bars: LimitBar[]): LimitBar | null => bars.reduce<LimitBar | null>((a, b) => (!a || b.percent > a.percent ? b : a), null);
