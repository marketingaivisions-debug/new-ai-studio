import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { ownerDenied, sandboxCreateFailed, sandboxOwnerForRequest } from '@/lib/sandbox/owner';

/**
 * Starts a new sandbox for the signed-in person (a new project). Only their own previous sandbox is
 * stopped; other people's keep running.
 */
export async function POST(request: NextRequest) {
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);

  try {
    console.log('[create-ai-sandbox-v2] Creating sandbox...');
    const provider = await sandboxManager.createSandbox(who.owner);
    const sandboxInfo = provider.getSandboxInfo();
    if (!sandboxInfo) throw new Error('The sandbox stopped while it was being set up');

    console.log('[create-ai-sandbox-v2] Sandbox ready at:', sandboxInfo.url);

    return NextResponse.json({
      success: true,
      sandboxId: sandboxInfo.sandboxId,
      url: sandboxInfo.url,
      provider: sandboxInfo.provider,
      message: 'Sandbox created and Vite React app initialized'
    });
  } catch (error) {
    return sandboxCreateFailed(error, 'create-ai-sandbox-v2');
  }
}
