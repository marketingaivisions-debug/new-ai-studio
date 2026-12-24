/**
 * Lumen Cloud: Supabase connection for the apps users build.
 *
 * The browser keeps the user's Supabase connection (project URL, anon/publishable key,
 * and optionally a personal access token) and sends it on /api/* calls in headers.
 * Nothing is stored server-side. The access token is only used to call Supabase's
 * Management API for that same project (run SQL, list tables, count users).
 */

import { brand } from '@/config/brand';
export const SUPABASE_HEADERS = {
  url: 'x-supabase-url',
  anonKey: 'x-supabase-anon-key',
  accessToken: 'x-supabase-access-token',
} as const;

export interface SupabaseContext {
  url: string; // https://<ref>.supabase.co
  ref: string;
  anonKey: string;
  accessToken?: string;
}

const URL_RE = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/;
const MGMT_API = 'https://api.supabase.com/v1';

function cleanHeader(v: string | null, max = 2000) {
  const s = v?.trim();
  if (!s || s.length > max || /\s/.test(s)) return undefined;
  return s;
}

/** Parses and validates the Supabase connection a request carries. Returns null when not connected. */
export function getSupabaseContext(request: Request): SupabaseContext | null {
  const url = cleanHeader(request.headers.get(SUPABASE_HEADERS.url), 200);
  const anonKey = cleanHeader(request.headers.get(SUPABASE_HEADERS.anonKey));
  if (!url || !anonKey) return null;
  const m = url.match(URL_RE);
  if (!m) return null;
  return {
    url: `https://${m[1]}.supabase.co`,
    ref: m[1],
    anonKey,
    accessToken: cleanHeader(request.headers.get(SUPABASE_HEADERS.accessToken), 500),
  };
}

export function isValidSupabaseUrl(url: string) {
  return URL_RE.test(url.trim());
}

/** Public auth settings for the project; also proves the URL + anon key pair is valid. */
export async function getAuthSettings(ctx: SupabaseContext) {
  let res: Response;
  try {
    res = await fetch(`${ctx.url}/auth/v1/settings`, {
      headers: { apikey: ctx.anonKey },
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
    });
  } catch {
    throw new SupabaseError('Could not reach that Supabase project. Check the project URL (and that the project is not paused).', 502);
  }
  if (!res.ok) throw new SupabaseError(res.status === 401 ? 'Supabase rejected the anon key' : `Supabase returned ${res.status}`, res.status);
  return (await res.json()) as {
    disable_signup?: boolean;
    mailer_autoconfirm?: boolean;
    external?: Record<string, boolean>;
  };
}

export class SupabaseError extends Error {
  constructor(message: string, public status = 500) {
    super(message);
  }
}

/** Runs SQL on the project through the Management API (requires the personal access token). */
export async function runSql<T = Record<string, unknown>>(ctx: SupabaseContext, query: string): Promise<T[]> {
  if (!ctx.accessToken) throw new SupabaseError(`Add a Supabase access token under More, Cloud, Advanced settings to run SQL from ${brand.shortName}`, 400);
  let res: Response;
  try {
    res = await fetch(`${MGMT_API}/projects/${ctx.ref}/database/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctx.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(60_000),
      cache: 'no-store',
    });
  } catch {
    throw new SupabaseError('Could not reach the Supabase Management API', 502);
  }
  const text = await res.text();
  if (!res.ok) {
    let message = text;
    try {
      const j = JSON.parse(text);
      message = j.message || j.error || text;
    } catch {}
    if (res.status === 401) message = 'Supabase rejected the access token';
    throw new SupabaseError(String(message).slice(0, 1000), res.status);
  }
  try {
    const data = JSON.parse(text);
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export interface TableInfo {
  name: string;
  rls: boolean;
  rows: number;
  columns: { name: string; type: string; nullable: boolean }[];
}

/** Public-schema tables with their columns, RLS flag and approximate row counts. */
export async function listTables(ctx: SupabaseContext): Promise<TableInfo[]> {
  const rows = await runSql<{
    table_name: string;
    rls: boolean;
    est_rows: number;
    columns: { name: string; type: string; nullable: boolean }[] | null;
  }>(
    ctx,
    `select c.relname as table_name,
            c.relrowsecurity as rls,
            greatest(c.reltuples, 0)::bigint as est_rows,
            (select json_agg(json_build_object('name', a.column_name, 'type', a.data_type, 'nullable', a.is_nullable = 'YES') order by a.ordinal_position)
               from information_schema.columns a
              where a.table_schema = 'public' and a.table_name = c.relname) as columns
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
      order by c.relname`
  );
  return rows.map((r) => ({ name: r.table_name, rls: !!r.rls, rows: Number(r.est_rows) || 0, columns: r.columns || [] }));
}

export async function countAuthUsers(ctx: SupabaseContext): Promise<number> {
  const rows = await runSql<{ users: number }>(ctx, 'select count(*)::int as users from auth.users');
  return rows[0]?.users ?? 0;
}

/** Extra system-prompt section that teaches the model to build on the connected Supabase project. */
export function supabaseSystemPrompt(ctx: SupabaseContext, tables: TableInfo[] | null) {
  const schema =
    tables && tables.length
      ? tables
          .map((t) => `- ${t.name}(${t.columns.map((c) => `${c.name} ${c.type}${c.nullable ? '' : ' not null'}`).join(', ')})${t.rls ? ' [RLS on]' : ' [RLS OFF]'}`)
          .join('\n')
      : tables
        ? '(no tables yet)'
        : '(unknown: no access token, so the schema cannot be read. Assume only tables you create in this conversation exist.)';

  return `

LUMEN CLOUD - SUPABASE BACKEND IS CONNECTED:
This app has a real Supabase backend (Postgres database + Auth). Use it whenever the request needs
saved data, user accounts, login, profiles, or anything that must persist.

Client:
- A ready client exists at src/lib/supabase.js: \`import { supabase } from './lib/supabase'\` (adjust the relative path).
- NEVER create, overwrite or output src/lib/supabase.js, and never hardcode Supabase URLs or keys.
- @supabase/supabase-js is already installed. Do not add other backend/database libraries.

Database:
- Current public schema:
${schema}
- To create or change tables, output SQL inside a <migration name="short_snake_case_name"> ... </migration> block
  (outside any <file> block). ${brand.shortName} runs it on the project. Write idempotent SQL: "create table if not exists",
  "add column if not exists", "drop policy if exists" before "create policy".
- ALWAYS enable Row Level Security on every new table and add policies. For per-user data add
  "user_id uuid references auth.users(id) on delete cascade default auth.uid()" and policies using auth.uid() = user_id.
  For public read-only data, add a select policy "using (true)".
- Use supabase.from('table').select/insert/update/delete. Handle { data, error } and show errors in the UI.

Auth:
- Email + password: supabase.auth.signUp({ email, password }), supabase.auth.signInWithPassword(...),
  supabase.auth.signOut(), supabase.auth.getSession(), supabase.auth.onAuthStateChange(...).
- Keep the session in React state via onAuthStateChange and protect pages that need a user.
- After signUp, if data.session is null the project requires email confirmation: show "Check your email to confirm".
- Store extra profile fields in a public "profiles" table keyed by the auth user id, not in auth.users.
`;
}
