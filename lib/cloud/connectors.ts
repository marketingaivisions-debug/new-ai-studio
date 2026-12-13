/**
 * Connectors: services a Lumen-built app can talk to once it's published.
 *
 * Each value is one of:
 * - public: safe in the browser (Vite exposes VITE_* to the app), stored with the site and used in the preview too
 * - config: server-only but not secret (for example an account ID), stored with the site
 * - secret: server-only and secret. Sent straight to the hosting project as an encrypted environment
 *           variable; Lumen keeps only the last 4 characters as a hint. Only /api functions can read it.
 *
 * The same keys are checked again in the lumen-cloud Edge Function (supabase/functions/lumen-cloud).
 */
export type ConnectorFieldKind = 'public' | 'config' | 'secret';

export interface ConnectorField {
  key: string;
  label: string;
  kind: ConnectorFieldKind;
  required?: boolean;
  placeholder?: string;
  help?: string;
}

export interface ConnectorDef {
  id: string;
  name: string;
  category: 'Payments' | 'Email' | 'AI' | 'Messaging' | 'Data' | 'Analytics' | 'Maps' | 'Automation' | 'Custom';
  description: string;
  docsUrl: string;
  fields: ConnectorField[];
  /** How the AI should use it when writing the app */
  guide: string;
}

export const CONNECTORS: ConnectorDef[] = [
  {
    id: 'stripe',
    name: 'Stripe',
    category: 'Payments',
    description: 'Take payments and subscriptions with Stripe Checkout.',
    docsUrl: 'https://dashboard.stripe.com/apikeys',
    fields: [
      { key: 'VITE_STRIPE_PUBLISHABLE_KEY', label: 'Publishable key', kind: 'public', required: true, placeholder: 'pk_live_… or pk_test_…' },
      { key: 'STRIPE_SECRET_KEY', label: 'Secret key', kind: 'secret', required: true, placeholder: 'sk_live_… or sk_test_…' },
      { key: 'STRIPE_WEBHOOK_SECRET', label: 'Webhook signing secret', kind: 'secret', placeholder: 'whsec_… (optional)' },
    ],
    guide:
      'Create Checkout Sessions in a serverless function (api/create-checkout-session.js) using the "stripe" npm package and process.env.STRIPE_SECRET_KEY, then redirect the browser to session.url. Never use the secret key in src/. Verify webhooks in api/stripe-webhook.js with process.env.STRIPE_WEBHOOK_SECRET when it is set.',
  },
  {
    id: 'resend',
    name: 'Resend',
    category: 'Email',
    description: 'Send emails such as contact-form messages and receipts.',
    docsUrl: 'https://resend.com/api-keys',
    fields: [
      { key: 'RESEND_API_KEY', label: 'API key', kind: 'secret', required: true, placeholder: 're_…' },
      { key: 'RESEND_FROM_EMAIL', label: 'Send from', kind: 'config', required: true, placeholder: 'Your Company <hello@yourdomain.com>', help: 'Must use a domain you verified in Resend.' },
    ],
    guide:
      'Send email from a serverless function (for example api/send-email.js) with fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: process.env.RESEND_FROM_EMAIL, to, subject, html }) }). The browser calls /api/send-email; validate input there.',
  },
  {
    id: 'anthropic',
    name: 'Anthropic API',
    category: 'AI',
    description: 'Add AI features to the app, such as chat, summaries or writing help.',
    docsUrl: 'https://console.anthropic.com/settings/keys',
    fields: [{ key: 'ANTHROPIC_API_KEY', label: 'API key', kind: 'secret', required: true, placeholder: 'sk-ant-…' }],
    guide:
      'Call Claude only from a serverless function (for example api/chat.js) using the "@anthropic-ai/sdk" npm package: new Anthropic() reads process.env.ANTHROPIC_API_KEY; use client.messages.create({ model: "claude-opus-5-5", max_tokens: 1024, messages }). The browser calls /api/chat and never sees the key.',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    category: 'AI',
    description: 'Use OpenAI models from the app’s server functions.',
    docsUrl: 'https://platform.openai.com/api-keys',
    fields: [{ key: 'OPENAI_API_KEY', label: 'API key', kind: 'secret', required: true, placeholder: 'sk-…' }],
    guide: 'Call OpenAI only from a serverless function in api/ using process.env.OPENAI_API_KEY. The browser calls that function and never sees the key.',
  },
  {
    id: 'slack',
    name: 'Slack',
    category: 'Messaging',
    description: 'Post messages to a Slack channel, for example on new sign-ups or orders.',
    docsUrl: 'https://api.slack.com/messaging/webhooks',
    fields: [{ key: 'SLACK_WEBHOOK_URL', label: 'Incoming webhook URL', kind: 'secret', required: true, placeholder: 'https://hooks.slack.com/services/…' }],
    guide: 'Post to Slack from a serverless function: fetch(process.env.SLACK_WEBHOOK_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) }).',
  },
  {
    id: 'twilio',
    name: 'Twilio',
    category: 'Messaging',
    description: 'Send SMS or WhatsApp messages.',
    docsUrl: 'https://console.twilio.com/',
    fields: [
      { key: 'TWILIO_ACCOUNT_SID', label: 'Account SID', kind: 'config', required: true, placeholder: 'AC…' },
      { key: 'TWILIO_AUTH_TOKEN', label: 'Auth token', kind: 'secret', required: true },
      { key: 'TWILIO_FROM_NUMBER', label: 'From number', kind: 'config', required: true, placeholder: '+15551234567' },
    ],
    guide:
      'Send messages from a serverless function using the "twilio" npm package: twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN).messages.create({ from: process.env.TWILIO_FROM_NUMBER, to, body }).',
  },
  {
    id: 'airtable',
    name: 'Airtable',
    category: 'Data',
    description: 'Read and write rows in an Airtable base.',
    docsUrl: 'https://airtable.com/create/tokens',
    fields: [
      { key: 'AIRTABLE_API_KEY', label: 'Personal access token', kind: 'secret', required: true, placeholder: 'pat…' },
      { key: 'AIRTABLE_BASE_ID', label: 'Base ID', kind: 'config', required: true, placeholder: 'app…' },
    ],
    guide:
      'Use the Airtable REST API from serverless functions: fetch(`https://api.airtable.com/v0/${process.env.AIRTABLE_BASE_ID}/${encodeURIComponent(table)}`, { headers: { Authorization: `Bearer ${process.env.AIRTABLE_API_KEY}` } }). Expose only the reads and writes the UI needs.',
  },
  {
    id: 'webhook',
    name: 'Zapier, Make or n8n',
    category: 'Automation',
    description: 'Send form submissions or events to a webhook and automate anything from there.',
    docsUrl: 'https://zapier.com/apps/webhook/integrations',
    fields: [{ key: 'AUTOMATION_WEBHOOK_URL', label: 'Webhook URL', kind: 'secret', required: true, placeholder: 'https://hooks.zapier.com/…' }],
    guide: 'Forward events from a serverless function: fetch(process.env.AUTOMATION_WEBHOOK_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(event) }).',
  },
  {
    id: 'google_analytics',
    name: 'Google Analytics',
    category: 'Analytics',
    description: 'Track visits on the published site. AI Studio adds the tag for you when you publish.',
    docsUrl: 'https://analytics.google.com/',
    fields: [{ key: 'VITE_GA_MEASUREMENT_ID', label: 'Measurement ID', kind: 'public', required: true, placeholder: 'G-XXXXXXXXXX' }],
    guide: 'AI Studio injects the Google Analytics tag at publish time. If the app needs custom events, call window.gtag?.("event", name, params).',
  },
  {
    id: 'google_maps',
    name: 'Google Maps',
    category: 'Maps',
    description: 'Show maps and places. Restrict the key to your domains in Google Cloud.',
    docsUrl: 'https://console.cloud.google.com/google/maps-apis/credentials',
    fields: [{ key: 'VITE_GOOGLE_MAPS_API_KEY', label: 'Browser API key', kind: 'public', required: true, placeholder: 'AIza…' }],
    guide: 'Load Google Maps in the browser with import.meta.env.VITE_GOOGLE_MAPS_API_KEY (for example with the "@vis.gl/react-google-maps" package).',
  },
];

/** Custom connector: any API, keys named by the person */
export const CUSTOM_CONNECTOR = {
  id: 'custom',
  name: 'Custom API',
  category: 'Custom' as const,
  description: 'Any other service. Add its keys: names starting with VITE_ are public, everything else stays secret on the server.',
};

export const KEY_NAME = /^[A-Z][A-Z0-9_]{1,63}$/;
export const RESERVED_KEYS = /^(VERCEL|NOW|AWS|LAMBDA|NODE|PATH|HOME|TZ|LANG)(_|$)/;

export const connectorById = (id: string) => CONNECTORS.find((c) => c.id === id);

export interface SiteConnectorRow {
  connector: string;
  public_values: Record<string, string>;
  secret_hints: Record<string, string>;
}

/** Instructions for the AI about the connectors a site has. Values are never included, only names. */
export function connectorsSystemPrompt(rows: { connector: string; keys: string[] }[]): string {
  if (!rows.length) return '';
  const lines = rows.map((r) => {
    const def = connectorById(r.connector);
    const keys = r.keys.join(', ');
    if (!def) {
      return `- Custom API with environment variables: ${keys}. Names starting with VITE_ are available in the browser via import.meta.env; all others only in serverless functions via process.env.`;
    }
    return `- ${def.name} (${keys}): ${def.guide}`;
  });
  return `

CONNECTED SERVICES (Studio Cloud connectors):
This app is published on a host that runs serverless functions. Put server code in the project root "api/" folder as Node.js functions:
  export default async function handler(req, res) { ... res.status(200).json(...) }
The browser calls them with fetch("/api/<name>"). Read secrets only with process.env inside api/ files, never in src/. Add any npm packages the functions need to package.json dependencies.
Browser-safe values start with VITE_ and are read with import.meta.env.VITE_… in src/.
The live preview runs only the Vite app, so api/ functions start working after the app is published; show a friendly message if a call to /api fails in the preview.
${lines.join('\n')}
Do not invent keys or put real secret values in code.
`;
}
