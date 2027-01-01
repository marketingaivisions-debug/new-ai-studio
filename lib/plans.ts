/**
 * Plans (supabase/migrations/20261225100000_plans.sql): what each one is, how prices and tokens are written, and the
 * messages people see. Shared by the server and the browser. Money is in paise (100 paise = 1 rupee).
 */

export type Period = 'month' | 'quarter' | 'half' | 'year';
export const PERIODS: { id: Period; label: string; every: string; months: number }[] = [
  { id: 'month', label: 'Monthly', every: 'month', months: 1 },
  { id: 'quarter', label: 'Quarterly', every: '3 months', months: 3 },
  { id: 'half', label: 'Half-yearly', every: '6 months', months: 6 },
  { id: 'year', label: 'Yearly', every: 'year', months: 12 },
];
export const periodOf = (id: string | null | undefined) => PERIODS.find((p) => p.id === id) ?? PERIODS[0];

/** A person's plan right now, from the database (plan_info). Null instead of this: no plan rules for them. */
export interface PlanInfo {
  /** null: they have no plan yet */
  id: string | null;
  name: string | null;
  period: Period | null;
  state: 'active' | 'trial' | 'grace' | 'ended' | 'none';
  until: string | null;
  own_ai: boolean;
  all_connectors: boolean;
  tiers: ('core' | 'pro')[];
}
/** They have to choose a plan before they can build */
export const planOver = (p: PlanInfo) => p.state === 'none' || p.state === 'ended';

export interface Plan {
  id: string;
  name: string;
  tagline: string;
  sort: number;
  for_sale: boolean;
  popular: boolean;
  price_month: number;
  price_quarter: number;
  price_half: number;
  price_year: number;
  monthly_tokens: number | null;
  window_tokens: number | null;
  /** In one usage window of window_hours, and in a week */
  window_hours: number;
  window_hours_year: number;
  weekly_tokens: number | null;
  extra_month: number;
  extra_year: number;
  own_ai: boolean;
  all_connectors: boolean;
  tiers: ('core' | 'pro')[];
  year_perks: string[];
}
/** 0: not offered for this period */
export const priceOf = (p: Plan, period: Period): number => p[`price_${period}`];
export const extraPriceOf = (p: Plan, period: Period) => (period === 'year' ? p.extra_year : p.extra_month);

const atLeast = (a: number | null, b: number | null) => a === null || (b !== null && a >= b);
/**
 * The plans to show someone. A plan given by our team (not for sale) is seen only by the people who have it, first in
 * the row, and they are not offered a paid plan that gives them nothing more than they already get for free.
 */
export function plansFor(plans: Plan[], now: PlanInfo | null): Plan[] {
  const sale = plans.filter((p) => p.for_sale);
  const free = now && !planOver(now) ? plans.find((p) => p.id === now.id && !p.for_sale) : undefined;
  if (!free) return sale;
  const adds = (p: Plan) =>
    !atLeast(free.monthly_tokens, p.monthly_tokens) || !atLeast(free.window_tokens, p.window_tokens) || !atLeast(free.weekly_tokens, p.weekly_tokens) || (p.own_ai && !free.own_ai) || (p.all_connectors && !free.all_connectors);
  return [free, ...sale.filter(adds)];
}

/** ₹1,000 or ₹1,499.50 */
export const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

// ---------------------------------------------------------------- messages

export const CHOOSE_PLAN_MESSAGE = 'Choose a plan to keep building. Your projects are safe and stay just as they are.';
export const OWN_AI_MESSAGE = 'Your plan includes AI STUDIO CORE. Upgrade to Pro to use your own API key or AI subscription.';
/** An admin turned their own AI off for this account; a bigger plan wouldn't bring it back */
export const OWN_AI_OFF = 'Your account builds with AI STUDIO CORE. To use your own API key or AI subscription, contact our team.';
export const UPGRADE_CONNECTOR = 'Upgrade to Pro to use this connector.';
const TOKENS_OVER = 'Token limit reached.';

export type PlanProblem = 'tokens' | 'choose' | 'upgrade';
/** What a message from the server means for the person's plan, or null when it is about something else */
export function planProblem(message: string): PlanProblem | null {
  if (message.startsWith(TOKENS_OVER)) return 'tokens';
  if (message.includes(CHOOSE_PLAN_MESSAGE)) return 'choose';
  if (message.includes(OWN_AI_MESSAGE) || message.includes(UPGRADE_CONNECTOR)) return 'upgrade';
  return null;
}

// ---------------------------------------------------------------- connectors

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** Same rule as plan_connector_ok in the database, which decides; this is for what people see */
export function connectorIncluded(plan: PlanInfo | null | undefined, free: { names: string[]; categories: string[] }, name: string, categories: string[] = []) {
  if (!plan) return true;
  if (planOver(plan)) return false;
  if (plan.all_connectors || free.names.includes(plain(name))) return true;
  return categories.some((c) => free.categories.some((w) => c.toLowerCase().replace(/[^a-z0-9]+/g, ' ').includes(w)));
}

// ---------------------------------------------------------------- GST

/** GST state codes: the first two digits of a GST number */
export const GST_STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi',
  '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
  '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands', '36': 'Telangana',
  '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other territory',
};

/** The last character of a GST number is worked out from the first 14 (same as in supabase/functions/lumen-billing) */
export function gstinOk(v: string) {
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v)) return false;
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const n = chars.indexOf(v[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(n / 36) + (n % 36);
  }
  return chars[(36 - (sum % 36)) % 36] === v[14];
}

/** A GST invoice, exactly as it was when the payment came in (billing_make_invoice) */
export interface Invoice {
  date: string;
  seller: { name: string; address: string; gstin: string; state: string; email?: string };
  buyer: { name: string; email: string; address: string | null; state: string | null; gstin: string | null };
  /** State code of the place of supply */
  place: string;
  sac: string;
  rate: number;
  item: string;
  total: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  payment: string | null;
  test: boolean;
}
