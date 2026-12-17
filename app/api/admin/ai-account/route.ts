import { NextRequest, NextResponse } from 'next/server';
import { isUserId, planHomeFor, plansOnServer } from '@/lib/ai/plan-homes';
import { signOutPlan } from '@/lib/ai/plan-sign-in';
import { forgetPlanStatus } from '@/lib/auth/ai-account';
import { authForRequest } from '@/lib/auth/server';

export const dynamic = 'force-dynamic';

/**
 * Admin → Users, the Owner only: which AI account a person uses.
 *
 *   POST { userId, email }               assign it; answers { status: 'taken', holder_email, ... } when someone else has it
 *   POST { userId, email, move: true }   move it here from whoever has it
 *   POST { userId, action: 'remove' }    take the assignment away
 *
 * The database functions (owner_assign_ai_account, owner_unassign_ai_account) check the caller is the Owner
 * and keep one AI account to one person. When an account moves, or the person was signed in to another
 * one, they name who must be signed out; that happens here, with the program's own sign-out. The Owner
 * never signs anyone in: the person connects the assigned account themselves, with their own code.
 */
const fail = (status: number, error: string) => NextResponse.json({ success: false, error }, { status });

type Result = { status: 'assigned' | 'moved' | 'unchanged' | 'taken'; sign_out?: string[]; [key: string]: unknown };

export async function POST(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return fail(400, 'AI Studio sign-in is turned off.');

  let body: { userId?: unknown; email?: unknown; move?: unknown; action?: unknown };
  try {
    body = (await request.json()) ?? {};
  } catch {
    return fail(400, 'Unknown request.');
  }
  if (!isUserId(body.userId)) return fail(400, 'Unknown user.');
  const userId = body.userId;

  if (body.action === 'remove') {
    const { error } = await sb.rpc('owner_unassign_ai_account', { p_user: userId });
    if (error) return fail(error.code === '42501' ? 403 : 400, error.message || 'Couldn’t take the AI account away.');
    return NextResponse.json({ success: true, status: 'removed' });
  }

  if (typeof body.email !== 'string' || !body.email.trim() || body.email.length > 254) {
    return fail(400, 'Enter the email address of the AI account.');
  }
  const { data, error } = await sb.rpc('owner_assign_ai_account', {
    p_user: userId,
    p_email: body.email,
    p_move: body.move === true,
  });
  if (error) return fail(error.code === '42501' ? 403 : 400, error.message || 'Couldn’t assign the AI account.');
  const result = (data ?? {}) as Result;

  // The database already shows them signed out; now the sign-in itself leaves the server
  let signOutFailed = false;
  if (plansOnServer()) {
    for (const id of (result.sign_out ?? []).filter(isUserId)) {
      const home = planHomeFor(id);
      try {
        await signOutPlan(home);
      } catch (e) {
        signOutFailed = true;
        console.error('[admin/ai-account] sign-out failed:', (e as Error)?.message);
      } finally {
        forgetPlanStatus(home);
      }
    }
  }

  return NextResponse.json({ success: true, ...result, signOutFailed });
}
