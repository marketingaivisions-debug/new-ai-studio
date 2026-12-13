import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { getSupabaseContext } from '@/lib/cloud/supabase';
import { ownerDenied, sandboxOwnerForRequest } from '@/lib/sandbox/owner';

export const dynamic = 'force-dynamic';

/**
 * Wires the active sandbox app to the user's Supabase project:
 * writes src/lib/supabase.js + .env and installs @supabase/supabase-js.
 * Only the public anon/publishable key goes into the app (never the access token).
 */
export async function POST(request: NextRequest) {
  const ctx = getSupabaseContext(request);
  if (!ctx) {
    return NextResponse.json({ success: false, error: 'Supabase is not connected' }, { status: 400 });
  }

  // Only the signed-in person's own sandbox
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);
  const provider = await sandboxManager.getReadyProvider(who.owner);
  if (!provider) {
    return NextResponse.json({ success: false, error: 'No active sandbox' }, { status: 400 });
  }

  const client = `import { createClient } from '@supabase/supabase-js';

// Connected by Lumen Cloud. The anon/publishable key is safe to use in the browser;
// your data is protected by Row Level Security policies.
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || ${JSON.stringify(ctx.url)};
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || ${JSON.stringify(ctx.anonKey)};

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { persistSession: true, autoRefreshToken: true },
});
`;
  const env = `VITE_SUPABASE_URL=${ctx.url}\nVITE_SUPABASE_ANON_KEY=${ctx.anonKey}\n`;

  try {
    await provider.writeFile('src/lib/supabase.js', client);
    await provider.writeFile('.env', env);
    const install = await provider.installPackages(['@supabase/supabase-js']);
    return NextResponse.json({
      success: true,
      installed: !!install?.success,
      message: install?.success ? 'Supabase client added to your app' : 'Client file written; package install reported a problem',
    });
  } catch (e) {
    return NextResponse.json({ success: false, error: e instanceof Error ? e.message : 'Failed to update sandbox' }, { status: 500 });
  }
}
