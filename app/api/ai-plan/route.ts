import { NextRequest, NextResponse } from 'next/server';
import { planDataDirSet, planMode, plansOnServer } from '@/lib/ai/plan-homes';
import { cancelPlanSignIn, finishPlanSignIn, PlanSignInError, signOutPlan, startPlanSignIn } from '@/lib/ai/plan-sign-in';
import { engineStatus, type EngineStatus } from '@/lib/ai/subscription-engines';
import { forgetPlanStatus, planHomeForRequest, reportPlanConnection } from '@/lib/auth/ai-account';
import { authForRequest, type AiAccess } from '@/lib/auth/server';

export const dynamic = 'force-dynamic';

/**
 * Connect or disconnect the signed-in person's own AI plan, when AI plans connect on this server
 * (AI_STUDIO_PLAN_SIGN_IN=server). Always acts on the caller's own private folder, found from their
 * verified sign-in: nobody can connect a plan for someone else, or use theirs.
 *
 * POST { action: 'start' }                 the official program starts its own sign-in; returns its link
 * POST { action: 'code', flowId, code }    the code from the sign-in page, handed to the program once
 * POST { action: 'cancel' }
 * POST { action: 'disconnect' }            the program's own sign-out, then the folder is deleted
 *
 * The request body is never logged: it can hold a sign-in code.
 */

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ success: false, error, ...extra }, { status });

const SIGNED_OUT: EngineStatus = { installed: true, path: null, signedIn: false, detail: 'Not connected yet.' };

type Verdict = { verdict: 'ok' | 'taken' | 'wrong'; assigned?: string | null };

/** Where AI plans connect here (for wording in the AI tab and Admin), and whether sign-ins outlast a restart. */
export async function GET() {
  return NextResponse.json({ mode: planMode(), lasting: planDataDirSet() });
}

export async function POST(request: NextRequest) {
  if (!plansOnServer()) {
    return fail(404, 'On this AI Studio, an AI plan connects on the computer that runs it, not here.');
  }
  const sb = authForRequest(request);
  if (!sb) return fail(400, 'AI plans connect on the server only when AI Studio sign-in is turned on.');

  let body: { action?: unknown; flowId?: unknown; code?: unknown } = {};
  try {
    body = await request.json();
  } catch {
    return fail(400, 'Unknown request.');
  }
  const action = typeof body.action === 'string' ? body.action : '';
  if (!['start', 'code', 'cancel', 'disconnect'].includes(action)) return fail(400, 'Unknown request.');

  const { data: accessData, error: accessError } = await sb.rpc('my_ai_access');
  if (accessError || !accessData) return fail(401, 'Sign in to AI Studio to continue.');
  const access = accessData as AiAccess;
  if (access.status !== 'approved' && action !== 'disconnect' && action !== 'cancel') {
    return fail(403, 'Your account is not approved yet.');
  }

  const plan = await planHomeForRequest(request).catch(() => null);
  if (!plan || !plan.ok || !plan.home) return fail(401, plan && !plan.ok ? plan.error : 'Sign in to AI Studio to continue.');
  const home = plan.home;

  try {
    if (action === 'start') {
      const started = await startPlanSignIn(home);
      return NextResponse.json({ success: true, ...started });
    }

    if (action === 'cancel') {
      cancelPlanSignIn(home);
      return NextResponse.json({ success: true });
    }

    if (action === 'disconnect') {
      await signOutPlan(home);
      forgetPlanStatus(home);
      await reportPlanConnection(request, SIGNED_OUT).catch(() => false);
      return NextResponse.json({ success: true });
    }

    // action === 'code': the code goes straight to the program and is not kept here
    await finishPlanSignIn(home, typeof body.flowId === 'string' ? body.flowId : '', body.code);
    forgetPlanStatus(home);
    const status = await engineStatus('claude-code', home);
    if (status.signedIn !== true) return fail(400, 'The sign-in did not finish. Start again.');

    // Recorded first: connecting links the AI account to them, unless another AI Studio account has it
    await reportPlanConnection(request, status).catch(() => false);
    const email = status.account?.email ?? null;
    const { data, error } = await sb.rpc('verify_ai_account', { p_email: email });
    const verdict = error ? null : (data as Verdict | null);

    if (verdict?.verdict === 'taken') {
      // One AI account per person: a plan that is already someone else's is signed out right away
      await signOutPlan(home).catch(() => {});
      forgetPlanStatus(home);
      await reportPlanConnection(request, SIGNED_OUT).catch(() => false);
      return fail(
        403,
        `${email} is already connected to another AI Studio account, and each AI account can belong to one person. It was disconnected here. Connect your own account. If it is yours, disconnect it on the other AI Studio account first.`,
        { reason: 'ai_account_taken' }
      );
    }

    if (verdict?.verdict === 'wrong') {
      // The Owner assigned them another AI account: only that one may be connected
      await signOutPlan(home).catch(() => {});
      forgetPlanStatus(home);
      await reportPlanConnection(request, SIGNED_OUT).catch(() => false);
      return fail(403, `The Owner of this workspace assigned you the AI account ${verdict.assigned}, so you can only connect that one. You signed in with ${email}, which was disconnected here. Press Connect your AI plan and sign in with ${verdict.assigned}.`, { reason: 'ai_account_wrong' });
    }

    return NextResponse.json({
      success: true,
      connected: true,
      account: { email, plan: status.account?.plan ?? null, usesApiKey: !!status.account?.usesApiKey },
      verified: !!verdict,
    });
  } catch (error) {
    // open: the same sign-in can still take a code (the person only pasted the wrong thing)
    if (error instanceof PlanSignInError) return fail(400, error.message, { open: error.open });
    // Never the request body: only what failed
    console.error('[ai-plan]', action, 'failed:', action === 'code' ? '(details hidden)' : (error as Error)?.message);
    return fail(500, 'Could not reach the AI program on the AI Studio server. Try again in a moment.');
  }
}
