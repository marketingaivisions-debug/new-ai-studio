import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { ownerDenied, sandboxOwnerForRequest } from '@/lib/sandbox/owner';

export const dynamic = 'force-dynamic';

const VITE_KEY = /^VITE_[A-Z0-9_]{1,60}$/;

/**
 * Adds connector values that are safe in the browser (VITE_*) to the sandbox's .env so the
 * live preview can use them. Secret values never come here: they only exist on the host.
 */
export async function POST(request: NextRequest) {
  // Only the signed-in person's own sandbox
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);
  const provider = await sandboxManager.getReadyProvider(who.owner);
  if (!provider) return NextResponse.json({ ok: false, error: 'No active sandbox' }, { status: 400 });
  const body = await request.json().catch(() => ({}));
  const values: Record<string, string> = {};
  for (const [k, v] of Object.entries(body.values ?? {})) {
    if (VITE_KEY.test(k) && typeof v === 'string' && !/[\r\n]/.test(v) && v.length <= 2000) values[k] = v;
  }
  const remove = new Set<string>((Array.isArray(body.remove) ? body.remove : []).filter((k: unknown) => typeof k === 'string' && VITE_KEY.test(k)));

  let current = '';
  try {
    current = await provider.readFile('.env');
  } catch {
    /* no .env yet */
  }
  const lines = current.split(/\r?\n/).filter((line) => {
    const key = line.split('=')[0]?.trim();
    return line.trim() && !(key in values) && !remove.has(key);
  });
  for (const [k, v] of Object.entries(values)) lines.push(`${k}=${v}`);
  await provider.writeFile('.env', lines.join('\n') + '\n');
  return NextResponse.json({ ok: true, keys: Object.keys(values) });
}
