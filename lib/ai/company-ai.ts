/**
 * Company AI: everyone builds on the company's DeepSeek key, with the company's OpenRouter key as a backup, within
 * the token limits an admin set (lib/ai/company-ai-server.ts, supabase/migrations/20261221120000_company_ai.sql).
 *
 * Safe in the browser: no secrets here.
 */
export const COMPANY_MODEL_ID = 'company/deepseek';

export const isCompanyModel = (id: unknown): id is typeof COMPANY_MODEL_ID => id === COMPANY_MODEL_ID;

/** What everyone sees, in the menu and the chat */
export const COMPANY_MODEL_NAME = 'AI Studio Plus';

/** What the signed-in person sees (GET /api/company-ai) */
export interface CompanyAiStatus {
  available: boolean;
  /** Tokens per day and per month, or null for no limit */
  dailyTokens: number | null;
  monthlyTokens: number | null;
  usedToday: number;
  usedMonth: number;
}

/** 1234567 -> "1.2M", 45000 -> "45K" */
export function formatTokens(n: number): string {
  if (n >= 1_000_000_000) return `${+(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${+(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

export const companyLimitMessage = (period: 'day' | 'month', limit: number | null | undefined) =>
  period === 'day'
    ? `You've used all ${limit ? formatTokens(limit) : 'your'} ${COMPANY_MODEL_NAME} tokens for today. They reset at midnight (UTC). To keep building now, choose another model, or ask your admin to raise your limit.`
    : `You've used all ${limit ? formatTokens(limit) : 'your'} ${COMPANY_MODEL_NAME} tokens for this month. They reset on the 1st (UTC). To keep building now, choose another model, or ask your admin to raise your limit.`;

export const COMPANY_AI_OFF = `${COMPANY_MODEL_NAME} is turned off right now. Choose another model from the model menu.`;
