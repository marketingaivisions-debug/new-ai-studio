import { NextRequest, NextResponse } from 'next/server';
import { authForRequest } from '@/lib/auth/server';
import { checkOpenRouterKey, looksLikeOpenRouterKey } from '@/lib/ai/free-ai-server';
import {
  checkDeepSeekKey,
  looksLikeDeepSeekKey,
  openRouterDeepSeekModels,
  pickBackupModel,
  TIER_API_MODEL,
} from '@/lib/ai/company-ai-server';
import { deepSeekModel, isPeakTime, type BackupModel } from '@/lib/ai/deepseek-models';
import { COMPANY_TIER_NAMES, type CompanyTier } from '@/lib/ai/company-ai';
import { ENCRYPTION_ENV, decryptKey, encryptKey, encryptionState, keyHint } from '@/lib/ai/workspace-key';

export const dynamic = 'force-dynamic';

/**
 * Company AI, for Admin → AI setup (lib/ai/company-ai-server.ts). Two models, AI STUDIO CORE and AI STUDIO PRO.
 * GET: its status, the two models with their prices, and the people with usage or their own limits.
 * GET ?person=<id>: that person's usage by hour (last 24 hours) and by day (last 31 days), and their payments.
 * POST { action: 'save_primary' | 'save_backup', key }: checks a key, encrypts it here and saves only the ciphertext.
 * POST { action: 'test', which }: checks a saved key again.
 * POST { action: 'settings', enabled, windowTokens, monthlyTokens }: on or off, and everyone's limits.
 * POST { action: 'team', windowTokens, monthlyTokens, budgetUsd }: limits for everyone together, and the monthly spend stop.
 * POST { action: 'payg', enabled, pricePerMillion, pricePro }: pay-per-use on or off, and its prices (CORE, PRO).
 * POST { action: 'person', email, custom, windowTokens, monthlyTokens }: one person's own limits.
 * POST { action: 'person_payg', email, allowed, capUsd }: whether one person may go past their limits and pay per use,
 *   and the most they may owe (empty: no credit limit).
 * POST { action: 'payment', email, amount, note }: records money received from someone for pay-per-use.
 * DELETE ?which=primary|backup: removes that key.
 * Changes need a Super Admin; the database checks it again. No key, encrypted or not, is sent back to the browser.
 */

type SupabaseClient = NonNullable<ReturnType<typeof authForRequest>>;
/** primary: the main key (both models); backup: the OpenRouter key */
type Which = 'primary' | 'backup';
const dbWhich = (w: Which) => (w === 'primary' ? 'deepseek' : 'backup');

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ success: false, error, ...extra }, { status });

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

/** Dollars from the form: a number, null when empty, or 'bad' */
function dollars(v: unknown): number | null | 'bad' {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[$\s,]/g, ''));
  return Number.isFinite(n) && n >= 0 ? n : 'bad';
}

/** The two models for the admin: their names, prices in dollars per million tokens, and the backup's prices now */
function tierInfo(backup: BackupModel[]) {
  return (['core', 'pro'] as CompanyTier[]).map((key) => {
    const api = deepSeekModel(TIER_API_MODEL[key])!;
    const b = pickBackupModel(backup, key);
    return {
      key,
      name: COMPANY_TIER_NAMES[key],
      context: api.context,
      maxOutput: api.maxOutput,
      note: api.note,
      peak: { input: api.peak.input, output: api.peak.output, cacheHit: api.peak.cacheHit },
      offPeak: { input: api.offPeak.input, output: api.offPeak.output, cacheHit: api.offPeak.cacheHit },
      backup: b ? { input: b.input, output: b.output } : null,
    };
  });
}

async function readStatus(sb: SupabaseClient) {
  const { data, error } = await sb.rpc('admin_company_ai_status');
  if (error || !data) return { error: error?.message || 'Could not read company AI.' };
  const { deepseek_ciphertext, backup_ciphertext, deepseek_connected, deepseek_hint, ...status } = data as Record<string, unknown> & {
    deepseek_ciphertext?: string | null;
    backup_ciphertext?: string | null;
  };
  const people = await sb.rpc('admin_company_ai_people');
  const ready = encryptionState() === 'ready';
  const backupModels = await openRouterDeepSeekModels();
  return {
    status: {
      ...status,
      primary_connected: deepseek_connected,
      primary_hint: deepseek_hint,
      encryption: encryptionState(),
      encryptionEnv: ENCRYPTION_ENV,
      // null when it can't be judged here
      primary_readable: deepseek_ciphertext && ready ? decryptKey(deepseek_ciphertext) !== null : null,
      backup_readable: backup_ciphertext && ready ? decryptKey(backup_ciphertext) !== null : null,
      people: Array.isArray(people.data) ? people.data : [],
      tiers: tierInfo(backupModels),
      peak_now: isPeakTime(),
    },
    ciphertext: { primary: deepseek_ciphertext ?? null, backup: backup_ciphertext ?? null } as Record<Which, string | null>,
    hint: { primary: (deepseek_hint as string | null) ?? null, backup: (status.backup_hint as string | null) ?? null } as Record<Which, string | null>,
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
  const person = new URL(request.url).searchParams.get('person');
  if (person !== null) {
    if (!/^[0-9a-f-]{36}$/i.test(person)) return fail(400, 'Unknown person.');
    const { data, error } = await sb.rpc('admin_company_ai_person_usage', { p_user: person });
    if (error) return fail(403, error.message);
    return NextResponse.json({ success: true, ...(data as object) }, { headers: { 'Cache-Control': 'no-store' } });
  }
  return respond(sb);
}

/** Checks a key with its provider */
async function checkKey(which: Which, apiKey: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (which === 'primary') return checkDeepSeekKey(apiKey);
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

  if (action === 'save_primary' || action === 'save_backup') {
    const which: Which = action === 'save_primary' ? 'primary' : 'backup';
    const apiKey = typeof body?.key === 'string' ? body.key.trim() : '';
    if (!apiKey) return fail(400, 'Paste the key first.');
    const problem = encryptionProblem();
    if (problem) return fail(409, problem);
    const shapeOk = which === 'primary' ? looksLikeDeepSeekKey(apiKey) : looksLikeOpenRouterKey(apiKey);
    if (!shapeOk) {
      return fail(
        400,
        which === 'primary' ? "That doesn't look like a valid key. Keys start with sk-." : "That doesn't look like an OpenRouter key. It starts with sk-or-.",
      );
    }
    const check = await checkKey(which, apiKey);
    if (!check.ok) return fail(400, check.error);
    const { error } = await sb.rpc('admin_set_company_ai_key', {
      p_which: dbWhich(which),
      p_ciphertext: encryptKey(apiKey),
      p_hint: keyHint(apiKey),
    });
    if (error) return fail(400, error.message);
    return respond(sb);
  }

  if (action === 'test') {
    const which: Which = body?.which === 'backup' ? 'backup' : 'primary';
    const r = await readStatus(sb);
    if ('error' in r) return fail(403, r.error!);
    if (!r.ciphertext[which]) return fail(404, 'That key is not saved.', r.status);
    const problem = encryptionProblem();
    if (problem) return fail(409, problem, r.status);
    const apiKey = decryptKey(r.ciphertext[which]);
    if (!apiKey) return fail(409, `This server can't read the saved key: it was saved by a server with a different ${ENCRYPTION_ENV}. Save the key again here.`, r.status);
    const check = await checkKey(which, apiKey);
    if (!check.ok) return fail(400, check.error, r.status);
    return respond(sb, { tested: which });
  }

  if (action === 'settings') {
    const windowTokens = tokens(body?.windowTokens);
    const monthlyTokens = tokens(body?.monthlyTokens);
    if (windowTokens === 'bad' || monthlyTokens === 'bad') return fail(400, 'Limits must be whole numbers of tokens, or empty for no limit.');
    if (windowTokens !== null && monthlyTokens !== null && windowTokens > monthlyTokens) {
      return fail(400, "The 8-hour limit can't be bigger than the monthly limit.");
    }
    const { error } = await sb.rpc('admin_set_company_ai', {
      p_enabled: body?.enabled === true,
      p_window_tokens: windowTokens,
      p_monthly_tokens: monthlyTokens,
    });
    if (error) return fail(400, error.message);
    return respond(sb);
  }

  if (action === 'team') {
    const windowTokens = tokens(body?.windowTokens);
    const monthlyTokens = tokens(body?.monthlyTokens);
    if (windowTokens === 'bad' || monthlyTokens === 'bad') return fail(400, 'Limits must be whole numbers of tokens, or empty for no limit.');
    if (windowTokens !== null && monthlyTokens !== null && windowTokens > monthlyTokens) {
      return fail(400, "The 8-hour limit can't be bigger than the monthly limit.");
    }
    const budget = dollars(body?.budgetUsd);
    if (budget === 'bad') return fail(400, 'The spend stop is a number of dollars, or empty for none.');
    const { error } = await sb.rpc('admin_set_company_ai_team', {
      p_window_tokens: windowTokens,
      p_monthly_tokens: monthlyTokens,
      p_budget_usd: budget,
    });
    if (error) return fail(400, error.message);
    return respond(sb);
  }

  if (action === 'payg') {
    const price = dollars(body?.pricePerMillion);
    const pro = dollars(body?.pricePro);
    if (price === null || price === 'bad' || price > 1000 || pro === 'bad' || (pro !== null && pro > 1000)) {
      return fail(400, 'Prices are dollars per million tokens, from 0 to 1000.');
    }
    const { error } = await sb.rpc('admin_set_company_ai_payg', { p_enabled: body?.enabled === true, p_price_per_million: price, p_price_pro: pro });
    if (error) return fail(400, error.message);
    return respond(sb);
  }

  if (action === 'person') {
    const email = typeof body?.email === 'string' ? body.email.trim() : '';
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) return fail(400, "Enter the person's email.");
    const windowTokens = tokens(body?.windowTokens);
    const monthlyTokens = tokens(body?.monthlyTokens);
    if (windowTokens === 'bad' || monthlyTokens === 'bad') return fail(400, 'Limits must be whole numbers of tokens, or empty for no limit.');
    if (windowTokens !== null && monthlyTokens !== null && windowTokens > monthlyTokens) {
      return fail(400, "The 8-hour limit can't be bigger than the monthly limit.");
    }
    const { error } = await sb.rpc('admin_set_company_ai_person', {
      p_email: email,
      p_custom: body?.custom !== false,
      p_window_tokens: windowTokens,
      p_monthly_tokens: monthlyTokens,
    });
    if (error) return fail(400, error.message);
    return respond(sb);
  }

  if (action === 'person_payg') {
    const email = typeof body?.email === 'string' ? body.email.trim() : '';
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) return fail(400, "Enter the person's email.");
    const cap = dollars(body?.capUsd);
    if (cap === 'bad') return fail(400, 'The credit limit is a number of dollars, or empty for none.');
    const { error } = await sb.rpc('admin_set_company_ai_person_payg', { p_email: email, p_allowed: body?.allowed === true, p_cap_usd: cap });
    if (error) return fail(400, error.message);
    return respond(sb);
  }

  if (action === 'payment') {
    const email = typeof body?.email === 'string' ? body.email.trim() : '';
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) return fail(400, "Enter the person's email.");
    const raw = body?.amount;
    const amount = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(/[$\s,]/g, ''));
    if (!Number.isFinite(amount) || amount <= 0) return fail(400, 'Enter the amount received, in dollars.');
    const note = typeof body?.note === 'string' ? body.note.slice(0, 200) : '';
    const { error } = await sb.rpc('admin_record_company_ai_payment', { p_email: email, p_amount: amount, p_note: note });
    if (error) return fail(400, error.message);
    return respond(sb);
  }

  return fail(400, 'Unknown action.');
}

export async function DELETE(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return fail(404, 'Sign-in is turned off on this server.');
  const which = new URL(request.url).searchParams.get('which');
  if (which !== 'primary' && which !== 'backup') return fail(400, 'Unknown key.');
  const { error } = await sb.rpc('admin_remove_company_ai_key', { p_which: dbWhich(which) });
  if (error) return fail(403, error.message);
  return respond(sb);
}
