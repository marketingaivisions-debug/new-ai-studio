/**
 * AI Studio's own names for the models that run on the workspace's keys, so customers see
 * "AI Studio Pro" and not the model or company behind it. Models people connect themselves
 * (their own plan, Codex, Antigravity, their own provider keys) keep their real names: they
 * know what they connected.
 *
 * No imports from config/app.config.ts: that file imports this one.
 */

/** Model families, by the start of the studio model id after "claude-". */
import { brand } from '@/config/brand';
const FAMILIES: { prefix: string; name: string }[] = [
  { prefix: 'claude-fable', name: 'AI Studio Max' },
  { prefix: 'claude-opus', name: 'AI Studio Pro' },
  { prefix: 'claude-sonnet', name: 'AI Studio Fast' },
  { prefix: 'claude-haiku', name: 'AI Studio Lite' },
];

/**
 * The branded name for a studio model id ("claude-opus-5-5" → "AI Studio Pro"). Earlier versions
 * get "(earlier)" so they stay apart from the latest one: pass latest = false for those.
 */
export function brandedStudioName(studioId: string, latest = true): string {
  const family = FAMILIES.find((f) => studioId.startsWith(f.prefix));
  const name = family?.name ?? brand.shortName;
  return latest ? name : `${name} (earlier)`;
}

/** Company and model names that must not reach customers in error messages. */
const MODEL_IDS =
  /\b(?:anthropic|openai|google|meta-llama|qwen|deepseek|mistralai|moonshotai|x-ai|z-ai|z\.ai|openrouter|nvidia|microsoft)\/[\w.:-]+/gi;
const PROVIDER_WORDS =
  /\b(?:anthropic|claude(?:[- ](?:fable|opus|sonnet|haiku|code|\d[\w.-]*))*|(?:fable|opus|sonnet|haiku)(?:[ -]?\d+(?:[.-]\d+)*)?|openrouter|open router|openai|gpt-[a-z0-9.-]+|gemini(?:[ -][\w.-]+)?|google|deepseek|qwen[\w.-]*|llama[\w.-]*|meta-llama|mistral|groq|kimi|moonshot)\b/gi;

/**
 * An error or status text with company and model names taken out, for customers building on
 * the workspace's keys: "Anthropic API error: overloaded" → "AI service error: overloaded".
 */
export function hideProviderNames(text: string): string {
  return text
    .replace(MODEL_IDS, 'the model')
    .replace(PROVIDER_WORDS, 'AI service')
    .replace(/\bAI service(?:\s+AI service)+/g, 'AI service')
    .replace(/\bAI service API\b/g, 'AI service');
}
