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
 * Safe in the browser: no secrets here.
 */
import { isApiModelId } from './api-providers';

export const OTHER_PROVIDERS_ON = (process.env.NEXT_PUBLIC_AI_STUDIO_OTHER_PROVIDERS || '').trim().toLowerCase() === 'on';

export const CLAUDE_ONLY_MESSAGE = 'AI Studio builds with Claude only. Pick a Claude model from the model menu.';

/** A Claude model: "anthropic/<id>" (API key) or "claude-code/<id>" (the person's own Claude plan). */
export function isClaudeModelId(modelId: unknown): boolean {
  if (typeof modelId !== 'string' || isApiModelId(modelId)) return false;
  return /^(anthropic|claude-code)\/[a-z0-9][a-z0-9.-]*$/i.test(modelId);
}

/** Whether this model may be used under the current setting. */
export function providerAllowed(modelId: unknown): boolean {
  return OTHER_PROVIDERS_ON || isClaudeModelId(modelId);
}
