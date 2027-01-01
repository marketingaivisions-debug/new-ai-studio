/**
 * Company AI: everyone builds with AI STUDIO CORE on the company's key, within the limits an admin set
 * (lib/ai/company-ai-server.ts, supabase/migrations/20261221120000_company_ai.sql 20261221140000_company_ai_v2.sql and 20261222120000_company_ai_v3.sql).
 *
 * This file is sent to every browser, so it never names the provider behind the models. The provider's model names and
 * prices live only on the server (lib/ai/deepseek-models.ts).
 *
 * Safe in the browser: no secrets here.
 */

import { brand } from '@/config/brand';

/** The model id people pick */
export const COMPANY_MODEL_ID = 'company/core';
/** What everyone sees, in the menu, the chat and the limits */
export const COMPANY_AI_NAME = brand.aiName;
/**
 * A second name for the same AI, offered to clients on the Pro plan only (my_ai_access tells "pro"). The server runs
 * both the same way, with the same limits, so what people read must not promise a stronger AI.
 */
export const COMPANY_PRO_MODEL_ID = 'company/pro';
export const COMPANY_AI_PRO_NAME = brand.aiProName;
export const companyModelName = (id: string) => (id === COMPANY_PRO_MODEL_ID ? COMPANY_AI_PRO_NAME : COMPANY_AI_NAME);
export const COMPANY_AI_BY = `by ${brand.company}`;
/** What it does, wherever it is introduced (the first screen, the AI page). Only things it really does. */
export const COMPANY_AI_CAN = [
  'Builds websites, funnels and web apps from your own words',
  'Changes anything when you ask in the chat',
  'Finds and fixes errors in what it builds',
];

/** CORE, PRO, and the id of a model that is gone: a saved choice of it builds with CORE */
export const isCompanyModel = (id: unknown): id is 'company/core' | 'company/pro' | 'company/deepseek' =>
  id === COMPANY_MODEL_ID || id === 'company/pro' || id === 'company/deepseek';

/** One plan's limits, as people on it have them */
export interface PlanLimit {
  id: string;
  name: string;
  windowTokens: number | null;
  windowHours: number;
  weeklyTokens: number | null;
  monthlyTokens: number | null;
}

/** What the signed-in person sees (GET /api/company-ai) */
export interface CompanyAiStatus {
  available: boolean;
  /** Tokens in one usage window (windowHours, from the first build in it), in a week and in a month, or null for no limit */
  windowTokens: number | null;
  windowHours: number;
  weeklyTokens: number | null;
  /** When the running window and week end; null when none is running: the next build starts one */
  windowEnds: string | null;
  weekEnds: string | null;
  /** For Super Admins, who have no limit: the limits of each plan */
  planLimits: PlanLimit[] | null;
  monthlyTokens: number | null;
  /** When this month of tokens ends and a new one begins */
  monthEnds: string | null;
  /** Extra tokens paid up front, used once a limit is reached; they don't expire */
  extraTokens: number;
  /** Tokens used in this window, this week and this month, not counting pay-per-use and extra tokens */
  usedWindow: number;
  usedWeek: number;
  usedMonth: number;
  /** Whether this person may go past their limits and pay per use, and the price per million extra tokens */
  paygAllowed: boolean;
  /** Pay-per-use price per million extra tokens */
  paygPricePerMillion: number;
  /** The most this person may owe for pay-per-use before they stop, or null for no credit limit */
  paygCapUsd: number | null;
  /** Dollars owed for pay-per-use tokens, not yet paid */
  owed: number;
  /** Why company AI is stopped for people without pay-per-use: the monthly spend stop, or a shared token pool */
  blocked: "budget" | "team_window" | "team_month" | null;
}

/** 1234567 -> "1.2M", 45000 -> "45K" */
export function formatTokens(n: number): string {
  if (n >= 1_000_000_000) return `${+(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${+(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

const shortPeriod = (period: 'window' | 'week', hours?: number) => (period === 'week' ? 'this week' : `these ${hours ?? 5} hours`);
/** "wait until Tue, 5 Jan, 4:00 pm (India time)" */
const resetText = (at: string | null | undefined, words: string) =>
  at ? `${words} ${new Date(at).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })} (India time)` : '';

/** `plan`: the person's plan, whose limit it is; they can add tokens themselves */
export const companyLimitMessage = (period: 'window' | 'week' | 'month', name: string, limit: number | null | undefined, plan?: string | null, monthEnds?: string | null, short: { hours?: number; resetsAt?: string | null } = {}) =>
  plan
    ? period !== 'month'
      ? `Token limit reached. You've used your ${limit ? formatTokens(limit) + ' ' : ''}tokens for ${shortPeriod(period, short.hours)}. Add tokens to keep building now, or ${resetText(short.resetsAt, 'wait until') || 'try again later'}.`
      : `Token limit reached. You've used your ${limit ? formatTokens(limit) + ' ' : ''}tokens for this month. Add tokens to keep building now${monthEnds ? `, or wait until ${new Date(monthEnds).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' })}` : ''}.`
  : period !== 'month'
    ? `You've used all ${limit ? formatTokens(limit) : 'your'} ${name} tokens for ${shortPeriod(period, short.hours)}. ${short.resetsAt ? `They ${resetText(short.resetsAt, 'start again')}. ` : ''}To keep building now, use your own AI, or ask your admin about pay-per-use or a higher limit.`
    : `You've used all ${limit ? formatTokens(limit) : 'your'} ${name} tokens for this month. They reset on the 1st (UTC). To keep building now, use your own AI, or ask your admin about pay-per-use or a higher limit.`;

/** When the tokens everyone shares are used up: the company's daily or monthly pool */
export const companyTeamLimitMessage = (period: "window" | "month", name: string) =>
  period === "window"
    ? `${name} has reached the tokens everyone in your company shares for a day. They start again at midnight (India time). Ask your admin about pay-per-use or a higher company limit.`
    : `${name} has reached the tokens everyone in your company shares this month. They reset on the 1st (UTC). Ask your admin about pay-per-use or a higher company limit.`;

/** When the company's monthly spend stop is reached */
export const COMPANY_BUDGET_MESSAGE =
  "AI STUDIO CORE is paused until the 1st (UTC): your company has reached its spending limit for this month. Choose another model from the model menu, or ask your admin to raise the limit.";

/** When a pay-per-use person owes as much as their credit limit */
export const companyPaygCapMessage = (cap: number | null | undefined, owed: number | null | undefined) =>
  `You owe ${owed != null ? "$" + Number(owed).toFixed(2) : "the most allowed"} for pay-per-use, which is your limit${cap != null ? " of $" + Number(cap).toFixed(2) : ""}. You can keep building once your admin records your payment or raises your limit.`;

export const COMPANY_AI_OFF = `${COMPANY_AI_NAME} is turned off right now. Choose another model from the model menu.`;
