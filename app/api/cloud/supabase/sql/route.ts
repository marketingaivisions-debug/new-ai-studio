import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseContext, runSql, SupabaseError } from '@/lib/cloud/supabase';

export const dynamic = 'force-dynamic';

/**
 * Runs SQL on the user's own Supabase project (their access token, their project).
 * Used for the AI's <migration> blocks and the SQL box under More, Cloud, Advanced settings.
 */
export async function POST(request: NextRequest) {
  const ctx = getSupabaseContext(request);
  if (!ctx) {
    return NextResponse.json({ success: false, error: 'Supabase is not connected' }, { status: 400 });
  }

  let query = '';
  try {
    ({ query } = await request.json());
  } catch {}
  if (typeof query !== 'string' || !query.trim()) {
    return NextResponse.json({ success: false, error: 'query is required' }, { status: 400 });
  }
  if (query.length > 200_000) {
    return NextResponse.json({ success: false, error: 'SQL is too long' }, { status: 413 });
  }

  try {
    const rows = await runSql(ctx, query);
    return NextResponse.json({ success: true, rows: rows.slice(0, 200), rowCount: rows.length });
  } catch (e) {
    const status = e instanceof SupabaseError ? e.status : 500;
    return NextResponse.json(
      { success: false, error: e instanceof Error ? e.message : 'SQL failed' },
      { status: status >= 400 && status < 600 ? status : 500 }
    );
  }
}
