import { NextRequest, NextResponse } from 'next/server';
import { authForRequest } from '@/lib/auth/server';
import { ENCRYPTION_ENV, encryptKey, encryptionState, keyHint } from '@/lib/ai/workspace-key';
import { checkOpenRouterKey, freeModels, looksLikeOpenRouterKey } from '@/lib/ai/free-ai-server';

export const dynamic = 'force-dynamic';

/**
 * Free AI, for Admin → Settings: the company OpenRouter key that everyone's free builds use.
 * GET: its status. POST { action: 'connect', key } checks the key with OpenRouter, encrypts it here and saves
 * only the ciphertext. POST { action: 'settings', enabled, dailyLimit } turns Free AI on or off and sets the
 * free builds per person per day. DELETE removes the key (and turns Free AI off).
 * Changes need a Super Admin (settings.manage); the database checks it again. The key is never sent back.
 */

type SupabaseClient = NonNullable<ReturnType<typeof authForRequest>>;

const fail = (status: number, error: string) => NextResponse.json({ success: false, error }, { status });

function encryptionProblem(): string | null {
  const state = encryptionState();
  if (state === 'ready') return null;
  return state === 'too_short'
    ? `${ENCRYPTION_ENV} on this server is too short. Use a value of at least 32 characters.`
    : `Add ${ENCRYPTION_ENV} to this server's settings first (the same value the workspace AI key uses).`;
}

async function respond(sb: SupabaseClient, extra: Record<string, unknown> = {}) {
  const { data, error } = await sb.rpc('admin_free_ai_status');
  if (error || !data) return fail(403, error?.message || 'Could not read Free AI.');
  return NextResponse.json({ success: true, ...(data as object), encryption: encryptionState(), encryptionEnv: ENCRYPTION_ENV, models: await freeModels(), ...extra });
}

export async function GET(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return fail(404, 'Sign-in is turned off on this server.');
  return respond(sb);
}

export async function POST(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return fail(404, 'Sign-in is turned off on this server.');
  const body = (await request.json().catch(() => null)) as { action?: string; key?: unknown; enabled?: unknown; dailyLimit?: unknown } | null;
  // Ask before the key goes anywhere, so nobody else can use this server to try out keys
  const { data: superAdmin } = await sb.rpc('has_permission', { p_permission: 'settings.manage' });
  if (superAdmin !== true) return fail(403, 'Only a Super Admin can change Free AI.');

  if (body?.action === 'connect') {
    const apiKey = typeof body.key === 'string' ? body.key.trim() : '';
    if (!looksLikeOpenRouterKey(apiKey)) return fail(400, "That doesn't look like an OpenRouter key. It starts with sk-or-.");
    const problem = encryptionProblem();
    if (problem) return fail(409, problem);
    const check = await checkOpenRouterKey(apiKey);
    if (!check.ok) return fail(400, check.error);
    const { error } = await sb.rpc('admin_set_free_ai_key', { p_ciphertext: encryptKey(apiKey), p_hint: keyHint(apiKey) });
    if (error) return fail(400, error.message);
    return respond(sb, { freeTier: check.freeTier });
  }

  if (body?.action === 'settings') {
    const limit = Number(body.dailyLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) return fail(400, 'Free builds per day must be a whole number from 1 to 500.');
    const { error } = await sb.rpc('admin_set_free_ai', { p_enabled: body.enabled === true, p_daily_limit: limit });
    if (error) return fail(400, error.message);
    return respond(sb);
  }

  return fail(400, 'Unknown action.');
}

export async function DELETE(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return fail(404, 'Sign-in is turned off on this server.');
  const { error } = await sb.rpc('admin_remove_free_ai_key');
  if (error) return fail(403, error.message);
  return respond(sb);
}
