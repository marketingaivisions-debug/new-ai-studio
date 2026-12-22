// Lumen's own sign-in (accounts for people using Lumen), backed by Supabase Auth.
// This is separate from the "Database and auth" Cloud feature, which connects the user's
// own Supabase project to the apps they build.
//
// Set both values in .env.local to turn sign-in on. Leave them out and Lumen stays open
// without a login, as before.
//
// Rules enforced by the database (see the Supabase project's functions):
//   - new accounts wait for an admin to approve them
//   - one device at a time per account
//   - roles: customer, super_admin, support_admin, finance_admin

export const LUMEN_AUTH_URL = process.env.NEXT_PUBLIC_LUMEN_AUTH_URL || '';
export const LUMEN_AUTH_KEY = process.env.NEXT_PUBLIC_LUMEN_AUTH_KEY || '';

export const authEnabled = !!(LUMEN_AUTH_URL && LUMEN_AUTH_KEY);

// What the sign-up email contains, so the "check your email" screen asks for the right thing.
// Supabase's built-in emails only have a confirmation link, and that is all a project can send
// until it has its own email sender (custom SMTP). The branded email in
// supabase/templates/confirmation.html also shows a code. Set this to "1" once that email is
// the one being sent, and the screen asks for the code. Leave it unset while emails only have a link.
export const emailCodeEnabled = process.env.NEXT_PUBLIC_LUMEN_EMAIL_CODE === '1';

export type LumenRole = 'customer' | 'super_admin' | 'support_admin' | 'finance_admin';
export type LumenStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export const ROLE_LABEL: Record<LumenRole, string> = {
  customer: 'Customer',
  super_admin: 'Super Admin',
  support_admin: 'Support Admin',
  finance_admin: 'Finance Admin',
};

/** Why someone was sent back to the login page (shown as a message there). */
export type SignedOutReason = 'other_device' | 'pending' | 'suspended' | 'rejected' | 'expired' | 'signed_out';

/** Pages and files anyone can open without signing in. */
export function isPublicPath(pathname: string) {
  return (
    pathname === '/login' ||
    pathname === '/signup' ||
    pathname === '/terms' ||
    pathname === '/privacy' ||
    pathname.startsWith('/auth/') ||
    // App previews: their long random address is the key, and the page runs locked away from AI Studio
    /^\/preview\/pv[0-9a-f]{30}(\/|$)/.test(pathname) ||
    pathname.startsWith('/_next/') ||
    pathname === '/favicon.ico' ||
    /\.(png|jpe?g|gif|svg|webp|ico|woff2?|ttf|css|js|map|txt)$/.test(pathname)
  );
}

/** Only allow redirects back into Lumen itself (never to another site, never to the auth pages). */
export function safeNext(next: string | null | undefined) {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  if (/^\/(login|signup|auth\/)/.test(next)) return '/';
  return next;
}

// "Remember me": a long-lived preference cookie plus a cookie that disappears when the browser closes.
export const REMEMBER_COOKIE = 'lumen_remember';
export const ALIVE_COOKIE = 'lumen_alive';
