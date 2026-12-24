import { brand } from '@/config/brand';
import { NextRequest, NextResponse } from 'next/server';
import { authForRequest } from '@/lib/auth/server';
import {
  ENCRYPTION_ENV,
  checkApiKey,
  decryptKey,
  encryptKey,
  encryptionState,
  keyHint,
  looksLikeApiKey,
  serverKeySet,
} from '@/lib/ai/workspace-key';

export const dynamic = 'force-dynamic';

/**
 * The workspace AI key, for Admin → AI setup.
 * GET: its status. POST { action: 'connect', key } checks the key with Anthropic, encrypts it here and
 * saves only the ciphertext; POST { action: 'test' } checks the saved key again. DELETE removes it.
 * Connecting, testing and removing need a Super Admin (settings.manage); the database checks it again.
 * The key, encrypted or not, is never sent back to the browser.
 */

type DbStatus = {
  connected: boolean;
  hint: string | null;
  added_by: string | null;
  added_at: string | null;
  checked_at: string | null;
  check_ok: boolean | null;
  members: number;
  builds_month: number;
  at_limit: number;
  /** Only for Super Admins; never passed on */
  ciphertext?: string;
};

type SupabaseClient = NonNullable<ReturnType<typeof authForRequest>>;

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ success: false, error, ...extra }, { status });

const UNREADABLE = `This server can't read the saved key: it was saved by a server with a different ${ENCRYPTION_ENV}. Use the same value everywhere ${brand.shortName} runs, or connect the key again here.`;

/** Why this server can't encrypt or read the key yet, or null when it can. */
function encryptionProblem(): string | null {
  const state = encryptionState();
  if (state === 'ready') return null;
  return state === 'too_short'
    ? `${ENCRYPTION_ENV} on this server is too short. Use a value of at least 32 characters (the steps on this card make one).`
    : `Add ${ENCRYPTION_ENV} to this server's settings first (see the steps on this card).`;
}

async function readStatus(sb: SupabaseClient) {
  const { data, error } = await sb.rpc('admin_workspace_ai_status');
  if (error || !data) return { error: error?.message || 'Could not read the workspace AI key.' };
  const { ciphertext, ...status } = data as DbStatus;
  const encryption = encryptionState();
  return {
    status: {
      ...status,
      encryption,
      encryptionEnv: ENCRYPTION_ENV,
      // null when it can't be judged: no key, no secret on this server yet, or this admin can't see the encrypted key
      readable: ciphertext && encryption === 'ready' ? decryptKey(ciphertext) !== null : null,
      // The server's own key: people who aren't allowed to use the workspace key can still build with it
      serverKey: serverKeySet(),
    },
    ciphertext,
  };
}

async function respond(sb: SupabaseClient) {
  const r = await readStatus(sb);
  if ('error' in r) return fail(403, r.error!);
  return NextResponse.json({ success: true, ...r.status });
}

export async function GET(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return fail(404, 'Sign-in is turned off on this server.');
  return respond(sb);
}

export async function POST(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return fail(404, 'Sign-in is turned off on this server.');
  const body = (await request.json().catch(() => null)) as { action?: string; key?: unknown } | null;

  // Ask before the key goes anywhere, so nobody else can use this server to try out keys
  const { data: superAdmin } = await sb.rpc('has_permission', { p_permission: 'settings.manage' });
  if (superAdmin !== true) return fail(403, 'Only a Super Admin can change the workspace AI key.');

  if (body?.action === 'connect') {
    const apiKey = typeof body.key === 'string' ? body.key.trim() : '';
    if (!looksLikeApiKey(apiKey)) return fail(400, "That doesn't look like an Anthropic API key. It starts with sk-ant-.");
    const problem = encryptionProblem();
    if (problem) return fail(409, problem);
    const check = await checkApiKey(apiKey);
    if (!check.ok) return fail(400, check.error);
    const { error } = await sb.rpc('admin_set_workspace_ai_key', { p_ciphertext: encryptKey(apiKey), p_hint: keyHint(apiKey) });
    if (error) return fail(400, error.message);
    return respond(sb);
  }

  if (body?.action === 'test') {
    const r = await readStatus(sb);
    if ('error' in r) return fail(403, r.error!);
    if (!r.ciphertext) return fail(404, 'No workspace AI key is connected.', r.status);
    const problem = encryptionProblem();
    if (problem) return fail(409, problem, r.status);
    const apiKey = decryptKey(r.ciphertext);
    if (!apiKey) return fail(409, UNREADABLE, r.status);
    const check = await checkApiKey(apiKey);
    await sb.rpc('admin_workspace_ai_key_checked', { p_ok: check.ok });
    if (!check.ok) {
      const after = await readStatus(sb);
      return fail(400, check.error, 'status' in after ? after.status : {});
    }
    return respond(sb);
  }

  return fail(400, 'Unknown action.');
}

export async function DELETE(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return fail(404, 'Sign-in is turned off on this server.');
  const { error } = await sb.rpc('admin_remove_workspace_ai_key');
  if (error) return fail(403, error.message);
  return respond(sb);
}
