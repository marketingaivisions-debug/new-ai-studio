import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { ownerDenied, sandboxCreateFailed, sandboxOwnerForRequest } from '@/lib/sandbox/owner';

/**
 * Starts a new sandbox for the signed-in person. Only their own previous sandbox is stopped; other
 * people's keep running. With `projectId` a saved project is being reopened: when their running sandbox
 * holds that very project it is used again (`reused`), which takes a moment instead of half a minute.
 */
export async function POST(request: NextRequest) {
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);

  try {
    const { projectId } = await request.json().catch(() => ({ projectId: null }));
    const running = typeof projectId === 'string' ? await sandboxManager.runningWithProject(who.owner, projectId) : null;
    if (!running) console.log('[create-ai-sandbox-v2] Creating sandbox...');
    const provider = running ?? (await sandboxManager.createSandbox(who.owner));
    const sandboxInfo = provider.getSandboxInfo();
    if (!sandboxInfo) throw new Error('The sandbox stopped while it was being set up');

    console.log('[create-ai-sandbox-v2] Sandbox ready at:', sandboxInfo.url);

    return NextResponse.json({
      success: true,
      reused: !!running,
      sandboxId: sandboxInfo.sandboxId,
      url: sandboxInfo.url,
      provider: sandboxInfo.provider,
      message: 'Sandbox created and Vite React app initialized'
    });
  } catch (error) {
    return sandboxCreateFailed(error, 'create-ai-sandbox-v2');
  }
}
