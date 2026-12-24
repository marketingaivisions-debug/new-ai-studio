import { NextRequest, NextResponse } from 'next/server';
import { aiAuthForRequest } from '@/lib/auth/server';
import { visitIdOf } from '@/lib/auth/visit-server';

export const dynamic = 'force-dynamic';

/** In a visit, the page asks here about the admin's own AI: the browser itself is signed in to the customer's account */
export async function POST(request: NextRequest) {
  if (!visitIdOf(request)) return NextResponse.json({ error: 'Only during a visit.' }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  const sb = aiAuthForRequest(request)!;
  const email = typeof body.args?.p_email === 'string' ? body.args.p_email : null;
  if (body.name !== 'my_ai_access' && body.name !== 'verify_ai_account') return NextResponse.json({ error: 'Unknown request.' }, { status: 400 });
  const { data, error } = body.name === 'my_ai_access' ? await sb.rpc('my_ai_access') : await sb.rpc('verify_ai_account', { p_email: email });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data }, { headers: { 'Cache-Control': 'no-store' } });
}
