import { brand } from '@/config/brand';
import { NextRequest, NextResponse } from 'next/server';
import { isUserId, planHomeFor, plansOnServer } from '@/lib/ai/plan-homes';
import { signOutPlan } from '@/lib/ai/plan-sign-in';
import { forgetPlanStatus } from '@/lib/auth/ai-account';
import { authForRequest } from '@/lib/auth/server';

export const dynamic = 'force-dynamic';

/**
 * Admin → Users: sign a person's AI plan out on this server (AI_STUDIO_PLAN_SIGN_IN=server), for example
 * when they leave or connected the wrong account. It also frees their AI account, so its owner can connect
 * it again. POST { userId }.
 *
 * The database function checks the admin may manage AI accounts (and, for another admin, is a Super Admin),
 * marks the plan signed out and records it in the activity log; only then is the sign-in removed from the
 * server, with the program's own sign-out. Admins can sign a plan out, never in: each person connects
 * their own plan.
 */
const fail = (status: number, error: string) => NextResponse.json({ success: false, error }, { status });

export async function POST(request: NextRequest) {
  if (!plansOnServer()) return fail(404, 'AI plans don’t connect on this server, so there is nothing to sign out here.');
  const sb = authForRequest(request);
  if (!sb) return fail(400, `${brand.shortName} sign-in is turned off.`);

  let userId: unknown;
  try {
    userId = (await request.json())?.userId;
  } catch {
    return fail(400, 'Unknown request.');
  }
  if (!isUserId(userId)) return fail(400, 'Unknown user.');

  const { error } = await sb.rpc('admin_sign_out_ai_plan', { p_user: userId });
  if (error) return fail(403, error.message || 'You can’t sign out this person’s AI plan.');

  const home = planHomeFor(userId);
  try {
    await signOutPlan(home);
  } catch (e) {
    console.error('[admin/ai-plan] sign-out failed:', (e as Error)?.message);
    return fail(500, 'Marked as signed out, but the sign-in could not be removed from the server. Try again.');
  } finally {
    forgetPlanStatus(home);
  }
  return NextResponse.json({ success: true });
}
