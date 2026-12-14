import { NextRequest, NextResponse } from 'next/server';
import { connectorById } from '@/lib/cloud/connectors';

export const dynamic = 'force-dynamic';

/**
 * Test Connection for "Services with your own keys".
 *
 * The values typed in the connector dialog are sent here once, checked against the provider with a
 * read-only request (nothing is sent, charged or created), and then dropped: they are not stored or logged.
 * Saving still goes through Studio Cloud (lumen-cloud) as before.
 *
 * status: "ok"        the provider accepted the credentials
 *         "failed"    the provider rejected them, or a value is malformed
 *         "unchecked" the format is right but the service can't be checked without a side effect
 *                     (for example a webhook would run the automation)
 */
type Status = 'ok' | 'failed' | 'unchecked';
type Result = { status: Status; message: string };
type Values = Record<string, string>;

const TIMEOUT = 10_000;
const ok = (message: string): Result => ({ status: 'ok', message });
const failed = (message: string): Result => ({ status: 'failed', message });
const unchecked = (message: string): Result => ({ status: 'unchecked', message });

const basic = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;

/** Read-only request to the provider; maps the HTTP result to ok / failed. */
async function probe(name: string, url: string, init: RequestInit = {}, accept?: (res: Response, body: any) => boolean): Promise<Result> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT) });
  } catch {
    return failed(`Could not reach ${name}. Try again in a moment.`);
  }
  const body = await res.json().catch(() => null);
  if (accept ? accept(res, body) : res.ok) return ok(`${name} accepted these credentials.`);
  if (res.status === 401 || res.status === 403) return failed(`${name} rejected these credentials.`);
  if (res.status === 404) return failed(`${name} could not find that account or ID.`);
  if (res.status === 429) return failed(`${name} is rate limiting requests. Try again in a minute.`);
  // Some providers (Google, for example) answer a bad key with 400 and say so in the body
  const said = String(body?.error?.message ?? body?.message ?? body?.description ?? '').slice(0, 160);
  if (/api key|token|credential|unauthori[sz]ed|invalid.*key/i.test(said)) return failed(`${name} rejected these credentials: ${said}`);
  return failed(`${name} returned an error (${res.status})${said ? `: ${said}` : ''}.`);
}

function httpsUrl(value: string, hosts?: RegExp): URL | null {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:') return null;
    if (hosts && !hosts.test(u.hostname)) return null;
    return u;
  } catch {
    return null;
  }
}

const webhook = (name: string, value: string, hosts?: RegExp) =>
  httpsUrl(value, hosts)
    ? unchecked(`The ${name} URL looks right. It isn't called during the test, because that would run your automation.`)
    : failed(`Enter the full https:// ${name} URL.`);

const TESTS: Record<string, (v: Values) => Promise<Result> | Result> = {
  stripe: (v) => {
    if (v.VITE_STRIPE_PUBLISHABLE_KEY && !/^pk_(live|test)_/.test(v.VITE_STRIPE_PUBLISHABLE_KEY)) return failed('The publishable key should start with pk_live_ or pk_test_.');
    return probe('Stripe', 'https://api.stripe.com/v1/balance', { headers: { Authorization: `Bearer ${v.STRIPE_SECRET_KEY}` } });
  },
  razorpay: (v) =>
    probe('Razorpay', 'https://api.razorpay.com/v1/payments?count=1', {
      headers: { Authorization: basic(v.VITE_RAZORPAY_KEY_ID, v.RAZORPAY_KEY_SECRET) },
    }),
  resend: (v) =>
    // A sending-only key is valid but may not list domains: Resend answers 401 restricted_api_key for it
    probe('Resend', 'https://api.resend.com/domains', { headers: { Authorization: `Bearer ${v.RESEND_API_KEY}` } }, (res, body) => res.ok || body?.name === 'restricted_api_key'),
  sendgrid: (v) => probe('SendGrid', 'https://api.sendgrid.com/v3/scopes', { headers: { Authorization: `Bearer ${v.SENDGRID_API_KEY}` } }),
  anthropic: (v) =>
    probe('Anthropic', 'https://api.anthropic.com/v1/models?limit=1', {
      headers: { 'x-api-key': v.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    }),
  openai: (v) => probe('OpenAI', 'https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${v.OPENAI_API_KEY}` } }),
  gemini: (v) => probe('Google Gemini', 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': v.GEMINI_API_KEY } }, (res) => res.ok),
  groq: (v) => probe('Groq', 'https://api.groq.com/openai/v1/models', { headers: { Authorization: `Bearer ${v.GROQ_API_KEY}` } }),
  deepseek: (v) => probe('DeepSeek', 'https://api.deepseek.com/models', { headers: { Authorization: `Bearer ${v.DEEPSEEK_API_KEY}` } }),
  slack: (v) => webhook('Slack webhook', v.SLACK_WEBHOOK_URL, /^hooks\.slack\.com$/),
  twilio: (v) => {
    if (!/^AC[0-9a-f]{32}$/i.test(v.TWILIO_ACCOUNT_SID)) return failed('The Account SID should start with AC followed by 32 letters and numbers.');
    return probe('Twilio', `https://api.twilio.com/2010-04-01/Accounts/${v.TWILIO_ACCOUNT_SID}.json`, {
      headers: { Authorization: basic(v.TWILIO_ACCOUNT_SID, v.TWILIO_AUTH_TOKEN) },
    });
  },
  whatsapp: (v) => {
    if (!/^\d{5,20}$/.test(v.WHATSAPP_PHONE_NUMBER_ID)) return failed('The phone number ID should contain only digits.');
    return probe('WhatsApp Cloud API', `https://graph.facebook.com/v21.0/${v.WHATSAPP_PHONE_NUMBER_ID}?fields=display_phone_number`, {
      headers: { Authorization: `Bearer ${v.WHATSAPP_ACCESS_TOKEN}` },
    });
  },
  telegram: (v) => {
    if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(v.TELEGRAM_BOT_TOKEN)) return failed('The bot token should look like 123456:ABC-… (from @BotFather).');
    return probe('Telegram', `https://api.telegram.org/bot${v.TELEGRAM_BOT_TOKEN}/getMe`, {}, (res, body) => res.ok && body?.ok === true);
  },
  make: (v) => webhook('Make webhook', v.MAKE_WEBHOOK_URL, /(^|\.)make\.com$/),
  zapier: (v) => webhook('Zapier hook', v.ZAPIER_WEBHOOK_URL, /^hooks\.zapier\.com$/),
  n8n: (v) => webhook('n8n webhook', v.N8N_WEBHOOK_URL),
  webhook: (v) => webhook('webhook', v.AUTOMATION_WEBHOOK_URL),
  airtable: (v) => {
    if (!/^app[A-Za-z0-9]{14}$/.test(v.AIRTABLE_BASE_ID)) return failed('The base ID should start with app followed by 14 letters and numbers.');
    return probe('Airtable', 'https://api.airtable.com/v0/meta/whoami', { headers: { Authorization: `Bearer ${v.AIRTABLE_API_KEY}` } });
  },
  supabase: (v) => {
    const u = httpsUrl(v.VITE_SUPABASE_URL, /^[a-z0-9-]+\.supabase\.co$/);
    if (!u) return failed('The project URL should look like https://xxxx.supabase.co.');
    return probe('Supabase', `${u.origin}/auth/v1/settings`, { headers: { apikey: v.VITE_SUPABASE_ANON_KEY } });
  },
  firebase: async (v) => {
    if (!/^[a-z0-9-]{4,40}$/.test(v.VITE_FIREBASE_PROJECT_ID)) return failed('The project ID should use lowercase letters, numbers and -.');
    let res: Response;
    try {
      res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:createAuthUri?key=${encodeURIComponent(v.VITE_FIREBASE_API_KEY)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'connection-test@example.com', continueUri: 'http://localhost' }),
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch {
      return failed('Could not reach Firebase. Try again in a moment.');
    }
    if (res.ok) return ok('Firebase accepted this web API key.');
    const body = await res.json().catch(() => null);
    const msg = String(body?.error?.message ?? '');
    if (/API key not valid|API_KEY_INVALID/i.test(msg)) return failed('Firebase rejected this web API key.');
    if (/CONFIGURATION_NOT_FOUND/i.test(msg)) return unchecked('The key was accepted, but Authentication isn’t turned on in this Firebase project yet.');
    return failed(`Firebase returned an error${msg ? `: ${msg}` : ` (${res.status})`}.`);
  },
  cloudinary: (v) => {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(v.VITE_CLOUDINARY_CLOUD_NAME)) return failed('Check the cloud name: letters, numbers, - and _ only.');
    return probe('Cloudinary', `https://api.cloudinary.com/v1_1/${v.VITE_CLOUDINARY_CLOUD_NAME}/usage`, {
      headers: { Authorization: basic(v.CLOUDINARY_API_KEY, v.CLOUDINARY_API_SECRET) },
    });
  },
  google_analytics: (v) =>
    /^G-[A-Z0-9]{4,}$/.test(v.VITE_GA_MEASUREMENT_ID)
      ? unchecked('The measurement ID looks right. Visits show in Google Analytics after you publish.')
      : failed('The measurement ID should look like G-XXXXXXXXXX.'),
  google_maps: (v) =>
    /^AIza[0-9A-Za-z_-]{35}$/.test(v.VITE_GOOGLE_MAPS_API_KEY)
      ? unchecked('The key looks right. Browser keys are limited to your domains, so they can only be checked on your site.')
      : failed('A Google Maps API key starts with AIza and is 39 characters long.'),
};

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const id = typeof body?.connector === 'string' ? body.connector : '';
  const def = connectorById(id);
  const test = TESTS[id];
  if (!def || !test) {
    return NextResponse.json({ status: 'unchecked', message: 'This service has no automatic test.' } satisfies Result);
  }

  const raw = body?.values && typeof body.values === 'object' ? (body.values as Record<string, unknown>) : {};
  const values: Values = {};
  for (const f of def.fields) {
    const v = raw[f.key];
    if (typeof v === 'string' && v.trim()) values[f.key] = v.trim().slice(0, 4000);
  }
  const missing = def.fields.filter((f) => f.required && !values[f.key]);
  if (missing.length) {
    return NextResponse.json(
      failed(`Enter ${missing.map((f) => f.label.toLowerCase()).join(', ')} to test. Saved secret keys are never sent back to the browser, so type them again to test.`),
    );
  }

  return NextResponse.json(await test(values));
}
