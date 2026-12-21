import { NextRequest, NextResponse } from 'next/server';
import { authForRequest } from '@/lib/auth/server';
import { checkOpenRouterKey, looksLikeOpenRouterKey } from '@/lib/ai/free-ai-server';
import { checkDeepSeekKey, looksLikeDeepSeekKey, openRouterDeepSeekModels, openRouterHasModel } from '@/lib/ai/company-ai-server';
import { DEEPSEEK_MODELS, DEFAULT_DEEPSEEK_MODEL, deepSeekModel, PRICES_CHECKED } from '@/lib/ai/deepseek-models';
import { ENCRYPTION_ENV, decryptKey, encryptKey, encryptionState, keyHint } from '@/lib/ai/workspace-key';

export const dynamic = 'force-dynamic';

/**
 * Company AI, for Admin → Settings (lib/ai/company-ai-server.ts).
 * GET: its status and the people with tokens this month or their own limits.
 * GET ?catalog=1: DeepSeek's models and prices, and OpenRouter's DeepSeek models with their prices now.
 * GET ?person=<id>: that person's usage by hour (last 24 hours) and by day (last 31 days).
 * POST { action: 'prices', deepseekIn, deepseekOut, backupIn, backupOut }: dollars per million tokens, for the costs shown.
 * POST { action: 'save_deepseek' | 'save_backup', key?, model }: checks a new key with DeepSeek or OpenRouter, encrypts
 *   it here and saves only the ciphertext; with no key, only the model changes.
 * POST { action: 'test', which }: checks a saved key again.
 * POST { action: 'settings', enabled, dailyTokens, monthlyTokens }: on or off, and everyone's limits.
 * POST { action: 'person', email, custom, dailyTokens, monthlyTokens }: one person's own limits.
 * DELETE ?which=deepseek|backup: removes that key.
 * Changes need a Super Admin; the database checks it again. No key, encrypted or not, is sent back to the browser.
 */

type SupabaseClient = NonNullable<ReturnType<typeof authForRequest>>;
type Which = 'deepseek' | 'backup';

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ success: false, error, ...extra }, { status });

const MODEL_NAME = /^[A-Za-z0-9._:/-]{1,120}$/;

function encryptionProblem(): string | null {
  const state = encryptionState();
  if (state === 'ready') return null;
  return state === 'too_short'
    ? `${ENCRYPTION_ENV} on this server is too short. Use a value of at least 32 characters.`
    : `Add ${ENCRYPTION_ENV} to this server's settings first.`;
}

/** A token limit from the form: a whole number, or null for no limit */
function tokens(v: unknown): number | null | 'bad' {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[,\s_]/g, ''));
  return Number.isSafeInteger(n) && n > 0 ? n : 'bad';
}

async function readStatus(sb: SupabaseClient) {
  const { data, error } = await sb.rpc('admin_company_ai_status');
  if (error || !data) return { error: error?.message || 'Could not read company AI.' };
  const { deepseek_ciphertext, backup_ciphertext, ...status } = data as Record<string, unknown> & {
    deepseek_ciphertext?: string | null;
    backup_ciphertext?: string | null;
  };
  const people = await sb.rpc('admin_company_ai_people');
  const ready = encryptionState() === 'ready';
  return {
    status: {
      ...status,
      encryption: encryptionState(),
      encryptionEnv: ENCRYPTION_ENV,
      // null when it can't be judged here
      deepseek_readable: deepseek_ciphertext && ready ? decryptKey(deepseek_ciphertext) !== null : null,
      backup_readable: backup_ciphertext && ready ? decryptKey(backup_ciphertext) !== null : null,
      people: Array.isArray(people.data) ? people.data : [],
    },
    ciphertext: { deepseek: deepseek_ciphertext ?? null, backup: backup_ciphertext ?? null } as Record<Which, string | null>,
    hint: { deepseek: (status.deepseek_hint as string | null) ?? null, backup: (status.backup_hint as string | null) ?? null } as Record<Which, string | null>,
    model: { deepseek: String(status.deepseek_model || DEFAULT_DEEPSEEK_MODEL), backup: String(status.backup_model || 'deepseek/deepseek-chat') } as Record<Which, string>,
  };
}

async function respond(sb: SupabaseClient, extra: Record<string, unknown> = {}) {
  const r = await readStatus(sb);
  if ('error' in r) return fail(403, r.error!);
  return NextResponse.json({ success: true, ...r.status, ...extra });
}

export async function GET(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return fail(404, 'Sign-in is turned off on this server.');
  const params = new URL(request.url).searchParams;
  if (params.get('catalog')) {
    const { data: mayManage } = await sb.rpc('has_permission', { p_permission: 'ai.manage' });
    if (mayManage !== true) return fail(403, 'Only admins can see this.');
    return NextResponse.json(
      { success: true, deepseek: DEEPSEEK_MODELS, pricesChecked: PRICES_CHECKED, backup: await openRouterDeepSeekModels() },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const person = params.get('person');
  if (person !== null) {
    if (!/^[0-9a-f-]{36}$/i.test(person)) return fail(400, 'Unknown person.');
    const { data, error } = await sb.rpc('admin_company_ai_person_usage', { p_user: person });
    if (error) return fail(403, error.message);
    return NextResponse.json({ success: true, ...(data as object) }, { headers: { 'Cache-Control': 'no-store' } });
  }
  return respond(sb);
}

/**
 * After a model is saved, the prices for the cost estimates follow it: DeepSeek's peak-time price for its models,
 * OpenRouter's price now for the backup. True when they changed.
 */
async function pricesFollowModel(sb: SupabaseClient, which: Which, model: string): Promise<boolean> {
  const p = which === 'deepseek' ? deepSeekModel(model)?.peak : (await openRouterDeepSeekModels()).find((m) => m.id === model);
  if (!p) return false;
  const r = await readStatus(sb);
  if ('error' in r) return false;
  const s = r.status as Record<string, unknown>;
  const now = ['deepseek_price_in', 'deepseek_price_out', 'backup_price_in', 'backup_price_out'].map((k) => Number(s[k]));
  const next = which === 'deepseek' ? [p.input, p.output, now[2], now[3]] : [now[0], now[1], p.input, p.output];
  if (next.some((n) => !Number.isFinite(n) || n < 0 || n > 1000)) return false;
  if (next.every((n, i) => Math.abs(n - now[i]) < 0.00005)) return false;
  const { error } = await sb.rpc('admin_set_company_ai_prices', {
    p_deepseek_in: next[0],
    p_deepseek_out: next[1],
    p_backup_in: next[2],
    p_backup_out: next[3],
  });
  return !error;
}

/** Checks a key with its provider; for DeepSeek, also returns its model names */
async function checkKey(which: Which, apiKey: string): Promise<{ ok: true; models?: string[] } | { ok: false; error: string }> {
  if (which === 'deepseek') return checkDeepSeekKey(apiKey);
  const r = await checkOpenRouterKey(apiKey);
  return r.ok ? { ok: true } : r;
}

export async function POST(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return fail(404, 'Sign-in is turned off on this server.');
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const action = typeof body?.action === 'string' ? body.action : '';

  // Ask before a key goes anywhere, so nobody else can use this server to try out keys
  const { data: superAdmin } = await sb.rpc('has_permission', { p_permission: 'settings.manage' });
  if (superAdmin !== true) return fail(403, 'Only a Super Admin can change company AI.');

  if (action === 'save_deepseek' || action === 'save_backup') {
    const which: Which = action === 'save_deepseek' ? 'deepseek' : 'backup';
    const name = which === 'deepseek' ? 'DeepSeek' : 'OpenRouter';
    const apiKey = typeof body?.key === 'string' ? body.key.trim() : '';
    const model = typeof body?.model === 'string' ? body.model.trim() : '';
    if (!MODEL_NAME.test(model)) return fail(400, 'Choose which model to use.');
    const problem = encryptionProblem();
    if (problem) return fail(409, problem);
    if (which === 'backup' && (await openRouterHasModel(model)) === false) {
      return fail(400, `OpenRouter has no model called ${model}. Choose one from the list.`);
    }

    let ciphertext: string;
    let hint: string;
    let models: string[] | undefined;
    if (apiKey) {
      const shapeOk = which === 'deepseek' ? looksLikeDeepSeekKey(apiKey) : looksLikeOpenRouterKey(apiKey);
      if (!shapeOk) return fail(400, which === 'deepseek' ? "That doesn't look like a DeepSeek API key. It starts with sk-." : "That doesn't look like an OpenRouter key. It starts with sk-or-.");
      const check = await checkKey(which, apiKey);
      if (!check.ok) return fail(400, check.error);
      models = check.models;
      if (which === 'deepseek' && models?.length && !models.includes(model)) {
        return fail(400, `DeepSeek has no model called ${model} for this key. Choose one of: ${models.join(', ')}.`, { deepseekModels: models });
      }
      ciphertext = encryptKey(apiKey);
      hint = keyHint(apiKey);
    } else {
      // Only the model changes: the saved key stays
      const r = await readStatus(sb);
      if ('error' in r) return fail(403, r.error!);
      if (!r.ciphertext[which] || !r.hint[which]) return fail(400, `Paste the ${name} key first.`);
      ciphertext = r.ciphertext[which]!;
      hint = r.hint[which]!;
    }
    const { error } = await sb.rpc('admin_set_company_ai_key', { p_which: which, p_ciphertext: ciphertext, p_hint: hint, p_model: model });
    if (error) return fail(400, error.message);
    const pricesUpdated = await pricesFollowModel(sb, which, model);
    return respond(sb, { ...(models ? { deepseekModels: models } : {}), pricesUpdated });
  }

  if (action === 'test') {
    const which: Which = body?.which === 'backup' ? 'backup' : 'deepseek';
    const r = await readStatus(sb);
    if ('error' in r) return fail(403, r.error!);
    if (!r.ciphertext[which]) return fail(404, 'That key is not saved.', r.status);
    const problem = encryptionProblem();
    if (problem) return fail(409, problem, r.status);
    const apiKey = decryptKey(r.ciphertext[which]);
    if (!apiKey) return fail(409, `This server can't read the saved key: it was saved by a server with a different ${ENCRYPTION_ENV}. Save the key again here.`, r.status);
    const check = await checkKey(which, apiKey);
    if (!check.ok) return fail(400, check.error, r.status);
    return respond(sb, { tested: which, ...(check.models ? { deepseekModels: check.models } : {}) });
  }

  if (action === 'settings') {
    const daily = tokens(body?.dailyTokens);
    const monthly = tokens(body?.monthlyTokens);
    if (daily === 'bad' || monthly === 'bad') return fail(400, 'Limits must be whole numbers of tokens, or empty for no limit.');
    const { error } = await sb.rpc('admin_set_company_ai', { p_enabled: body?.enabled === true, p_daily_tokens: daily, p_monthly_tokens: monthly });
    if (error) return fail(400, error.message);
    return respond(sb);
  }

  if (action === 'prices') {
    const price = (v: unknown) => {
      const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[$\s]/g, ''));
      return Number.isFinite(n) && n >= 0 && n <= 1000 && String(v ?? '').trim() !== '' ? n : null;
    };
    const p = [price(body?.deepseekIn), price(body?.deepseekOut), price(body?.backupIn), price(body?.backupOut)];
    if (p.some((n) => n === null)) return fail(400, 'Prices are dollars per million tokens, from 0 to 1000.');
    const { error } = await sb.rpc('admin_set_company_ai_prices', { p_deepseek_in: p[0], p_deepseek_out: p[1], p_backup_in: p[2], p_backup_out: p[3] });
    if (error) return fail(400, error.message);
    return respond(sb);
  }

  if (action === 'person') {
    const email = typeof body?.email === 'string' ? body.email.trim() : '';
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) return fail(400, "Enter the person's email.");
    const daily = tokens(body?.dailyTokens);
    const monthly = tokens(body?.monthlyTokens);
    if (daily === 'bad' || monthly === 'bad') return fail(400, 'Limits must be whole numbers of tokens, or empty for no limit.');
    const { error } = await sb.rpc('admin_set_company_ai_person', {
      p_email: email,
      p_custom: body?.custom !== false,
      p_daily_tokens: daily,
      p_monthly_tokens: monthly,
    });
    if (error) return fail(400, error.message);
    return respond(sb);
  }

  return fail(400, 'Unknown action.');
}

export async function DELETE(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return fail(404, 'Sign-in is turned off on this server.');
  const which = new URL(request.url).searchParams.get('which');
  if (which !== 'deepseek' && which !== 'backup') return fail(400, 'Unknown key.');
  const { error } = await sb.rpc('admin_remove_company_ai_key', { p_which: which });
  if (error) return fail(403, error.message);
  return respond(sb);
}
