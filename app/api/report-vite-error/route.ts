import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { ownerDenied, sandboxOwnerForRequest } from '@/lib/sandbox/owner';

// Preview errors are kept with the reporting person's own sandbox
export async function POST(request: NextRequest) {
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);

  try {
    const { error, file, type = 'runtime-error' } = await request.json();

    if (!error) {
      return NextResponse.json({
        success: false,
        error: 'Error message is required'
      }, { status: 400 });
    }

    // Parse the error to extract useful information
    const errorObj: any = {
      type,
      message: error,
      file: file || 'unknown',
      timestamp: new Date().toISOString()
    };

    // Extract import information if it's an import error
    const importMatch = error.match(/Failed to resolve import ['"]([^'"]+)['"] from ['"]([^'"]+)['"]/);
    if (importMatch) {
      errorObj.type = 'import-error';
      errorObj.import = importMatch[1];
      errorObj.file = importMatch[2];
    }

    // Add to this person's errors, keeping only the last 50
    const me = sandboxManager.person(who.owner);
    me.viteErrors.push(errorObj);
    if (me.viteErrors.length > 50) {
      me.viteErrors = me.viteErrors.slice(-50);
    }

    console.log('[report-vite-error] Error reported:', errorObj);

    return NextResponse.json({
      success: true,
      message: 'Error reported successfully',
      error: errorObj
    });

  } catch (error) {
    console.error('[report-vite-error] Error:', error);
    return NextResponse.json({
      success: false,
      error: (error as Error).message
    }, { status: 500 });
  }
}
