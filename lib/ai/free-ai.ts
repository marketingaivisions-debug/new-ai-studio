/**
 * Free AI: everyone builds with OpenRouter's free models on one company OpenRouter key, with a daily
 * limit per person (lib/ai/free-ai-server.ts, supabase/migrations/20261217140000_free_ai.sql).
 *
 * Safe in the browser: no secrets here.
 */
export const FREE_MODEL_ID = 'free/auto';

export const isFreeModel = (id: unknown): id is typeof FREE_MODEL_ID => id === FREE_MODEL_ID;

/** What the signed-in person sees (GET /api/free-ai) */
export interface FreeAiStatus {
  available: boolean;
  /** Free builds per day, or null for no limit (Super Admins) */
  limit: number | null;
  used: number;
}

export const FREE_MODEL_NAME = 'AI Studio Free';

export const freeLimitMessage = (limit: number | null | undefined) =>
  `You've used all ${limit ?? 'your'} free builds for today. They reset at midnight (UTC). To keep building now, connect your own AI plan or add your own API key under More, then AI.`;

export const FREE_AI_OFF = 'AI Studio Free is turned off right now. Choose another model from the model menu.';
