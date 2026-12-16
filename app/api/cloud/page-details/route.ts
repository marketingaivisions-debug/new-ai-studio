import { NextRequest, NextResponse } from 'next/server';
import { readSeo } from '@/lib/cloud/seo';
import { ownerDenied, sandboxOwnerForRequest } from '@/lib/sandbox/owner';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';

export const dynamic = 'force-dynamic';

/** What the app in the person's own preview says about itself: its title, description, icon and share picture. */
export async function GET(request: NextRequest) {
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);
  const html = await sandboxManager.getProvider(who.owner)?.readFile('index.html').catch(() => '');
  return NextResponse.json({ details: html ? readSeo(html) : null });
}
