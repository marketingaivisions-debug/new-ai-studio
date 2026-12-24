import { NextRequest, NextResponse } from 'next/server';
import { authForRequest } from '@/lib/auth/server';
import { dropGuestPreviews } from '@/lib/preview/guest-previews';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ends the admin's guest visit (recorded in the audit log by the database) and removes its previews. */
export async function POST(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return NextResponse.json({ error: 'Sign-in is off.' }, { status: 400 });
  const body = await request.json().catch(() => null);
  const visit = typeof body?.visit === 'string' && UUID.test(body.visit) ? body.visit : null;
  if (!visit) return NextResponse.json({ error: 'Unknown visit' }, { status: 400 });
  // Someone else's visit is left as it is by the database, and its previews must be too
  const { data: mine } = await sb.rpc('guest_current');
  const { error } = await sb.rpc('guest_end', { p_visit: visit });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (mine?.id === visit) dropGuestPreviews(visit);
  return NextResponse.json({ ok: true });
}
