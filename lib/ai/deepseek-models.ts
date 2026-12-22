/**
 * DeepSeek's models and prices, for the company AI admin card (components/lovable/CompanyAiAdminCard.tsx).
 *
 * DeepSeek has no price API, so the prices are copied from https://api-docs.deepseek.com/quick_start/pricing
 * (checked on PRICES_CHECKED). Which models a key can use comes live from DeepSeek when the key is saved or checked.
 * The backup's OpenRouter prices come live from OpenRouter's public model list (app/api/admin/company-ai).
 *
 * Safe in the browser: no secrets here.
 */
export const PRICES_CHECKED = '21 Dec 2026';
export const DEEPSEEK_PRICING_URL = 'https://api-docs.deepseek.com/quick_start/pricing';

/** US dollars per million tokens */
export interface TokenPrices {
  /** What the AI reads, when DeepSeek has it cached already */
  cacheHit: number;
  /** What the AI reads, the usual case */
  input: number;
  /** What the AI writes */
  output: number;
}

export interface DeepSeekModel {
  id: string;
  name: string;
  version: string;
  note: string;
  context: string;
  maxOutput: string;
  /** Peak hours: 01:00-04:00 and 06:00-10:00 UTC, Monday to Friday */
  peak: TokenPrices;
  /** All other hours, weekends and Chinese public holidays: half price */
  offPeak: TokenPrices;
  recommended?: boolean;
}

export const DEEPSEEK_MODELS: DeepSeekModel[] = [
  {
    id: 'deepseek-flash',
    name: 'DeepSeek V4.1 Flash',
    version: 'DeepSeek-V4.1-Flash-1214',
    note: 'Newest (updated 14 Dec 2026), fast and low cost, strong at long multi-step coding tasks. Can look at pictures.',
    context: '1M tokens',
    maxOutput: '384K tokens',
    peak: { cacheHit: 0.006, input: 0.3, output: 1.2 },
    offPeak: { cacheHit: 0.003, input: 0.15, output: 0.6 },
    recommended: true,
  },
  {
    id: 'deepseek-v4-pro',
    name: 'DeepSeek V4 Pro',
    version: 'DeepSeek-V4-Pro-0813',
    note: 'The larger model: more careful on hard problems, about 4 times the price of Flash. Text only.',
    context: '1M tokens',
    maxOutput: '384K tokens',
    peak: { cacheHit: 0.044, input: 1.32, output: 3.96 },
    offPeak: { cacheHit: 0.022, input: 0.66, output: 1.98 },
  },
];

export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-flash';

/** Names DeepSeek still accepts but answers with V4.1 Flash, at the Flash price */
const FLASH_ALIASES = ['deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'];

export function deepSeekModel(id: string): DeepSeekModel | undefined {
  return DEEPSEEK_MODELS.find((m) => m.id === id) ?? (FLASH_ALIASES.includes(id) ? DEEPSEEK_MODELS[0] : undefined);
}

/** Names from before V4 that DeepSeek's price page no longer lists */
export const isOldDeepSeekModel = (id: string) => id === 'deepseek-chat' || id === 'deepseek-reasoner';

/** Dollars for this many tokens read and written */
export const costOf = (read: number, written: number, p: { input: number; output: number }) =>
  (read * p.input + written * p.output) / 1_000_000;

/** OpenRouter's DeepSeek models with their live prices (dollars per million tokens) */
export interface BackupModel {
  id: string;
  name: string;
  input: number;
  output: number;
  context: number;
}

/**
 * Whether this moment is in DeepSeek's peak hours (01:00-04:00 and 06:00-10:00 UTC, Monday to Friday). Chinese public
 * holidays are off-peak but not known here, so on those days the recorded cost is a little higher than the real one.
 */
export function isPeakTime(at: Date = new Date()): boolean {
  const day = at.getUTCDay();
  if (day === 0 || day === 6) return false;
  const h = at.getUTCHours();
  return (h >= 1 && h < 4) || (h >= 6 && h < 10);
}

/** The prices in effect at that moment */
export const pricesAt = (m: DeepSeekModel, at: Date = new Date()): TokenPrices => (isPeakTime(at) ? m.peak : m.offPeak);

/**
 * Dollars for one request: tokens read (of which `cached` were already in DeepSeek's cache, billed at the cache price
 * when the price list has one) and tokens written.
 */
export const costWithCache = (read: number, cached: number, written: number, p: { input: number; output: number; cacheHit?: number }) => {
  const hit = p.cacheHit !== undefined ? Math.min(Math.max(cached, 0), read) : 0;
  return ((read - hit) * p.input + hit * (p.cacheHit ?? 0) + written * p.output) / 1_000_000;
};
