/**
 * How many tokens one AI request takes from a person's limits. What the provider already had cached costs the company
 * about 2% of the usual price, so it counts for a tenth. The database works out the same number again when it records
 * the request (record_company_ai_tokens in supabase/migrations/20261229120000_token_saving.sql); keep the two alike.
 */
export const CACHED_WEIGHT = 0.1;

/** The provider's own usage report */
export interface ProviderUsage {
  prompt_tokens?: number | null;
  completion_tokens?: number | null;
  prompt_cache_hit_tokens?: number | null;
  prompt_cache_miss_tokens?: number | null;
  prompt_tokens_details?: { cached_tokens?: number | null } | null;
}

export interface MeteredTokens {
  cacheHitTokens: number;
  cacheMissTokens: number;
  outputTokens: number;
  weightedTokens: number;
}

export function meterTokens(usage: ProviderUsage): MeteredTokens {
  const cacheHitTokens = usage.prompt_cache_hit_tokens ?? usage.prompt_tokens_details?.cached_tokens ?? 0;
  const cacheMissTokens = usage.prompt_cache_miss_tokens ?? Math.max(0, (usage.prompt_tokens ?? 0) - cacheHitTokens);
  const outputTokens = usage.completion_tokens ?? 0;
  // Tenths are added as whole numbers: 30 * 0.1 is 3.0000000000000004 in floating point, which would round up to 4
  const weightedTokens = Math.ceil((cacheHitTokens * (CACHED_WEIGHT * 10) + (cacheMissTokens + outputTokens) * 10) / 10);
  return { cacheHitTokens, cacheMissTokens, outputTokens, weightedTokens };
}
