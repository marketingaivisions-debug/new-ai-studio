import { brand } from '@/config/brand';
import { promises as fs } from 'fs';
import path from 'path';
import { APP_KEY } from './lumen-sdk';

/**
 * The small script every built app carries: it counts visits to the published site and shows the
 * app's chat. AI Studio keeps the original in its own public folder (its settings window draws the
 * chat with it) and writes a copy with the app's key into each app.
 */
export const SITE_SCRIPT_PATH = 'public/studio/site.js';
const ADDRESS = '/studio/site.js';
const TAG = `<script defer src="${ADDRESS}"></script>`;

export async function siteScript(url: string, key: string) {
  if (!APP_KEY.test(key)) throw new Error('Invalid app key');
  const template = await fs.readFile(path.join(process.cwd(), 'public', 'studio', 'site.js'), 'utf8');
  return template.replace("'%API%'", () => JSON.stringify(url)).replace("'%KEY%'", () => JSON.stringify(key));
}

/** The start page with the script's tag in it, added where it is missing */
export function withSiteScript(html: string) {
  if (html.includes(ADDRESS)) return html;
  for (const end of [/([ \t]*)<\/head>/i, /([ \t]*)<\/body>/i]) {
    if (end.test(html)) return html.replace(end, (all, indent) => `${indent}  ${TAG}\n${all}`);
  }
  return `${html}\n${TAG}\n`;
}

/** The AI may write the whole start page again. While the app has the script, its tag stays. */
export async function keepSiteScript(html: string, provider: { readFile(path: string): Promise<string> }) {
  if (html.includes(ADDRESS)) return html;
  const there = await provider.readFile(SITE_SCRIPT_PATH).catch(() => '');
  return there ? withSiteScript(html) : html;
}

/** Puts the script in the app that is open in a preview. Answers whether anything changed. */
export async function addSiteScript(provider: { readFile(path: string): Promise<string>; writeFile(path: string, content: string): Promise<void> }, url: string, key: string) {
  const source = await siteScript(url, key);
  let changed = false;
  if ((await provider.readFile(SITE_SCRIPT_PATH).catch(() => null)) !== source) {
    await provider.writeFile(SITE_SCRIPT_PATH, source);
    changed = true;
  }
  const html = await provider.readFile('index.html').catch(() => '');
  const next = html && withSiteScript(html);
  if (next !== html) {
    await provider.writeFile('index.html', next);
    changed = true;
  }
  return changed;
}

/**
 * The published site's own small server for visits. Only the host knows the visitor's country and
 * city, so the script sends visits here and this passes them on. The key shows Studio Cloud that the
 * message comes from the site itself; visitors never see it.
 */
export const VISIT_RELAY_PATH = 'api/studio/visit.mjs';
export const visitRelay = (url: string, relayKey: string) => `// Written by ${brand.shortName}: passes a visit on, with the visitor's country and city as the host sees them.
const API = ${JSON.stringify(url)};
const RELAY = ${JSON.stringify(relayKey)};

const answer = (status, body) => new Response(body ?? '{}', { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const place = (value) => {
  try {
    return decodeURIComponent(value ?? '');
  } catch {
    return value ?? '';
  }
};

export default {
  async fetch(request) {
    if (request.method !== 'POST') return answer(405);
    const text = await request.text();
    if (text.length > 4000) return answer(413);
    let visit;
    try {
      visit = JSON.parse(text);
    } catch {
      return answer(400);
    }
    const from = (name) => request.headers.get(name);
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...visit,
        action: 'visit',
        relay: RELAY,
        place: {
          country: from('x-vercel-ip-country'),
          region: from('x-vercel-ip-country-region'),
          city: place(from('x-vercel-ip-city')),
          ip: from('x-real-ip') ?? from('x-forwarded-for')?.split(',')[0],
          agent: from('user-agent'),
        },
      }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    return res ? answer(res.status, await res.text()) : answer(502);
  },
};
`;
