import { NextRequest, NextResponse } from 'next/server';
import { LUMEN_AUTH_KEY, LUMEN_AUTH_URL, authEnabled } from '@/lib/auth/config';
import { clientOn, park, setSignIn, setVisitCookie, visitIdOf } from '@/lib/auth/visit-server';

export const dynamic = 'force-dynamic';

/**
 * "Switch to account": signs this browser in to a customer's account for one visit and puts the admin's own
 * sign-in aside. The lumen-admin function and the database decide whether this admin may.
 */
export async function POST(request: NextRequest) {
  const no = (error: string, status: number) => NextResponse.json({ error }, { status });
  if (!authEnabled) return no('Sign-in is off, so there are no accounts to open.', 400);
  if (visitIdOf(request)) return no('You are already in an account. Go back to admin first.', 409);
  const body = await request.json().catch(() => ({}));
  if (typeof body.userId !== 'string') return no('Choose a user first.', 400);

  // Renewed first, so the admin's own sign-in outlasts the visit (it runs their AI meanwhile)
  const own = request.cookies.getAll().filter((c) => c.name.startsWith('sb-'));
  const renewed = new Map();
  const { data, error } = await clientOn(own, renewed).auth.refreshSession();
  if (error || !data.session) return no('Your session has ended. Sign in again.', 401);
  const mine = [...own.filter((c) => !renewed.has(c.name)), ...renewed.values()];
  const refuse = (message: string, status: number) => {
    const res = no(message, status);
    setSignIn(request, res, mine);
    return res;
  };

  const answer = await fetch(`${LUMEN_AUTH_URL}/functions/v1/lumen-admin`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${data.session.access_token}`, apikey: LUMEN_AUTH_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'open_account', user_id: body.userId }),
  }).catch(() => null);
  const opened = await answer?.json().catch(() => null);
  if (!answer?.ok || !opened?.session) return refuse(opened?.error || 'The account could not be opened. Try again.', answer && answer.status < 500 ? answer.status : 502);

  const theirs = new Map();
  const visitor = clientOn([], theirs);
  const signedIn = await visitor.auth.setSession(opened.session);
  if (signedIn.error || !theirs.size) {
    await visitor.rpc('guest_leave');
    return refuse('The account could not be opened. Try again.', 502);
  }

  const res = NextResponse.json({ ok: true });
  park(request, res, mine);
  setSignIn(request, res, [...theirs.values()]);
  setVisitCookie(request, res, { id: opened.visit.id, email: opened.visit.email, name: opened.visit.name ?? null, until: opened.visit.expires_at });
  return res;
}
