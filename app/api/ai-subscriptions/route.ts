import { NextRequest, NextResponse } from 'next/server';
import { planMode } from '@/lib/ai/plan-homes';
import { engineStatus, subscriptionsAllowed } from '@/lib/ai/subscription-engines';
import { planHomeForRequest, reportPlanConnection } from '@/lib/auth/ai-account';

export const dynamic = 'force-dynamic';

/**
 * Whether the AI program is installed and signed in: on this computer, or, when AI plans connect on this
 * server, in the signed-in person's own folder there. What it reports (account email, plan, sign-in method,
 * never a login) is linked to their AI Studio account so admins can see who is connected.
 */
export async function GET(request: NextRequest) {
  const allowed = subscriptionsAllowed(request);
  if (!allowed.ok) {
    return NextResponse.json({ allowed: false, reason: allowed.reason });
  }
  const mode = planMode();
  const plan = await planHomeForRequest(request);
  if (!plan.ok) return NextResponse.json({ allowed: false, reason: plan.error });
  const [claudeCode, codex] = await Promise.all([
    engineStatus('claude-code', plan.home),
    // On this server: the person's own ChatGPT account, in their own Codex folder (app/api/codex-plan)
    engineStatus('codex', mode === 'server' ? plan.home : null),
  ]);
  const linked = await reportPlanConnection(request, claudeCode).catch(() => false);
  return NextResponse.json({ allowed: true, mode, claudeCode, codex, linked });
}
