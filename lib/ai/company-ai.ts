/**
 * Company AI: everyone builds with AI STUDIO CORE or AI STUDIO PRO on the company's key, within the limits an admin set
 * (lib/ai/company-ai-server.ts, supabase/migrations/20261221120000_company_ai.sql and 20261221140000_company_ai_v2.sql).
 *
 * This file is sent to every browser, so it never names the provider behind the models. The provider's model names and
 * prices live only on the server (lib/ai/deepseek-models.ts).
 *
 * Safe in the browser: no secrets here.
 */

export type CompanyTier = 'core' | 'pro';

/** The model ids people pick. 'company/deepseek' is the old id of AI STUDIO CORE; saved choices keep working. */
export const COMPANY_MODEL_IDS = { core: 'company/core', pro: 'company/pro' } as const;
export const COMPANY_MODEL_ID = COMPANY_MODEL_IDS.core;

/** What everyone sees, in the menu, the chat and the limits */
export const COMPANY_TIER_NAMES: Record<CompanyTier, string> = { core: 'AI STUDIO CORE', pro: 'AI STUDIO PRO' };
export const COMPANY_AI_TITLE = 'AI STUDIO CORE and AI STUDIO PRO';

export const isCompanyModel = (id: unknown): id is 'company/core' | 'company/pro' | 'company/deepseek' =>
  id === COMPANY_MODEL_IDS.core || id === COMPANY_MODEL_IDS.pro || id === 'company/deepseek';

/** Which tier a company model id is. Anything that isn't PRO is CORE. */
export const companyTier = (id: unknown): CompanyTier => (id === COMPANY_MODEL_IDS.pro ? 'pro' : 'core');

export const companyModelName = (id: unknown): string => COMPANY_TIER_NAMES[companyTier(id)];

/** What the signed-in person sees (GET /api/company-ai) */
export interface CompanyAiStatus {
  available: boolean;
  /** Tokens in any rolling 8 hours, and in a calendar month (UTC), or null for no limit */
  windowTokens: number | null;
  monthlyTokens: number | null;
  /** Tokens used in the last 8 hours and this month, not counting pay-per-use tokens */
  usedWindow: number;
  usedMonth: number;
  /** Whether this person may go past their limits and pay per use, and the price per million extra tokens */
  paygAllowed: boolean;
  paygPricePerMillion: number;
  /** Dollars owed for pay-per-use tokens, not yet paid */
  owed: number;
}

/** 1234567 -> "1.2M", 45000 -> "45K" */
export function formatTokens(n: number): string {
  if (n >= 1_000_000_000) return `${+(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${+(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

export const companyLimitMessage = (period: 'window' | 'month', name: string, limit: number | null | undefined) =>
  period === 'window'
    ? `You've used all ${limit ? formatTokens(limit) : 'your'} ${name} tokens for the last 8 hours. They come back as your builds from more than 8 hours ago drop out. To keep building now, choose the other AI STUDIO model, or ask your admin about pay-per-use or a higher limit.`
    : `You've used all ${limit ? formatTokens(limit) : 'your'} ${name} tokens for this month. They reset on the 1st (UTC). To keep building now, choose the other AI STUDIO model, or ask your admin about pay-per-use or a higher limit.`;

export const COMPANY_AI_OFF = `${COMPANY_TIER_NAMES.core} and ${COMPANY_TIER_NAMES.pro} are turned off right now. Choose another model from the model menu.`;
