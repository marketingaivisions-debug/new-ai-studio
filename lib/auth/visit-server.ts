import { createServerClient } from '@supabase/ssr';
import type { NextRequest, NextResponse } from 'next/server';
import { LUMEN_AUTH_KEY, LUMEN_AUTH_URL } from './config';
import { PARKED, VISIT_COOKIE, VISIT_HEADER, type Visit } from './visit';

type Cookie = { name: string; value: string; options?: Record<string, unknown> };

/** The open visit this request is made in, as middleware.ts confirmed it with the database */
export const visitIdOf = (request: Request) => request.headers.get(VISIT_HEADER) || null;

/** Whose preview a request works in: a visit has one of its own, so the customer's isn't replaced */
export const previewOwner = (request: Request, userId: string) => {
  const visit = visitIdOf(request);
  return visit ? `visit:${visit}` : userId;
};

export const parkedCookies = (request: NextRequest) =>
  request.cookies.getAll().filter((c) => c.name.startsWith(PARKED)).map((c) => ({ name: c.name.slice(PARKED.length), value: c.value }));

/** A client on the given sign-in cookies; `changed` collects the ones it renews or removes */
export function clientOn(cookies: { name: string; value: string }[], changed: Map<string, Cookie> = new Map()) {
  return createServerClient(LUMEN_AUTH_URL, LUMEN_AUTH_KEY, {
    cookies: {
      getAll: () => [...cookies.filter((c) => !changed.has(c.name)), ...changed.values()].filter((c) => c.value),
      setAll: (list) => list.forEach((c) => changed.set(c.name, c)),
    },
  });
}

const secure = (request: NextRequest) => (request.headers.get('x-forwarded-proto') || request.nextUrl.protocol).startsWith('https');
const YEAR = 60 * 60 * 24 * 400;

/** Puts the browser's sign-in to exactly these cookies */
export function setSignIn(request: NextRequest, response: NextResponse, cookies: Cookie[]) {
  const keep = new Set(cookies.filter((c) => c.value).map((c) => c.name));
  for (const c of request.cookies.getAll()) if (c.name.startsWith('sb-') && !keep.has(c.name)) response.cookies.set(c.name, '', { path: '/', maxAge: 0 });
  for (const c of cookies) if (c.value) response.cookies.set(c.name, c.value, { path: '/', sameSite: 'lax', maxAge: YEAR, ...c.options });
}

/** Keeps the admin's own sign-in out of the page's reach until they go back */
export function park(request: NextRequest, response: NextResponse, cookies: Cookie[]) {
  const keep = new Set(cookies.filter((c) => c.value).map((c) => PARKED + c.name));
  for (const c of request.cookies.getAll()) if (c.name.startsWith(PARKED) && !keep.has(c.name)) response.cookies.set(c.name, '', { path: '/', maxAge: 0 });
  for (const c of cookies) if (c.value) response.cookies.set(PARKED + c.name, c.value, { path: '/', sameSite: 'lax', httpOnly: true, secure: secure(request), maxAge: YEAR });
}

export function setVisitCookie(request: NextRequest, response: NextResponse, visit: Visit | null) {
  response.cookies.set(VISIT_COOKIE, visit ? JSON.stringify(visit) : '', { path: '/', sameSite: 'lax', secure: secure(request), maxAge: visit ? YEAR : 0 });
}
