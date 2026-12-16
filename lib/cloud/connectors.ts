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
    name: 'Any webhook',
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
  {
    id: 'razorpay',
    name: 'Razorpay',
    category: 'Payments',
    description: 'Take payments in India with Razorpay Checkout.',
    docsUrl: 'https://dashboard.razorpay.com/app/website-app-settings/api-keys',
    fields: [
      { key: 'VITE_RAZORPAY_KEY_ID', label: 'Key ID', kind: 'public', required: true, placeholder: 'rzp_live_… or rzp_test_…' },
      { key: 'RAZORPAY_KEY_SECRET', label: 'Key secret', kind: 'secret', required: true },
      { key: 'RAZORPAY_WEBHOOK_SECRET', label: 'Webhook secret', kind: 'secret', placeholder: 'optional' },
    ],
    guide:
      'Create orders in a serverless function (api/create-order.js) with the "razorpay" npm package: new Razorpay({ key_id: process.env.VITE_RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET }).orders.create({ amount, currency: "INR" }). Open Checkout in the browser with import.meta.env.VITE_RAZORPAY_KEY_ID and the order id, then verify the payment signature in another function with RAZORPAY_KEY_SECRET. Never use the secret in src/.',
  },
  {
    id: 'sendgrid',
    name: 'SendGrid',
    category: 'Email',
    description: 'Send transactional emails with Twilio SendGrid.',
    docsUrl: 'https://app.sendgrid.com/settings/api_keys',
    fields: [
      { key: 'SENDGRID_API_KEY', label: 'API key', kind: 'secret', required: true, placeholder: 'SG.…' },
      { key: 'SENDGRID_FROM_EMAIL', label: 'Send from', kind: 'config', required: true, placeholder: 'hello@yourdomain.com', help: 'Must be a verified sender in SendGrid.' },
    ],
    guide:
      'Send email from a serverless function: fetch("https://api.sendgrid.com/v3/mail/send", { method: "POST", headers: { Authorization: `Bearer ${process.env.SENDGRID_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ personalizations: [{ to: [{ email: to }] }], from: { email: process.env.SENDGRID_FROM_EMAIL }, subject, content: [{ type: "text/html", value: html }] }) }).',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    category: 'AI',
    description: 'Use Gemini models from the app’s server functions.',
    docsUrl: 'https://aistudio.google.com/app/apikey',
    fields: [{ key: 'GEMINI_API_KEY', label: 'API key', kind: 'secret', required: true, placeholder: 'AIza…' }],
    guide:
      'Call Gemini only from a serverless function: fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent", { method: "POST", headers: { "x-goog-api-key": process.env.GEMINI_API_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ contents }) }). The browser never sees the key.',
  },
  {
    id: 'groq',
    name: 'Groq',
    category: 'AI',
    description: 'Fast open-model inference from the app’s server functions.',
    docsUrl: 'https://console.groq.com/keys',
    fields: [{ key: 'GROQ_API_KEY', label: 'API key', kind: 'secret', required: true, placeholder: 'gsk_…' }],
    guide:
      'Call Groq only from a serverless function with its OpenAI-compatible API: fetch("https://api.groq.com/openai/v1/chat/completions", { method: "POST", headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ model, messages }) }).',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    category: 'AI',
    description: 'Use DeepSeek models from the app’s server functions.',
    docsUrl: 'https://platform.deepseek.com/api_keys',
    fields: [{ key: 'DEEPSEEK_API_KEY', label: 'API key', kind: 'secret', required: true, placeholder: 'sk-…' }],
    guide:
      'Call DeepSeek only from a serverless function with its OpenAI-compatible API: fetch("https://api.deepseek.com/chat/completions", { method: "POST", headers: { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ model: "deepseek-chat", messages }) }).',
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp Cloud API',
    category: 'Messaging',
    description: 'Send WhatsApp messages from your business number through Meta.',
    docsUrl: 'https://developers.facebook.com/docs/whatsapp/cloud-api/get-started',
    fields: [
      { key: 'WHATSAPP_ACCESS_TOKEN', label: 'Access token', kind: 'secret', required: true, placeholder: 'EAA…' },
      { key: 'WHATSAPP_PHONE_NUMBER_ID', label: 'Phone number ID', kind: 'config', required: true, placeholder: '1234567890' },
    ],
    guide:
      'Send messages from a serverless function: fetch(`https://graph.facebook.com/v21.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, { method: "POST", headers: { Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body } }) }).',
  },
  {
    id: 'telegram',
    name: 'Telegram',
    category: 'Messaging',
    description: 'Send messages through your Telegram bot, for example alerts on new orders.',
    docsUrl: 'https://core.telegram.org/bots/tutorial#obtain-your-bot-token',
    fields: [
      { key: 'TELEGRAM_BOT_TOKEN', label: 'Bot token', kind: 'secret', required: true, placeholder: '123456:ABC-…' },
      { key: 'TELEGRAM_CHAT_ID', label: 'Chat ID', kind: 'config', placeholder: 'optional, for example -1001234567890' },
    ],
    guide:
      'Send messages from a serverless function: fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text }) }).',
  },
  {
    id: 'make',
    name: 'Make.com',
    category: 'Automation',
    description: 'Send events to a Make scenario and automate anything from there.',
    docsUrl: 'https://www.make.com/en/help/tools/webhooks',
    fields: [{ key: 'MAKE_WEBHOOK_URL', label: 'Webhook URL', kind: 'secret', required: true, placeholder: 'https://hook.eu1.make.com/…' }],
    guide: 'Forward events from a serverless function: fetch(process.env.MAKE_WEBHOOK_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(event) }).',
  },
  {
    id: 'zapier',
    name: 'Zapier',
    category: 'Automation',
    description: 'Trigger a Zap with a webhook when something happens in the app.',
    docsUrl: 'https://zapier.com/apps/webhook/integrations',
    fields: [{ key: 'ZAPIER_WEBHOOK_URL', label: 'Catch hook URL', kind: 'secret', required: true, placeholder: 'https://hooks.zapier.com/hooks/catch/…' }],
    guide: 'Forward events from a serverless function: fetch(process.env.ZAPIER_WEBHOOK_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(event) }).',
  },
  {
    id: 'n8n',
    name: 'n8n',
    category: 'Automation',
    description: 'Start an n8n workflow with a webhook.',
    docsUrl: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/',
    fields: [{ key: 'N8N_WEBHOOK_URL', label: 'Webhook URL', kind: 'secret', required: true, placeholder: 'https://your-n8n.example.com/webhook/…' }],
    guide: 'Forward events from a serverless function: fetch(process.env.N8N_WEBHOOK_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(event) }).',
  },
  {
    id: 'supabase',
    name: 'Supabase',
    category: 'Data',
    description: 'Use your own Supabase project for data, sign-in and storage.',
    docsUrl: 'https://supabase.com/dashboard/project/_/settings/api',
    fields: [
      { key: 'VITE_SUPABASE_URL', label: 'Project URL', kind: 'public', required: true, placeholder: 'https://xxxx.supabase.co' },
      { key: 'VITE_SUPABASE_ANON_KEY', label: 'Publishable (anon) key', kind: 'public', required: true, placeholder: 'sb_publishable_… or eyJ…' },
      { key: 'SUPABASE_SERVICE_ROLE_KEY', label: 'Secret (service role) key', kind: 'secret', placeholder: 'optional, server functions only' },
    ],
    guide:
      'In the browser use the "@supabase/supabase-js" client with import.meta.env.VITE_SUPABASE_URL and import.meta.env.VITE_SUPABASE_ANON_KEY, relying on row level security. Use process.env.SUPABASE_SERVICE_ROLE_KEY only inside api/ functions when admin access is required, never in src/.',
  },
  {
    id: 'firebase',
    name: 'Firebase',
    category: 'Data',
    description: 'Use Firebase for sign-in, Firestore data and storage.',
    docsUrl: 'https://console.firebase.google.com/',
    fields: [
      { key: 'VITE_FIREBASE_API_KEY', label: 'Web API key', kind: 'public', required: true, placeholder: 'AIza…' },
      { key: 'VITE_FIREBASE_AUTH_DOMAIN', label: 'Auth domain', kind: 'public', required: true, placeholder: 'your-app.firebaseapp.com' },
      { key: 'VITE_FIREBASE_PROJECT_ID', label: 'Project ID', kind: 'public', required: true, placeholder: 'your-app' },
      { key: 'VITE_FIREBASE_APP_ID', label: 'App ID', kind: 'public', required: true, placeholder: '1:1234:web:abcd' },
      { key: 'FIREBASE_SERVICE_ACCOUNT', label: 'Service account JSON', kind: 'secret', placeholder: 'optional, server functions only' },
    ],
    guide:
      'Initialize the "firebase" npm package in src/ with the VITE_FIREBASE_* values from import.meta.env and protect data with Firebase security rules. Use process.env.FIREBASE_SERVICE_ACCOUNT (JSON) with "firebase-admin" only inside api/ functions.',
  },
  {
    id: 'cloudinary',
    name: 'Cloudinary',
    category: 'Data',
    description: 'Upload, store and transform images and videos.',
    docsUrl: 'https://console.cloudinary.com/settings/api-keys',
    fields: [
      { key: 'VITE_CLOUDINARY_CLOUD_NAME', label: 'Cloud name', kind: 'public', required: true, placeholder: 'your-cloud' },
      { key: 'CLOUDINARY_API_KEY', label: 'API key', kind: 'config', required: true, placeholder: '123456789012345' },
      { key: 'CLOUDINARY_API_SECRET', label: 'API secret', kind: 'secret', required: true },
    ],
    guide:
      'Sign uploads in a serverless function with the "cloudinary" npm package (cloud_name: process.env.VITE_CLOUDINARY_CLOUD_NAME, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET) and return the signature to the browser. Build delivery URLs in src/ from import.meta.env.VITE_CLOUDINARY_CLOUD_NAME.',
  },
];

/** How each category is labelled and ordered under More, Connectors */
export const CATEGORY_LABELS: Record<ConnectorDef['category'], string> = {
  Payments: 'Payments',
  Email: 'Email',
  AI: 'AI',
  Messaging: 'Messaging',
  Automation: 'Automation',
  Data: 'Database and storage',
  Analytics: 'Analytics',
  Maps: 'Maps',
  Custom: 'Custom',
};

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
  const lines = rows.map((r) => {
    const def = connectorById(r.connector);
    const keys = r.keys.join(', ');
    if (!def) {
      return `- Custom API with environment variables: ${keys}. Names starting with VITE_ are available in the browser via import.meta.env; all others only in serverless functions via process.env.`;
    }
    return `- ${def.name} (${keys}): ${def.guide}`;
  });
  return `

SERVER FUNCTIONS (only when something must not run in the visitor's browser, such as a call that needs a secret key)
This app is published on a host that runs serverless functions. Put server code in the "api" folder at the project's root (path "api/<name>.js", not inside src/) as Node.js functions:
  export default async function handler(req, res) { ... res.status(200).json(...) }
The browser calls them with fetch("/api/<name>"). Read secrets only with process.env inside api/ files, never in src/. Packages they import are installed by themselves.
The live preview runs only the Vite app, so api/ functions start working after the app is published; show a friendly message if a call to /api fails in the preview.
Browser-safe values start with VITE_ and are read with import.meta.env.VITE_… in src/.
Services and secrets the owner saved for this app:
${lines.length ? lines.join('\n') : '- None yet. If the request needs one, write the code with a fitting name and tell the user to add it in AI Studio under More, Cloud, Secrets (or connect the service under More, Connectors).'}
Do not invent other keys or put real secret values in code.
`;
}
