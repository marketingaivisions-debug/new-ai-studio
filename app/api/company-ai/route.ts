import { NextRequest, NextResponse } from 'next/server';
import { myCompanyAi } from '@/lib/ai/company-ai-server';

export const dynamic = 'force-dynamic';

/** The signed-in person's company AI: whether it's open to them, their token limits and what they used. */
export async function GET(request: NextRequest) {
  return NextResponse.json(await myCompanyAi(request), { headers: { 'Cache-Control': 'no-store' } });
}
