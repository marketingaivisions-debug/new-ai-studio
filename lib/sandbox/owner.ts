import { brand } from '@/config/brand';
import { createHash } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { authForRequest } from '@/lib/auth/server';
import { previewOwner, visitIdOf } from '@/lib/auth/visit-server';
import { SandboxLimitError } from './sandbox-manager';

/** Sign-in is off (a copy on someone's own computer): there is only one person, so one sandbox. */
export const LOCAL_OWNER = 'local';

export type SandboxOwner = { ok: true; owner: string } | { ok: false; status: number; error: string };

const SIGNED_OUT: SandboxOwner = { ok: false, status: 401, error: `Sign in to ${brand.shortName} to continue.` };

// Asking the sign-in service who is calling takes a round trip, so requests from the same browser
// session reuse the answer briefly. The key is a hash of that session's own sign-in cookies, so one
// person's answer can never be handed to another.
const FRESH_MS = 30_000;
const shared = globalThis as typeof globalThis & { __aiStudioSandboxOwners?: Map<string, { owner: string; at: number }> };
const recent = (shared.__aiStudioSandboxOwners ??= new Map());

/**
 * Whose sandbox this request may use: the signed-in person's own, by their user id as the sign-in service
 * confirms it (`sb.auth.getUser()`, as planHomeForRequest does). Nothing the browser says about a sandbox
 * (an id, a URL) decides whose sandbox is used.
 */
export async function sandboxOwnerForRequest(request: NextRequest): Promise<SandboxOwner> {
  const sb = authForRequest(request);
  if (!sb) return { ok: true, owner: LOCAL_OWNER };
  // An admin inside a customer's account (middleware.ts checked the visit) has a preview of their own there
  if (visitIdOf(request)) return { ok: true, owner: previewOwner(request, '') };

  const session = request.cookies
    .getAll()
    .filter((c) => c.name.startsWith('sb-'))
    .map((c) => `${c.name}=${c.value}`)
    .sort()
    .join(';');
  if (!session) return SIGNED_OUT;
  const key = createHash('sha256').update(session).digest('base64url');
  const hit = recent.get(key);
  if (hit && Date.now() - hit.at < FRESH_MS) return { ok: true, owner: hit.owner };

  const { data, error } = await sb.auth.getUser();
  if (error || !data.user?.id) return SIGNED_OUT;
  if (recent.size > 1000) recent.clear();
  recent.set(key, { owner: data.user.id, at: Date.now() });
  return { ok: true, owner: data.user.id };
}

/** The answer for a request whose person could not be confirmed. */
export function ownerDenied(who: { status: number; error: string }) {
  return NextResponse.json({ success: false, error: who.error, reason: 'signed_out' }, { status: who.status });
}

/**
 * Logs and answers a failure to make a new sandbox. A full server is an expected answer, not a crash, so
 * it is logged as one line.
 */
export function sandboxCreateFailed(error: unknown, route: string) {
  if (error instanceof SandboxLimitError) {
    console.warn(`[${route}] ${error.message}`);
    return NextResponse.json({ success: false, error: error.message, reason: error.reason }, { status: error.status });
  }
  console.error(`[${route}] Error:`, error);
  return NextResponse.json(
    {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to create sandbox',
      details: error instanceof Error ? error.stack : undefined,
    },
    { status: 500 }
  );
}
