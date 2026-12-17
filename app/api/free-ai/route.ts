import { NextRequest, NextResponse } from 'next/server';
import { myFreeAi } from '@/lib/ai/free-ai-server';

export const dynamic = 'force-dynamic';

/** The signed-in person's Free AI: whether it's open to them, their daily limit and today's count. */
export async function GET(request: NextRequest) {
  return NextResponse.json(await myFreeAi(request), { headers: { 'Cache-Control': 'no-store' } });
}
