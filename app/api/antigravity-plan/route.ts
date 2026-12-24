import { brand } from '@/config/brand';
import { NextRequest, NextResponse } from 'next/server';
import { plansOnServer } from '@/lib/ai/plan-homes';
import { claimAntigravityAccount, moveAntigravityAccount } from '@/lib/ai/antigravity-account';
import {
  AntigravityError,
  antigravitySignInState,
  antigravityStatus,
  antigravitySwitchToFinish,
  cancelAntigravitySignIn,
  cleanSignInCode,
  finishAntigravitySwitch,
  sendAntigravityCode,
  signOutAntigravity,
  startAntigravitySignIn,
  switchAntigravityAccount,
} from '@/lib/ai/antigravity';
import { planHomeForRequest } from '@/lib/auth/ai-account';
import { aiAuthForRequest, type AiAccess } from '@/lib/auth/server';

export const dynamic = 'force-dynamic';

/**
 * The signed-in person's own Google Antigravity (their Google account), when AI plans connect on this server.
 * Always their own private folder, found from their verified sign-in.
 *
 * GET                                     { installed, connected, taken, detail, account }
 * POST { action: 'start' }                the program starts its own sign-in; returns Google's sign-in page
 * POST { action: 'switch' }               the same for a different Google account; the one in use comes back if it fails
 * POST { action: 'code', flowId, code }   the code Google showed after sign-in, handed to the program
 * POST { action: 'poll', flowId }         whether the program finished
 * POST { action: 'cancel' }
 * POST { action: 'disconnect' }           the program's own sign-out, then the folder is deleted
 */

const fail = (status: number, error: string) => NextResponse.json({ success: false, error }, { status });

type SupabaseClient = NonNullable<ReturnType<typeof aiAuthForRequest>>;

async function own(request: NextRequest) {
  if (!plansOnServer()) return { error: fail(404, `Google Antigravity connects only on the ${brand.shortName} server.`) };
  const sb = aiAuthForRequest(request);
  if (!sb) return { error: fail(400, `Antigravity connects on the server only when ${brand.shortName} sign-in is turned on.`) };
  const plan = await planHomeForRequest(request).catch(() => null);
  if (!plan || !plan.ok || !plan.home) return { error: fail(401, plan && !plan.ok ? plan.error : `Sign in to ${brand.shortName} to continue.`) };
  return { sb, home: plan.home };
}

async function look(sb: SupabaseClient, home: string) {
  const s = await antigravityStatus(home);
  const verdict = s.signedIn ? await claimAntigravityAccount(sb, home) : 'ok';
  return { installed: s.installed, connected: s.signedIn && verdict !== 'taken', taken: verdict === 'taken', detail: s.detail, account: s.account ?? null };
}

/** How things stand, after finishing a switch whose sign-in is over. keptOld: the new account didn't connect */
async function state(sb: SupabaseClient, home: string) {
  const now = await look(sb, home);
  if (!antigravitySwitchToFinish(home)) return now;
  await finishAntigravitySwitch(home, now.connected);
  return now.connected ? now : { ...(await look(sb, home)), keptOld: true, newTaken: now.taken };
}

export async function GET(request: NextRequest) {
  const o = await own(request);
  if ('error' in o) return o.error;
  return NextResponse.json({ success: true, ...(await state(o.sb, o.home)) });
}

export async function POST(request: NextRequest) {
  const o = await own(request);
  if ('error' in o) return o.error;
  const { sb, home } = o;
  const body = (await request.json().catch(() => null)) as { action?: unknown; flowId?: unknown; code?: unknown } | null;
  const action = typeof body?.action === 'string' ? body.action : '';
  if (!['start', 'switch', 'code', 'poll', 'cancel', 'disconnect'].includes(action)) return fail(400, 'Unknown request.');
  const flowId = typeof body?.flowId === 'string' ? body.flowId : '';

  if (action === 'start' || action === 'switch') {
    const { data, error } = await sb.rpc('my_ai_access');
    if (error || !data) return fail(401, `Sign in to ${brand.shortName} to continue.`);
    if ((data as AiAccess).status !== 'approved') return fail(403, 'Your account is not approved yet.');
  }

  try {
    if (action === 'start') return NextResponse.json({ success: true, ...(await startAntigravitySignIn(home)) });
    if (action === 'switch') {
      await state(sb, home);
      return NextResponse.json({ success: true, ...(await switchAntigravityAccount(home)) });
    }
    if (action === 'cancel') {
      cancelAntigravitySignIn(home);
      return NextResponse.json({ success: true });
    }
    if (action === 'disconnect') {
      await signOutAntigravity(home);
      await sb.rpc('release_antigravity_account');
      return NextResponse.json({ success: true });
    }
    if (action === 'code') {
      const code = cleanSignInCode(body?.code);
      if (!code) return fail(400, 'Paste the whole code Google showed you after signing in, or the whole address of the page it opened.');
      const flow = sendAntigravityCode(home, flowId, code);
      if (!flow) return fail(410, 'This sign-in is no longer open. Start again.');
      return NextResponse.json({ success: true, ...flow });
    }
    // poll
    const flow = antigravitySignInState(home, flowId);
    if (!flow) return fail(410, 'This sign-in is no longer open. Start again.');
    if (flow.phase !== 'connected') return NextResponse.json({ success: true, ...flow });
    const moved = await moveAntigravityAccount(sb, home);
    const after = await state(sb, home);
    if ('keptOld' in after) {
      return fail(409, `${after.newTaken ? `That Google account is already connected to another ${brand.shortName} account.` : 'That Google account did not connect.'} Your earlier one is still connected.`);
    }
    if (after.taken) {
      await signOutAntigravity(home);
      return fail(409, `This Google account is already connected to another ${brand.shortName} account. Each Google account can belong to one person. Sign in with your own.`);
    }
    return NextResponse.json({ success: true, ...flow, ...after, moved });
  } catch (e) {
    if (e instanceof AntigravityError) return fail(400, e.message);
    console.error('[antigravity-plan] failed', e instanceof Error ? e.message : '');
    return fail(500, 'Something went wrong. Try again.');
  }
}
