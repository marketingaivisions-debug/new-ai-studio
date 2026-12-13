import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { ownerDenied, sandboxOwnerForRequest } from '@/lib/sandbox/owner';

// Clears the preview errors of the signed-in person's own sandbox
export async function POST(request: NextRequest) {
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);

  try {
    sandboxManager.person(who.owner).viteErrors = [];

    console.log('[clear-vite-errors-cache] Cache cleared');

    return NextResponse.json({
      success: true,
      message: 'Vite errors cache cleared'
    });

  } catch (error) {
    console.error('[clear-vite-errors-cache] Error:', error);
    return NextResponse.json({
      success: false,
      error: (error as Error).message
    }, { status: 500 });
  }
}
