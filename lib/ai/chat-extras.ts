/**
 * The extra parts of an AI reply that the chat shows as buttons instead of text:
 * - <question>: the AI needs one answer before it can build well, with answers to click
 * - <suggestions>: next steps the person can send with one click
 * - <connect>: a service the app needs that isn't connected yet, with a Connect button
 *
 * The same rules are read on the server (app/api/generate-ai-code-stream) and in the chat.
 */

export interface ChatQuestion {
  text: string;
  options: string[];
}

export interface ChatConnect {
  /** A connector id from lib/cloud/connectors.ts, or "cloud" for the app's own backend */
  service: string;
  reason: string;
}

export interface ChatExtras {
  question: ChatQuestion | null;
  suggestions: string[];
  connects: ChatConnect[];
}

const clean = (s: string, max: number) =>
  s
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/** Reads the extra parts out of a finished reply. Anything malformed is left out. */
export function parseChatExtras(reply: string): ChatExtras {
  const out: ChatExtras = { question: null, suggestions: [], connects: [] };
  if (!reply) return out;

  const q = reply.match(/<question>([\s\S]*?)<\/question>/);
  if (q) {
    const options = [...q[1].matchAll(/<option>([\s\S]*?)<\/option>/g)].map((m) => clean(m[1], 80)).filter(Boolean);
    const text = clean(q[1].replace(/<option>[\s\S]*?<\/option>/g, ''), 300);
    if (text) out.question = { text, options: [...new Set(options)].slice(0, 5) };
  }

  const s = reply.match(/<suggestions>([\s\S]*?)<\/suggestions>/);
  if (s) {
    const items = /<item>/.test(s[1]) ? [...s[1].matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]) : s[1].split(/\n|\|/);
    out.suggestions = [...new Set(items.map((i) => clean(i.replace(/^\s*[-*\d.]+\s*/, ''), 120)).filter((i) => i.length > 3))].slice(0, 3);
  }

  for (const m of reply.matchAll(/<connect\s+service="([a-z0-9_-]{2,40})"\s*>([\s\S]*?)<\/connect>/g)) {
    if (out.connects.some((c) => c.service === m[1])) continue;
    out.connects.push({ service: m[1], reason: clean(m[2], 200) });
    if (out.connects.length >= 3) break;
  }
  return out;
}

/**
 * Tells the AI how to ask a question, suggest next steps and ask for a connection.
 * mayAsk is false right after it asked, so it never asks twice in a row.
 */
export function chatExtrasPrompt({ mayAsk, isEdit, services, connected }: { mayAsk: boolean; isEdit: boolean; services: { id: string; name: string }[]; connected: string[] }): string {
  const ask = mayAsk
    ? `
ASKING BEFORE BUILDING
Only when the request leaves out something you truly cannot guess well and that changes what you build (for example which payment provider for a shop, or what the business is called when the whole site depends on it), ask ONE short question instead of writing code:
<question>Your question in plain words?<option>A likely answer</option><option>Another answer</option><option>A third answer</option></question>
Give 2 to 4 short options. Then stop: write no files, no explanation, nothing else. ${isEdit ? 'For changes to an existing app, almost never ask: make a sensible choice and mention it.' : 'Most requests are clear enough: then build right away and choose sensible defaults yourself.'}`
    : `
Do not ask a question this time: the person just answered one. Build now.`;
  const list = services.map((s) => `${s.id} (${s.name})`).join(', ');
  return `
${ask}

AFTER THE CODE
1. Explain what you did in one or two short, friendly sentences for a non-technical person:
<explanation>What you built or changed.</explanation>
2. Suggest up to three next steps the person is likely to want, each under 12 words, written as a request they could send:
<suggestions><item>Add a contact form with email alerts</item><item>Make the hero section animate on scroll</item></suggestions>
3. When the app needs an outside service that is not connected yet (payments, email, maps, AI, a database or sign-in), ask for it with a button. Use one of these ids: ${list}, or "cloud" for the app's own database, sign-in and file storage:
<connect service="razorpay">Connect Razorpay so the Buy button can take real payments.</connect>
${connected.length ? `Already connected (don't ask again): ${connected.join(', ')}.` : 'Nothing is connected yet.'} Ask only for services the request really needs, at most two.
`;
}
