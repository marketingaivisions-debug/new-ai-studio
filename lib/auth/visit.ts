/**
 * "Switch to account": a Super Admin works inside a customer's account with full access, to fix a problem
 * (supabase/migrations/20261224150000_switch_to_account.sql).
 *
 * The admin gets a sign-in of their own to that account; the customer stays signed in on their device. The
 * admin's own sign-in waits in cookies the page can't read, until they go back. Two things stay the admin's own
 * during a visit: the AI that builds (each person uses their own AI plan, so never the customer's), and the
 * preview the app is built in (so the customer's open preview isn't replaced). The database writes every change
 * to the audit log under the admin's name.
 */

/** Readable by the page, only to show the bar: { id, email, name, until }. Nothing is decided by it. */
export const VISIT_COOKIE = 'ai_studio_visit';
/** The admin's own sign-in cookies during a visit, with this in front of their names */
export const PARKED = 'visit-admin.';
/** Set by middleware.ts from the database's answer, and removed from anything a browser sends: the visit's id */
export const VISIT_HEADER = 'x-ai-studio-visit';
export const LEAVE_PATH = '/auth/leave-visit';

export interface Visit {
  id: string;
  email: string;
  name: string | null;
  /** When it ends by itself (ISO time) */
  until: string;
}

export function readVisit(value: string | undefined | null): Visit | null {
  try {
    const v = JSON.parse(value || 'null');
    return v && typeof v.id === 'string' && typeof v.email === 'string' && typeof v.until === 'string' ? v : null;
  } catch {
    return null;
  }
}

/** The visit this browser is in, or null. In the browser only. */
export function currentVisit(): Visit | null {
  if (typeof document === 'undefined') return null;
  const raw = document.cookie.split('; ').find((c) => c.startsWith(`${VISIT_COOKIE}=`));
  if (!raw) return null;
  try {
    return readVisit(decodeURIComponent(raw.slice(VISIT_COOKIE.length + 1)));
  } catch {
    return null;
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Something went wrong. Try again.');
  return data as T;
}

/** Opens the customer's account and goes to its home page. Answers only when that didn't work. */
export async function switchToAccount(userId: string): Promise<string> {
  try {
    await post('/api/visit/start', { userId });
  } catch (e) {
    return (e as Error).message;
  }
  window.location.href = '/projects';
  return new Promise(() => {});
}

export const addVisitTime = () => post<{ until: string }>('/api/visit/extend', {});

export function leaveVisit() {
  window.location.href = LEAVE_PATH;
}

/** Asks the database about the AI of whoever builds: in a visit that is the admin, not the customer. */
export async function aiRpc(sb: { rpc: (name: string, args?: any) => PromiseLike<{ data: any; error: any }> }, name: 'my_ai_access' | 'verify_ai_account', args?: Record<string, unknown>): Promise<{ data: any; error: any }> {
  if (!currentVisit()) return sb.rpc(name, args);
  try {
    return { data: (await post<{ data: unknown }>('/api/visit/ai', { name, args })).data, error: null };
  } catch (error) {
    return { data: null, error };
  }
}
