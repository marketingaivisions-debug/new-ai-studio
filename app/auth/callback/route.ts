import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { LUMEN_AUTH_KEY, LUMEN_AUTH_URL, authEnabled, safeNext } from '@/lib/auth/config';

export const dynamic = 'force-dynamic';

/**
 * A redirect to a page of this site, sent as a relative address (the browser fills in the site).
 * It must not be built from request.nextUrl.origin: behind a proxy, as on Railway, that is the
 * server's own address (https://localhost:3000), and people would be sent to a dead page.
 */
function redirectTo(path: string, params?: Record<string, string>) {
  const query = params && Object.keys(params).length ? `?${new URLSearchParams(params)}` : '';
  return new NextResponse(null, { status: 307, headers: { Location: `${path}${query}` } });
}

/**
 * Where Lumen's email links and Google sign-in land.
 *   flow=signup   -> email verified: back to /login to check approval
 *   flow=recovery -> password reset link: /login?mode=update to choose a new password
 *   flow=oauth    -> Google: back to /login to check approval and the one-device rule
 * The one-time code in the link is traded for a session here; links are single-use and expire.
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const flow = url.searchParams.get('flow') || 'oauth';
  const next = safeNext(url.searchParams.get('next'));
  const code = url.searchParams.get('code');
  const linkError = url.searchParams.get('error_description');

  const toLogin = (message: string) => redirectTo('/login', { error: message });
  // A message from the login page's list (REASONS in app/login/page.tsx)
  const toLoginReason = (reason: 'verified' | 'link_used') => redirectTo('/login', { reason });

  if (!authEnabled) return redirectTo('/');
  if (linkError) {
    // Most often a sign-up link opened a second time: the email is already verified
    if (flow === 'signup' && /expired|invalid/i.test(linkError)) return toLoginReason('link_used');
    return toLogin(/expired|invalid/i.test(linkError) ? 'That link has expired or was already used. Request a new one.' : linkError);
  }
  if (!code) return toLogin('That link is incomplete. Request a new one.');

  const dest: Record<string, string> = {};
  if (flow === 'recovery') {
    dest.mode = 'update';
  } else {
    dest.step = 'claim';
    if (flow === 'signup') dest.verified = '1';
    if (next !== '/') dest.next = next;
  }

  const response = redirectTo('/login', dest);
  const supabase = createServerClient(LUMEN_AUTH_URL, LUMEN_AUTH_KEY, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookies) => cookies.forEach(({ name, value, options }) => response.cookies.set(name, value, options)),
    },
  });

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    // Supabase adds the code to a sign-up link only after it has verified the email. So the email
    // is verified even when this browser can't finish signing in (the link was opened in another
    // browser or on another device): they just sign in.
    if (flow === 'signup') return toLoginReason('verified');
    return toLogin(
      /code verifier|both auth code and code verifier/i.test(error.message)
        ? 'Open the link in the same browser where you requested it, or request a new one.'
        : 'That link has expired or was already used. Request a new one.',
    );
  }
  return response;
}
