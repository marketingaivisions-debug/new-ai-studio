import { NextRequest, NextResponse } from 'next/server';
import { authEnabled } from '@/lib/auth/config';
import { VISIT_COOKIE } from '@/lib/auth/visit';
import { clientOn, park, parkedCookies, setSignIn, setVisitCookie } from '@/lib/auth/visit-server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';

export const dynamic = 'force-dynamic';

/** Relative, as in app/auth/callback/route.ts: behind a proxy the server doesn't know its public address */
const go = (path: string) => new NextResponse(null, { status: 307, headers: { Location: path, 'Cache-Control': 'no-store' } });

/** "Back to admin", and where a visit that is over sends the browser: ends it and gives the admin's own sign-in back */
export async function GET(request: NextRequest) {
  const own = parkedCookies(request);
  if (!authEnabled || !own.length) {
    const res = go('/');
    if (request.cookies.has(VISIT_COOKIE)) setVisitCookie(request, res, null);
    return res;
  }

  const visitor = clientOn(request.cookies.getAll().filter((c) => c.name.startsWith('sb-')));
  const { data: state } = await visitor.rpc('session_state');
  const visit = (state as { visit?: { id?: string } } | null)?.visit?.id;
  if (visit) {
    const { error } = await visitor.rpc('guest_leave');
    // Not ended means not over: it would go on without anyone in it until its time is up
    if (error) console.error('[leave-visit]', error.message);
    await sandboxManager.terminate(`visit:${visit}`).catch(() => {});
  }

  const renewed = new Map();
  const { data } = await clientOn(own, renewed).auth.refreshSession();
  const res = go(data.session ? `/admin?tab=users${visit ? '' : '&visit=ended'}` : '/login?reason=expired');
  setSignIn(request, res, data.session ? [...own.filter((c) => !renewed.has(c.name)), ...renewed.values()] : []);
  park(request, res, []);
  setVisitCookie(request, res, null);
  return res;
}
