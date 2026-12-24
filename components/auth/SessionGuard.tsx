'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { authClient } from '@/lib/auth/browser';
import { authEnabled, isPublicPath } from '@/lib/auth/config';
import { currentVisit, leaveVisit } from '@/lib/auth/visit';

const CHECK_EVERY_MS = 15_000;
// Whose account this tab shows, kept from page to page. Another tab can switch this browser to a customer's
// account, or back (lib/auth/visit.ts).
let person: string | null = null;

/** The sign-in (session) id inside an access token, or null. */
function sessionIdOf(accessToken: string | undefined) {
  try {
    const payload = accessToken?.split('.')[1];
    if (!payload) return null;
    const bytes = Uint8Array.from(atob(payload.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes)) as { session_id?: unknown };
    return typeof claims.session_id === 'string' ? claims.session_id : null;
  } catch {
    return null;
  }
}

/**
 * Keeps an open Lumen tab honest: if this account signs in on another device, or an admin
 * suspends it, this tab goes to the login page with the reason (the server blocks it anyway).
 */
export default function SessionGuard() {
  const pathname = usePathname();

  useEffect(() => {
    if (!authEnabled) return;
    if (isPublicPath(pathname || '/')) {
      person = null;
      return;
    }
    const sb = authClient();
    if (!sb) return;
    let stopped = false;
    // The sign-in this tab is using. The server only shows these pages to the account's signed-in device.
    let mine: string | null = null;
    sb.auth.getSession().then(({ data }) => {
      person = person ?? data.session?.user.id ?? null;
      mine = mine ?? sessionIdOf(data.session?.access_token);
    });

    const check = async () => {
      if (stopped || document.visibilityState === 'hidden') return;
      const { data: session } = await sb.auth.getSession();
      if (!session.session) {
        if (currentVisit()) leaveVisit();
        return;
      }
      const sid = sessionIdOf(session.session.access_token);
      const { data, error } = await sb.rpc('session_state');
      if (stopped) return;
      // A visit to a customer's account that is over: back to the admin's own
      if (currentVisit() && (error ? /jwt|session|auth/i.test(error.message) : data && !(data as { active: boolean }).active)) {
        stopped = true;
        return leaveVisit();
      }
      if (!error && (data as { active?: boolean } | null)?.active && person && session.session.user.id !== person) {
        // What is on screen belongs to the other account; working on with it would mix the two
        stopped = true;
        window.location.href = '/';
        return;
      }
      let reason: string | null = null;
      if (error) {
        reason = /jwt|session|auth/i.test(error.message) ? 'other_device' : null;
      } else if (data) {
        const s = data as { status: string; active: boolean; must_change_password?: boolean };
        if (s.status === 'pending' || s.status === 'suspended' || s.status === 'rejected') reason = s.status;
        else if (!s.active) {
          // A newer sign-in from another tab of this browser can still be finishing (or waiting on the
          // "signed in on another device" question). Signing it out from here would cancel it.
          if (sid && mine && sid !== mine) return;
          reason = 'other_device';
        } else {
          if (sid) mine = sid;
          if (s.must_change_password) {
            // A temporary password from an admin: choose their own first (they stay signed in)
            stopped = true;
            const next = window.location.pathname + window.location.search;
            window.location.href = `/login?mode=update&reason=temp_password${next !== '/' ? `&next=${encodeURIComponent(next)}` : ''}`;
            return;
          }
        }
      }
      if (!reason) return;
      stopped = true;
      await sb.auth.signOut({ scope: 'local' }).catch(() => {});
      const next = window.location.pathname + window.location.search;
      window.location.href = `/login?reason=${reason}${next !== '/' ? `&next=${encodeURIComponent(next)}` : ''}`;
    };

    const timer = setInterval(check, CHECK_EVERY_MS);
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [pathname]);

  return null;
}
