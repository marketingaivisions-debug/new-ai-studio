import { NextRequest, NextResponse } from 'next/server';
import { engineStatus, subscriptionsAllowed, type EngineStatus } from '@/lib/ai/subscription-engines';
import { authForRequest } from '@/lib/auth/server';

export const dynamic = 'force-dynamic';

/**
 * Link what Claude Code on this computer reports to the signed-in Lumen account, so admins can
 * see who is connected. Only the Claude email, plan and sign-in method are stored, never a login.
 */
async function reportClaudeConnection(request: NextRequest, s: EngineStatus) {
  const sb = authForRequest(request);
  if (!sb) return false;
  const state = !s.installed ? 'not_installed' : s.signedIn === false ? 'signed_out' : s.account?.usesApiKey ? 'api_key' : s.signedIn ? 'connected' : null;
  if (!state) return false;
  const { error } = await sb.rpc('report_claude_connection', {
    p_state: state,
    p_email: s.account?.email ?? null,
    p_plan: s.account?.plan ?? null,
    p_method: s.account?.method ?? null,
  });
  return !error;
}

/** Whether this computer's Claude Code / Codex programs are installed and signed in. */
export async function GET(request: NextRequest) {
  const allowed = subscriptionsAllowed(request);
  if (!allowed.ok) {
    return NextResponse.json({ allowed: false, reason: allowed.reason });
  }
  const [claudeCode, codex] = await Promise.all([engineStatus('claude-code'), engineStatus('codex')]);
  const linked = await reportClaudeConnection(request, claudeCode).catch(() => false);
  return NextResponse.json({ allowed: true, claudeCode, codex, linked });
}
