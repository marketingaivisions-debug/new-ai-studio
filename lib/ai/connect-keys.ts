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

/** Where people get a key */
export const KEY_PAGES: Record<string, string> = {
  anthropic: 'https://console.anthropic.com/settings/keys',
  openrouter: 'https://openrouter.ai/settings/keys',
  gemini: 'https://aistudio.google.com/apikey',
  openai: 'https://platform.openai.com/api-keys',
  groq: 'https://console.groq.com/keys',
  mistral: 'https://console.mistral.ai/api-keys',
  xai: 'https://console.x.ai',
  fireworks: 'https://app.fireworks.ai/settings/users/api-keys',
  cline: 'https://app.cline.bot',
  together: 'https://api.together.ai/settings/api-keys',
  moonshot: 'https://platform.kimi.ai/console/api-keys',
  zai: 'https://z.ai/manage-apikey/apikey-list',
  minimax: 'https://platform.minimax.io/console/keys',
  cerebras: 'https://cloud.cerebras.ai',
  opencode: 'https://opencode.ai/auth',
  wallaby: 'https://wallabytoken.com',
  greenference: 'https://greenference.com',
  modelgo: 'https://modelgo.ai',
  meta: 'https://dev.meta.ai',
};

/** How to get a key, for the providers where people ask */
export const KEY_HELP: Record<string, string> = {
  gemini: 'Open Google AI Studio, sign in with your Google account, press Create API key, then copy the key and paste it here. Google has a free plan with daily limits.',
  openrouter: 'OpenRouter needs credit in your account for most models. Without credit you can use the ones with "free" in their name.',
  groq: 'Groq’s free plan takes only small requests, so a whole website may be too big for it. A paid Groq plan has room.',
  openai: 'This needs credit in your OpenAI API account. A ChatGPT subscription is separate: to use that one, connect ChatGPT instead of a key.',
  anthropic: 'This needs credit in your Anthropic API account. A subscription plan is separate: to use that one, connect your AI plan instead of a key.',
};

// Good at writing apps, best first. Matched against the provider's own model ids; of each kind the newest is taken.
const GOOD_FOR_APPS = [
  /claude.*opus/i, /claude.*sonnet/i, /gpt-\d[\d.]*-sol/i, /gpt-\d[\d.]*-astra/i, /gpt-\d[\d.]*-terra/i, /gpt-[5-9](?!.*(nano|mini|luna))/i, /gemini.*(pro|carbon|neon)/i, /gemini.*(helium|hydrogen|flash)/i,
  /qwen.*coder/i, /kimi/i, /glm/i, /grok-\d/i, /minimax/i, /gpt-oss-120b/i, /qwen/i, /(devstral|codestral|mistral-(large|medium))/i, /muse/i, /nemotron/i, /large/i,
];
// Google's strongest models (Carbon, Neon, Pro) need a paid Google account: start with one that works on a free key too
const GEMINI_START = [/gemini-helium/i, /gemini-4-hydrogen/i, /gemini-[\d.]+-flash(?!-lite)/i, /flash/i];
const NOT_FOR_APPS = /embed|whisper|tts|audio|image|vision-preview|moderation|guard|rerank|realtime|transcribe|dall|sora|veo|imagen|cyber|:batch$/i;

/** "claude-opus-5.6" is 5.6, "claude-opus-5-6-20261101" too, and "gpt-oss-120b" has none */
function version(id: string): number {
  const m = id.slice(id.lastIndexOf('/') + 1).match(/(?:^|[a-z]-?)(\d{1,2})(?:[.-](\d{1,2}))?(?![\db])/i);
  return m ? Number(m[1]) + Number(m[2] ?? 0) / 100 : 0;
}

/** The newest model of each good kind, best kind first */
function newestOfEach(models: { id: string }[], kinds: RegExp[]): string[] {
  const picked: string[] = [];
  for (const kind of kinds) {
    const hit = models.filter((m) => kind.test(m.id)).sort((a, b) => version(b.id) - version(a.id))[0];
    if (hit && !picked.includes(hit.id)) picked.push(hit.id);
  }
  return picked;
}

/** The models to start with from a provider's list, best first, and apart from them the ones that cost nothing */
export function startingModels(models: { id: string }[]): { best: string[]; free: string[] } {
  const usable = models.filter((m) => !NOT_FOR_APPS.test(m.id));
  const google = usable.length > 0 && usable.every((m) => m.id.startsWith('api:gemini/'));
  const paid = usable.filter((m) => !m.id.endsWith(':free'));
  const free = usable.filter((m) => m.id.endsWith(':free'));
  const best = newestOfEach(paid, google ? [...GEMINI_START, ...GOOD_FOR_APPS] : GOOD_FOR_APPS);
  return { best: (best.length ? best : paid.map((m) => m.id)).slice(0, 4), free: newestOfEach(free, [...GOOD_FOR_APPS, /./]).slice(0, 3) };
}

/** The model to start with from a provider's list (they can change it any time in the model menu) */
export function startingModel(models: { id: string }[]): string | null {
  const { best, free } = startingModels(models);
  return best[0] ?? free[0] ?? models[0]?.id ?? null;
}
