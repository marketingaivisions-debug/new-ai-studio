import { NextRequest, NextResponse } from 'next/server';
import { authForRequest } from '@/lib/auth/server';
import { VISIT_COOKIE, readVisit } from '@/lib/auth/visit';
import { clientOn, park, parkedCookies, setVisitCookie, visitIdOf } from '@/lib/auth/visit-server';

export const dynamic = 'force-dynamic';

/** Adds time to the open visit, and renews the admin's own waiting sign-in so it lasts as long */
export async function POST(request: NextRequest) {
  const visit = readVisit(request.cookies.get(VISIT_COOKIE)?.value);
  if (!visitIdOf(request) || !visit) return NextResponse.json({ error: 'This visit has ended.' }, { status: 403 });

  const own = parkedCookies(request);
  const renewed = new Map();
  const admin = await clientOn(own, renewed).auth.refreshSession();
  const { data, error } = admin.error ? { data: null, error: admin.error } : await authForRequest(request)!.rpc('guest_extend');
  const res = error
    ? NextResponse.json({ error: 'Time could not be added. Try again.' }, { status: 403 })
    : NextResponse.json({ until: data.expires_at });
  if (renewed.size) park(request, res, [...own.filter((c) => !renewed.has(c.name)), ...renewed.values()]);
  if (!error) setVisitCookie(request, res, { ...visit, until: data.expires_at });
  return res;
}
