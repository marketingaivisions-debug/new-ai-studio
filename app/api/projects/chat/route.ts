import { NextRequest, NextResponse } from 'next/server';
import { authForRequest } from '@/lib/auth/server';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The chat is kept to its last messages, and each one to a sensible length */
const MAX_MESSAGES = 300;
const MAX_TEXT = 20_000;
const MAX_BYTES = 1_500_000;
const TYPES = new Set(['user', 'ai', 'system', 'file-update', 'command', 'error']);
/** Before the database has the chat column (supabase/migrations/20261222100000_project_chat.sql) */
const NO_COLUMN = /column .*chat|chat.* does not exist|schema cache/i;

type Saved = { type: string; content: string; at: string; meta?: Record<string, unknown> };

const strings = (v: unknown, max: number, each = 300) =>
  Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, max).map((x: string) => x.slice(0, each)) : undefined;

/** Only what the chat shows again later: no pictures, code or scraped pages */
function clean(raw: unknown): Saved[] {
  if (!Array.isArray(raw)) return [];
  const out: Saved[] = [];
  for (const m of raw.slice(-MAX_MESSAGES)) {
    if (!m || typeof m !== 'object') continue;
    const { type, content, at, meta } = m as Record<string, any>;
    if (!TYPES.has(type) || typeof content !== 'string') continue;
    const keep: Record<string, unknown> = {};
    if (meta && typeof meta === 'object') {
      const files = strings(meta.appliedFiles, 60);
      if (files?.length) keep.appliedFiles = files;
      if (meta.isEdit === true) keep.isEdit = true;
      const suggestions = strings(meta.suggestions, 6);
      if (suggestions?.length) keep.suggestions = suggestions;
      if (typeof meta.published === 'string') keep.published = meta.published.slice(0, 300);
      if (typeof meta.answered === 'string') keep.answered = meta.answered.slice(0, 2000);
      if (meta.question && typeof meta.question === 'object' && typeof meta.question.text === 'string') {
        keep.question = { text: meta.question.text.slice(0, 2000), options: strings(meta.question.options, 8) ?? [] };
      }
      if (typeof meta.pictures === 'number' && meta.pictures > 0) keep.pictures = Math.min(8, meta.pictures);
    }
    out.push({ type, content: content.slice(0, MAX_TEXT), at: typeof at === 'string' ? at.slice(0, 40) : new Date().toISOString(), ...(Object.keys(keep).length ? { meta: keep } : {}) });
  }
  // Too big as a whole: the oldest messages go first
  while (out.length > 1 && JSON.stringify(out).length > MAX_BYTES) out.shift();
  return out;
}

async function signedIn(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return null;
  const { data } = await sb.auth.getUser();
  return data.user ? sb : null;
}

/** The saved chat of one of the person's projects (the database only shows them their own) */
export async function GET(request: NextRequest) {
  const sb = await signedIn(request);
  if (!sb) return NextResponse.json({ chat: [] }, { status: 401 });
  const id = request.nextUrl.searchParams.get('id') || '';
  if (!UUID.test(id)) return NextResponse.json({ error: 'Unknown project' }, { status: 400 });
  const { data, error } = await sb.from('projects').select('chat').eq('id', id).maybeSingle();
  if (error) {
    if (NO_COLUMN.test(error.message)) return NextResponse.json({ chat: [], stored: false });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ chat: Array.isArray(data?.chat) ? data!.chat : [], stored: true });
}

/** Keeps the project's chat as it is now */
export async function POST(request: NextRequest) {
  const sb = await signedIn(request);
  if (!sb) return NextResponse.json({ error: 'Sign in again to save the chat.' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const id = typeof body.projectId === 'string' && UUID.test(body.projectId) ? body.projectId : null;
  if (!id) return NextResponse.json({ error: 'Unknown project' }, { status: 400 });
  const chat = clean(body.chat);
  const { data, error } = await sb.from('projects').update({ chat }).eq('id', id).select('id').maybeSingle();
  if (error) {
    // The database doesn't have the column yet: the chat just isn't kept, nothing else breaks
    if (NO_COLUMN.test(error.message)) return NextResponse.json({ saved: false, reason: 'not-ready' });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: 'This project was not found.' }, { status: 404 });
  return NextResponse.json({ saved: true, messages: chat.length });
}
