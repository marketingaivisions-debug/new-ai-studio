/**
 * Connecting with an API key (components/lovable/ConnectAiGate.tsx): which provider a pasted key belongs to,
 * where to get one, and which of the provider's models to start with. Safe in the browser: no secrets here.
 */

/** "anthropic" is the person's Anthropic key; the others are ids in lib/ai/api-providers.ts */
const SHAPES: [RegExp, string][] = [
  [/^sk-ant-/, 'anthropic'],
  [/^sk-or-/, 'openrouter'],
  // Google AI Studio: "AQ." is every key made since May 2026, "AIza" the older kind
  [/^AQ\./, 'gemini'],
  [/^AIza/, 'gemini'],
  [/^gsk_/, 'groq'],
  [/^xai-/, 'xai'],
  [/^csk-/, 'cerebras'],
  [/^fw_/, 'fireworks'],
  [/^sk-(proj|svcacct|admin)-/, 'openai'],
];

/** The provider a key belongs to when its beginning says so, else null */
export function providerOfKey(key: string): string | null {
  const k = key.trim();
  return SHAPES.find(([shape]) => shape.test(k))?.[1] ?? null;
}

/** Where people get a key, for the providers most of them use */
export const KEY_PAGES: Record<string, string> = {
  anthropic: 'https://console.anthropic.com/settings/keys',
  openrouter: 'https://openrouter.ai/settings/keys',
  gemini: 'https://aistudio.google.com/apikey',
  openai: 'https://platform.openai.com/api-keys',
  groq: 'https://console.groq.com/keys',
  mistral: 'https://console.mistral.ai/api-keys',
  xai: 'https://console.x.ai',
};

/** How to get a key, for the providers where people ask */
export const KEY_HELP: Record<string, string> = {
  gemini: 'Open Google AI Studio, sign in with your Google account, press Create API key, then copy the key and paste it here. Google has a free plan with daily limits.',
};

// Good at writing apps, best first. Matched against the provider's own model ids.
const GOOD_FOR_APPS = [/claude.*opus/i, /claude.*sonnet/i, /gpt-5(?!.*(nano|mini))/i, /gemini.*pro/i, /qwen.*coder/i, /kimi/i, /glm/i, /gpt-oss-120b/i, /large/i];
// Google's strongest models (Carbon, Neon, Pro) need a paid Google account: start with one that works on a free key too
const GEMINI_START = [/gemini-helium/i, /gemini-4-hydrogen/i, /gemini-[\d.]+-flash(?!-lite)/i, /flash/i];
const NOT_FOR_APPS = /embed|whisper|tts|audio|image|vision-preview|moderation|guard|rerank|realtime|transcribe|dall|sora|veo|imagen/i;

/** The model to start with from a provider's list (they can change it any time in the model menu) */
export function startingModel(models: { id: string }[]): string | null {
  const usable = models.filter((m) => !NOT_FOR_APPS.test(m.id));
  const google = usable.length > 0 && usable.every((m) => m.id.startsWith('api:gemini/'));
  for (const good of google ? [...GEMINI_START, ...GOOD_FOR_APPS] : GOOD_FOR_APPS) {
    const hit = usable.find((m) => good.test(m.id));
    if (hit) return hit.id;
  }
  return (usable[0] ?? models[0])?.id ?? null;
}
