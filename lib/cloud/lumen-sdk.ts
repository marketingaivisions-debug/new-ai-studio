/**
 * Studio Cloud for built apps: the small client library written into each app (src/lib/lumen.js)
 * and the instructions that tell the AI how to use it.
 */

import { brand } from '@/config/brand';
export const LUMEN_SDK_PATH = 'src/lib/lumen.js';
export const APP_KEY = /^lk_[A-Za-z0-9]{32}$/;

export interface AllowedAction {
  tool_slug: string;
  toolkit: string;
  access: 'anyone' | 'signed_in' | 'admins';
  fixed_args: Record<string, unknown>;
  description?: string | null;
  input_schema?: any;
}

/** What the app's owner has turned on (More: Cloud and Payments) */
export interface AppFeatures {
  payments: boolean;
  email: boolean;
  signups: boolean;
  guests: boolean;
  minPassword: number;
  buckets: { name: string; public: boolean }[];
}

/** The features as the builder sent them, with nothing in them but what belongs there */
export function cleanFeatures(raw: any): AppFeatures {
  const f = raw && typeof raw === 'object' ? raw : {};
  return {
    payments: f.payments === true,
    email: f.email !== false,
    signups: f.signups !== false,
    guests: f.guests === true,
    minPassword: Number.isInteger(f.minPassword) && f.minPassword >= 8 && f.minPassword <= 64 ? f.minPassword : 8,
    buckets: (Array.isArray(f.buckets) ? f.buckets : [])
      .filter((b: any) => typeof b?.name === 'string' && /^[a-z0-9-]{3,63}$/.test(b.name))
      .slice(0, 20)
      .map((b: any) => ({ name: b.name, public: b.public === true })),
  };
}

/** The library's source. `url` is the lumen-app function; `key` is the app's public key. */
export function lumenSdkSource(url: string, key: string) {
  if (!APP_KEY.test(key)) throw new Error('Invalid app key');
  return `// Studio Cloud: this app's backend (database, sign-in, files, payments, connected apps).
// Written by ${brand.shortName}. Do not edit; import from it instead.
const API = ${JSON.stringify(url)};
const KEY = ${JSON.stringify(key)};
const TOKEN = 'lumen.session.' + KEY.slice(3, 11);
const listeners = new Set();
let current;

const token = () => { try { return localStorage.getItem(TOKEN); } catch { return null; } };
function setSession(t, user) {
  try { t ? localStorage.setItem(TOKEN, t) : localStorage.removeItem(TOKEN); } catch {}
  current = user || null;
  listeners.forEach((fn) => { try { fn(current); } catch {} });
}

async function call(action, payload = {}) {
  const t = token();
  const res = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-lumen-app': KEY, ...(t ? { Authorization: 'Bearer ' + t } : {}) },
    body: JSON.stringify({ action, ...payload }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (body.code === 'session_expired') setSession(null);
    const err = new Error(body.error || 'Request failed (' + res.status + ')');
    err.code = body.code;
    err.status = res.status;
    throw err;
  }
  return body;
}

/** db.collection('tasks').list({ where: { done: false }, order: '-created_at', limit: 50, mine: true }) */
export const db = {
  collection(name) {
    return {
      list: (opts = {}) => call('db.list', { collection: name, ...opts }).then((r) => r.items),
      get: (id) => call('db.get', { collection: name, id }).then((r) => r.item),
      insert: (data) => call('db.insert', { collection: name, data }).then((r) => r.item),
      update: (id, data) => call('db.update', { collection: name, id, data }).then((r) => r.item),
      delete: (id) => call('db.delete', { collection: name, id }).then(() => true),
    };
  },
};

export const auth = {
  async signUp({ email, password, name }) {
    const r = await call('auth.signUp', { email, password, name });
    setSession(r.token, r.user);
    return r.user;
  },
  async signIn({ email, password }) {
    const r = await call('auth.signIn', { email, password });
    setSession(r.token, r.user);
    return r.user;
  },
  /** Goes on without an account, if the app's owner allows guests. A guest who signs up later keeps what they made. */
  async guest() {
    const r = await call('auth.guest');
    if (r.token) setSession(r.token, r.user);
    return r.user;
  },
  async signOut() {
    try { await call('auth.signOut'); } finally { setSession(null); }
  },
  /** The signed-in visitor ({ id, email, name, isAdmin, isGuest }) or null. */
  async getUser() {
    if (current !== undefined) return current;
    if (!token()) return (current = null);
    try { current = (await call('auth.me')).user; } catch { current = null; }
    return current;
  },
  /** Calls fn(user) now and whenever someone signs in or out. Returns an unsubscribe function. */
  onChange(fn) {
    listeners.add(fn);
    auth.getUser().then(fn);
    return () => listeners.delete(fn);
  },
};

export const files = {
  /**
   * Uploads a File (images, PDF, text, CSV, audio, video; 5 MB max). Needs a signed-in visitor.
   * Returns { url, path, private }. In a private bucket the url works for an hour: keep the path and ask for a new link.
   */
  async upload(file, { bucket } = {}) {
    const base64 = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1] || '');
      r.onerror = () => reject(r.error);
      r.readAsDataURL(file);
    });
    return call('files.upload', { name: file.name, type: file.type, base64, bucket });
  },
  /** A fresh link to a private file, for the visitor who uploaded it and for app admins. Returns { url }. */
  link: (path) => call('files.link', { path }),
};

/** The owner's products, and paying for them on Stripe's or Razorpay's own page. */
export const payments = {
  /** [{ id, name, description, image, price, currency }]. Empty until the owner sets up payments. */
  products: () => call('payments.products').then((r) => r.products),
  /**
   * Opens the payment page for one product. Call it right in the click handler.
   * The visitor comes back to returnTo, a page of this app (this page when left out).
   */
  async checkout(productId, { quantity = 1, email, returnTo } = {}) {
    // A payment page doesn't open inside another page, such as the preview in ${brand.shortName}: there it gets its own tab
    const inside = window.self !== window.top;
    const tab = inside ? window.open('', '_blank') : null;
    try {
      if (inside && !tab) throw new Error('Allow pop-ups to open the payment page.');
      const back = new URL(returnTo || location.pathname + location.hash, location.href).href;
      const { order, url } = await call('payments.checkout', { product: productId, quantity, email, returnUrl: back });
      (tab || window).location.href = url;
      return order;
    } catch (e) {
      if (tab) tab.close();
      throw e;
    }
  },
  /**
   * What became of the payment when a visitor comes back from the payment page:
   * { id, status: 'paid' | 'pending' | 'failed' | 'expired' | 'cancelled', product, quantity, amount, currency }.
   * Null on any other visit.
   */
  async result() {
    const q = new URLSearchParams(location.search);
    const order = q.get('studio_order');
    if (!order) return null;
    if (q.get('studio_payment') === 'cancelled') return { id: order, status: 'cancelled' };
    // The provider may need a few seconds to confirm
    for (let tries = 0; ; tries++) {
      const r = await call('payments.status', { order });
      if (r.order.status !== 'pending' || tries === 4) return r.order;
      await new Promise((again) => setTimeout(again, 2000));
    }
  },
};

/** Runs an action on an app the owner connected (allowed in ${brand.shortName}: More, Connectors). Returns { successful, data, error }. */
export const integrations = {
  run: (tool, args = {}) => call('integrations.run', { tool, args }),
};

export default { db, auth, files, payments, integrations };
`;
}

function describeInputs(schema: any, fixed: Record<string, unknown>) {
  const props = schema?.properties && typeof schema.properties === 'object' ? schema.properties : {};
  const required: string[] = Array.isArray(schema?.required) ? schema.required : [];
  const lines = Object.entries(props)
    .filter(([k]) => !(k in fixed))
    .slice(0, 15)
    .map(([k, v]: [string, any]) => {
      const type = v?.type ? String(v.type) : 'any';
      const desc = typeof v?.description === 'string' ? ` - ${v.description.replace(/\s+/g, ' ').slice(0, 120)}` : '';
      return `      ${k} (${type}${required.includes(k) ? ', required' : ''})${desc}`;
    });
  return lines.length ? lines.join('\n') : '      (no inputs)';
}

function signInNotes(f: AppFeatures) {
  const notes: string[] = [];
  if (!f.email) notes.push("The owner turned email sign-in OFF: signUp and signIn are refused. If the request needs accounts, tell the user to turn it on (More, Cloud, Users, Auth settings).");
  else if (!f.signups) notes.push('The owner turned new accounts OFF: only people they add can sign in. Show a sign-in form without a sign-up link.');
  notes.push(
    f.guests
      ? "Guests are allowed: await auth.guest() lets a visitor go on without an account, so private_ data and uploads work for them too (user.isGuest is true). If they sign up later they keep everything."
      : 'Guests are off, so auth.guest() is refused. If people should use private_ data without an account, tell the user to allow guests (More, Cloud, Users, Auth settings).'
  );
  return notes.map((n) => `  ${n}`).join('\n');
}

function fileNotes(f: AppFeatures) {
  const list = f.buckets.map((b) => `"${b.name}" (${b.public ? 'public' : 'private'})`).join(', ');
  const some = f.buckets.find((b) => !b.public)?.name;
  return `  Buckets the owner added: ${list || 'none (they can add some under More, Cloud, Storage)'}. Use one with files.upload(file, { bucket: '${some ?? 'name'}' }); never name a bucket that isn't listed.
  Files in a private bucket have no lasting link: save the path, and get a link that works for an hour with const { url } = await files.link(path). Only the person who uploaded the file and app admins can.`;
}

/** Instructions for the AI when the app has a Studio Cloud backend. */
export function lumenCloudSystemPrompt(actions: AllowedAction[], features: AppFeatures = cleanFeatures(null)) {
  const actionText = actions.length
    ? actions
        .map((a) => {
          const fixed = Object.keys(a.fixed_args || {});
          return `  - ${a.tool_slug} (${a.toolkit}; ${a.access === 'anyone' ? 'anyone can run it' : a.access === 'admins' ? 'app admins only' : 'signed-in visitors only'})${
            a.description ? `: ${a.description.replace(/\s+/g, ' ').slice(0, 200)}` : ''
          }\n    inputs:\n${describeInputs(a.input_schema, a.fixed_args || {})}${fixed.length ? `\n    already set by the owner (do not ask for these): ${fixed.join(', ')}` : ''}`;
        })
        .join('\n')
    : '  (none yet)';

  return `

STUDIO CLOUD (this app's backend; use it whenever the app needs to save data, sign people in, store files or take payments)
The file ${LUMEN_SDK_PATH} already exists. NEVER create, rewrite or edit it. Import from it:
  import { db, auth, files, payments, integrations } from './lib/lumen'   (adjust the relative path; from src/components use '../lib/lumen')
"More" below is the area of ${brand.shortName} where the app's owner manages these things.

Database (JSON records in named collections; no SQL, no migrations, no setup):
  const tasks = db.collection('tasks');
  await tasks.list({ where: { done: false }, order: '-created_at', limit: 50 })   // where = exact matches on top-level fields; order: 'created_at' | '-created_at' | 'updated_at' | '-updated_at'; limit max 100; offset for paging; mine: true = only the signed-in visitor's own
  await tasks.get(id); await tasks.insert({ title: 'x', done: false }); await tasks.update(id, { done: true }); await tasks.delete(id)
  Every record comes back with id, created_at, updated_at and created_by (the visitor who made it, or null). Sort or filter further in JavaScript.

Access rules come from the collection NAME (pick names on purpose):
  - plain names (e.g. "comments", "posts", "votes"): anyone can read and add; only the signed-in author can edit or delete their own.
  - "private_..." (e.g. "private_notes", "private_tasks"): visitors must sign in; each sees and changes only their own records.
  - "inbox_..." (e.g. "inbox_contact", "inbox_orders", "inbox_waitlist"): anyone can add; nobody can read them in the app except app admins. Use for contact forms, orders, sign-up lists and anything with other people's personal details.
  - "admin_..." (e.g. "admin_products", "admin_menu", "admin_posts"): anyone can read; only app admins add, edit or delete. Use for content the owner manages.
  App admins are visitors the owner marked as admin (More, Cloud, Users). If the app needs an admin page, gate it on (await auth.getUser())?.isAdmin and tell the user to sign up in the app and then mark themselves admin there.

Sign-in (email and password, accounts belong to this app only):
  await auth.signUp({ email, password, name }); await auth.signIn({ email, password }); await auth.signOut();
  const user = await auth.getUser();   // { id, email, name, isAdmin, isGuest } or null
  useEffect(() => auth.onChange(setUser), [])   // stays in sync; returns an unsubscribe
  Passwords need ${features.minPassword}+ characters. Nobody gets an email to confirm an address or to reset a password: don't build pages for that. The owner can set a new password for someone (More, Cloud, Users).
${signInNotes(features)}

Files (signed-in visitors and guests only; images, PDF, text, CSV, audio, video; 5 MB each):
  const { url } = await files.upload(fileFromInput)   // url is a public link; save it in a record
${fileNotes(features)}

Payments (the visitor pays on Stripe's or Razorpay's own page; the owner manages keys, products and prices under More, Payments):
  const products = await payments.products();   // [{ id, name, description, image, price, currency }]; price is a normal number: new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(price)
  onClick={() => payments.checkout(product.id, { quantity: 1, returnTo: '/thanks' }).catch((e) => setError(e.message))}   // call it directly in the click handler; leave returnTo out to come back to the same page
  const order = await payments.result();   // on the page people come back to: { status: 'paid' | 'pending' | 'failed' | 'expired' | 'cancelled', product, quantity, amount, currency }, or null on a normal visit. Say thank you only for 'paid'.
  Products and prices always come from payments.products(); never write them into the code, ask for card details or build another checkout.
${features.payments ? '' : '  Payments are NOT set up yet, so products() answers an empty list: build the page with a friendly empty state and tell the user to add their key and products under More, Payments.\n'}
Visits, form messages and a support chat come with ${brand.shortName} (More: Analytics and Chat Widgets). If the user asks for visitor statistics or a chat between visitors and the owner, point them there instead of building it.

Every call throws an Error with a friendly message (err.message) and err.code (e.g. 'sign_in_required'). Show err.message to the person; show loading states; never assume data exists.
Do NOT use Supabase, Firebase, localStorage-as-database or a custom server for these needs, and do not invent other methods.

Connected apps the owner allowed (run with integrations.run(TOOL, inputs); returns { successful, data, error }):
${actionText}
${actions.length ? '  Only use the actions listed above. ' : '  '}If the request needs another service (e.g. send email, post to Slack, add to Google Sheets), build the UI and tell the user to connect that app and allow the action under More, Connectors; do not call actions that are not listed.
`;
}
