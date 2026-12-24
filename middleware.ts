import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import {
  ALIVE_COOKIE,
  LUMEN_AUTH_KEY,
  LUMEN_AUTH_URL,
  REMEMBER_COOKIE,
  authEnabled,
  isPublicPath,
  type SignedOutReason,
} from '@/lib/auth/config';
import { LEAVE_PATH, PARKED, VISIT_COOKIE, VISIT_HEADER } from '@/lib/auth/visit';

/**
 * Lumen sign-in guard (runs on the server for every page and API request).
 * A request is let through only when:
 *   - the session is valid,
 *   - the account is approved by an admin,
 *   - this session is the account's one active device (signing in elsewhere ends this one),
 *   - and, for /admin, the account has an admin role.
 * Otherwise pages go to /login with the reason, and APIs answer 401/403.
 */

type SessionState = { status: string; role: string | null; active: boolean; must_change_password?: boolean; visit?: { id: string } };

// Short cache of good answers so busy pages don't ask the database on every request.
// Bad answers are never cached, so a sign-out or suspension takes effect within seconds.
const okCache = new Map<string, { state: SessionState; at: number }>();
const CACHE_MS = 10_000;

export async function middleware(request: NextRequest) {
  // Only this file says that a request belongs to a visit ("Switch to account", lib/auth/visit.ts)
  request.headers.delete(VISIT_HEADER);
  if (!authEnabled) return NextResponse.next({ request });

  const { pathname, search } = request.nextUrl;
  if (isPublicPath(pathname)) return NextResponse.next({ request });

  let response = NextResponse.next({ request });
  const supabase = createServerClient(LUMEN_AUTH_URL, LUMEN_AUTH_KEY, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookies) => {
        cookies.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookies.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const deny = (reason: SignedOutReason | null, status = 401) => {
    const isApi = pathname.startsWith('/api/');
    // A visit to a customer's account that is over: back to the admin's own sign-in, which is still here
    if (request.cookies.has(VISIT_COOKIE) && request.cookies.getAll().some((c) => c.name.startsWith(PARKED))) {
      return isApi
        ? NextResponse.json({ success: false, error: 'Your visit to this account has ended.', reason: 'visit_ended' }, { status })
        : NextResponse.redirect(new URL(LEAVE_PATH, request.url));
    }
    const res = isApi
      ? NextResponse.json(
          { success: false, error: reason === 'other_device' ? 'Signed out: your account signed in on another device.' : 'Sign in to AI Studio to continue.', reason },
          { status },
        )
      : (() => {
          const login = new URL('/login', request.url);
          if (reason) login.searchParams.set('reason', reason);
          if (pathname !== '/') login.searchParams.set('next', pathname + search);
          return NextResponse.redirect(login);
        })();
    // Drop this browser's session cookies so the login page starts clean
    if (reason) {
      for (const c of request.cookies.getAll()) {
        if (c.name.startsWith('sb-')) res.cookies.delete(c.name);
      }
    }
    return res;
  };

  // "Remember me" was off and the browser has been closed since: treat as signed out
  if (request.cookies.get(REMEMBER_COOKIE)?.value === '0' && !request.cookies.get(ALIVE_COOKIE)) {
    return deny('expired');
  }

  const { data } = await supabase.auth.getClaims(); // verifies the session token
  const claims = data?.claims as { sub?: string; session_id?: string } | undefined;
  if (!claims?.sub || !claims.session_id) return deny(null);

  let state: SessionState | null = null;
  const hit = okCache.get(claims.session_id);
  if (hit && Date.now() - hit.at < CACHE_MS) state = hit.state;
  if (!state) {
    const { data: s, error } = await supabase.rpc('session_state');
    if (error || !s) return deny('expired');
    state = s as SessionState;
    // Not cached while a temporary password is waiting to be changed, so the change takes effect at once
    if (state.status === 'approved' && state.active && !state.must_change_password) {
      if (okCache.size > 500) okCache.clear();
      okCache.set(claims.session_id, { state, at: Date.now() });
    } else {
      okCache.delete(claims.session_id);
    }
  }

  if (state.status === 'pending' || state.status === 'suspended' || state.status === 'rejected') {
    return deny(state.status as SignedOutReason, 403);
  }
  if (state.status !== 'approved') return deny('expired');
  if (!state.active) return deny('other_device');

  // Signed in with a temporary password from an admin: they choose their own before anything else.
  // They stay signed in (the password page needs the session), so this keeps the refreshed cookies.
  if (state.must_change_password) {
    const res = pathname.startsWith('/api/')
      ? NextResponse.json(
          { success: false, error: 'Choose your own password first: you signed in with a temporary password.', reason: 'temp_password' },
          { status: 403 },
        )
      : (() => {
          const url = new URL('/login', request.url);
          url.searchParams.set('mode', 'update');
          url.searchParams.set('reason', 'temp_password');
          if (pathname !== '/') url.searchParams.set('next', pathname + search);
          return NextResponse.redirect(url);
        })();
    response.cookies.getAll().forEach((c) => res.cookies.set(c));
    return res;
  }

  // The admin panel and its data are for admins only: customers are sent home, and their requests refused
  if (!state.role || state.role === 'customer') {
    if (/^\/admin(\/|$)/.test(pathname)) return NextResponse.redirect(new URL('/', request.url));
    if (/^\/api\/admin\//.test(pathname) || pathname === '/api/visit/start') {
      return NextResponse.json({ success: false, error: 'Only admins can do this.', reason: 'not_admin' }, { status: 403 });
    }
  }

  if (state.visit) {
    // The routes read this to use the admin's own AI and a preview of their own
    request.headers.set(VISIT_HEADER, state.visit.id);
    const res = NextResponse.next({ request });
    response.cookies.getAll().forEach((c) => res.cookies.set(c));
    return res;
  }
  if (request.cookies.has(VISIT_COOKIE)) {
    // Signed in as somebody else since: nothing of an old visit stays behind
    for (const c of request.cookies.getAll()) if (c.name === VISIT_COOKIE || c.name.startsWith(PARKED)) response.cookies.delete(c.name);
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
