/**
 * Which AI providers people may build with.
 *
 * By default AI Studio builds with Claude only: Anthropic's models through an API key (yours, the
 * workspace key, or the person's own) or through the person's own Claude plan. Every other provider is
 * hidden from the model menu and refused on the server: ChatGPT/Codex plans, OpenAI, Google, Groq and the
 * OpenAI-compatible providers in lib/ai/api-providers.ts (OpenRouter, Moonshot, MiniMax, Ollama…).
 *
 * To offer the other providers again, set NEXT_PUBLIC_AI_STUDIO_OTHER_PROVIDERS=on on the server and
 * rebuild (the browser reads it at build time, the server on every request).
 *
 * A person who saved their own key for one of the OpenAI-compatible providers (More, AI) may use that provider's
 * models whatever this setting says: it is their key and their bill.
 *
 * Safe in the browser: no secrets here.
 */
import { isApiModelId, parseApiModelId } from './api-providers';
import { isFreeModel } from './free-ai';
import { isCompanyModel } from './company-ai';

export const OTHER_PROVIDERS_ON = (process.env.NEXT_PUBLIC_AI_STUDIO_OTHER_PROVIDERS || '').trim().toLowerCase() === 'on';

export const CLAUDE_ONLY_MESSAGE = "This model isn't available here. Pick one from the model menu.";

/** A Claude model: "anthropic/<id>" (API key) or "claude-code/<id>" (the person's own Claude plan). */
export function isClaudeModelId(modelId: unknown): boolean {
  if (typeof modelId !== 'string' || isApiModelId(modelId)) return false;
  return /^(anthropic|claude-code)\/[a-z0-9][a-z0-9.-]*$/i.test(modelId);
}

/** Codex on the person's own ChatGPT account: "codex/default" or "codex/<model>" */
export const isCodexModelId = (modelId: unknown): boolean => typeof modelId === 'string' && /^codex\/[a-z0-9][a-z0-9.-]*$/i.test(modelId);

/** Google Antigravity on the person's own Google account */
export const isAntigravityModelId = (modelId: unknown): boolean => modelId === 'antigravity/default';

/** Whether this model may be used under the current setting. `ownKeys`: the providers this person has their own key for. */
export function providerAllowed(modelId: unknown, ownKeys?: ReadonlySet<string>): boolean {
  // Free AI: the company's OpenRouter key, turned on by an admin (checked with the database before use)
  // Codex: the person's own ChatGPT account, like their own Claude plan
  if (OTHER_PROVIDERS_ON || isClaudeModelId(modelId) || isFreeModel(modelId) || isCompanyModel(modelId) || isCodexModelId(modelId) || isAntigravityModelId(modelId)) return true;
  const ref = ownKeys?.size ? parseApiModelId(modelId) : null;
  return !!ref && ownKeys!.has(ref.provider.id);
}
