import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { ownerDenied, sandboxCreateFailed, sandboxOwnerForRequest } from '@/lib/sandbox/owner';

/**
 * Older entry point, kept for compatibility (the app itself uses /api/create-ai-sandbox-v2). It used to
 * keep one sandbox for the whole server; now it returns the signed-in person's own sandbox, starting one
 * for them when they have none.
 */
export async function POST(request: NextRequest) {
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);

  try {
    const provider = await sandboxManager.ensureSandbox(who.owner);
    const sandboxInfo = provider.getSandboxInfo();
    if (!sandboxInfo) throw new Error('The sandbox stopped while it was being set up');
    return NextResponse.json({
      success: true,
      sandboxId: sandboxInfo.sandboxId,
      url: sandboxInfo.url,
      message: 'Sandbox ready'
    });
  } catch (error) {
    return sandboxCreateFailed(error, 'create-ai-sandbox');
  }
}
