import { brand } from '@/config/brand';
import { NextRequest, NextResponse } from 'next/server';
import { plansOnServer } from '@/lib/ai/plan-homes';
import { claimCodexAccount } from '@/lib/ai/codex-account';
import { cancelCodexSignIn, codexSignInState, CodexSignInError, signOutCodex, startCodexSignIn } from '@/lib/ai/codex-sign-in';
import { engineStatus } from '@/lib/ai/subscription-engines';
import { planHomeForRequest } from '@/lib/auth/ai-account';
import { aiAuthForRequest, type AiAccess } from '@/lib/auth/server';

export const dynamic = 'force-dynamic';

/**
 * The signed-in person's own Codex (ChatGPT account), when AI plans connect on this server. Always their own
 * private folder, found from their verified sign-in: nobody can connect an account for someone else, or use theirs.
 *
 * GET                               { connected, taken, detail }
 * POST { action: 'start' }          Codex starts its own device sign-in; returns OpenAI's page and a one-time code
 * POST { action: 'poll', flowId }   whether the person finished on OpenAI's page
 * POST { action: 'cancel' }
 * POST { action: 'disconnect' }     Codex's own sign-out, then the folder is deleted
 */

const fail = (status: number, error: string) => NextResponse.json({ success: false, error }, { status });

type SupabaseClient = NonNullable<ReturnType<typeof aiAuthForRequest>>;

async function own(request: NextRequest) {
  if (!plansOnServer()) return { error: fail(404, `On this ${brand.shortName}, Codex connects on the computer that runs it, not here.`) };
  const sb = aiAuthForRequest(request);
  if (!sb) return { error: fail(400, `Codex connects on the server only when ${brand.shortName} sign-in is turned on.`) };
  const plan = await planHomeForRequest(request).catch(() => null);
  if (!plan || !plan.ok || !plan.home) return { error: fail(401, plan && !plan.ok ? plan.error : `Sign in to ${brand.shortName} to continue.`) };
  return { sb, home: plan.home };
}

async function state(sb: SupabaseClient, home: string) {
  const s = await engineStatus('codex', home);
  const verdict = s.signedIn ? await claimCodexAccount(sb, home) : 'ok';
  return { installed: s.installed, connected: !!s.signedIn && verdict !== 'taken', taken: verdict === 'taken', detail: s.detail };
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
  const body = (await request.json().catch(() => null)) as { action?: unknown; flowId?: unknown } | null;
  const action = typeof body?.action === 'string' ? body.action : '';
  if (!['start', 'poll', 'cancel', 'disconnect'].includes(action)) return fail(400, 'Unknown request.');

  if (action === 'start') {
    const { data, error } = await sb.rpc('my_ai_access');
    if (error || !data) return fail(401, `Sign in to ${brand.shortName} to continue.`);
    if ((data as AiAccess).status !== 'approved') return fail(403, 'Your account is not approved yet.');
  }

  try {
    if (action === 'start') return NextResponse.json({ success: true, ...(await startCodexSignIn(home)) });
    if (action === 'cancel') {
      cancelCodexSignIn(home);
      return NextResponse.json({ success: true });
    }
    if (action === 'disconnect') {
      await signOutCodex(home);
      await sb.rpc('release_codex_account');
      return NextResponse.json({ success: true });
    }
    // poll
    const flow = codexSignInState(home, typeof body?.flowId === 'string' ? body.flowId : '');
    if (!flow) return fail(410, 'This sign-in is no longer open. Start again.');
    if (flow.phase !== 'connected') return NextResponse.json({ success: true, ...flow });
    const after = await state(sb, home);
    if (after.taken) {
      // Not theirs to use: sign it out again here so it can't build for them
      await signOutCodex(home);
      return fail(409, `This ChatGPT account is already connected to another ${brand.shortName} account. Each ChatGPT account can belong to one person. Sign in with your own.`);
    }
    return NextResponse.json({ success: true, ...flow, ...after });
  } catch (e) {
    if (e instanceof CodexSignInError) return fail(400, e.message);
    console.error('[codex-plan] failed', e instanceof Error ? e.message : '');
    return fail(500, 'Something went wrong. Try again.');
  }
}
