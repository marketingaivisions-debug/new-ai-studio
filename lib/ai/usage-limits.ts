import { formatTokens, type CompanyAiStatus } from './company-ai';

/**
 * The limit bars people see: how much of the tokens for these hours, this week and this month is used, and when they start again.
 * The numbers come from the same counts the server refuses a build with (my_company_ai).
 */
export interface LimitBar {
  id: 'window' | 'week' | 'month';
  label: string;
  /** 0 to 100. Never 100 before the limit is really reached, and never 0 once something was used */
  percent: number;
  detail: string;
  /** "Resets at 4:00 PM", "Resets Tue 2:30 AM", or '' when it isn't known */
  resets: string;
  /** Close to the limit, and at it */
  level: 'ok' | 'near' | 'full';
}

export type Usage = Pick<
  CompanyAiStatus,
  'windowTokens' | 'windowHours' | 'weeklyTokens' | 'monthlyTokens' | 'usedWindow' | 'usedWeek' | 'usedMonth' | 'windowEnds' | 'weekEnds' | 'monthEnds'
>;

const INDIA = 'Asia/Kolkata';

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
  // The hours and the week begin with the first build in them, and there is nothing to reset before that
  const resets = (at: string | null, text: (d: Date) => string) => (at && Date.parse(at) > now ? text(new Date(at)) : 'Starts with your next build');
  const time = (d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
  const over = (at: string | null) => !at || Date.parse(at) <= now;
  add('window', `${u.windowHours}-hour limit`, over(u.windowEnds) ? 0 : u.usedWindow, u.windowTokens, resets(u.windowEnds, (d) => `Resets at ${time(d)}`));
  add('week', 'Weekly limit', over(u.weekEnds) ? 0 : u.usedWeek, u.weeklyTokens, resets(u.weekEnds, (d) => `Resets ${d.toLocaleDateString('en-US', { weekday: 'short', timeZone: zone })} ${time(d)}`));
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
