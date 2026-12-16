import { NextRequest, NextResponse } from 'next/server';
import { countAuthUsers, getAuthSettings, getSupabaseContext, listTables, SupabaseError } from '@/lib/cloud/supabase';

export const dynamic = 'force-dynamic';

/** Checks the Supabase connection and returns database + auth status for More, Cloud, Advanced settings. */
export async function POST(request: NextRequest) {
  const ctx = getSupabaseContext(request);
  if (!ctx) {
    return NextResponse.json(
      { connected: false, error: 'Enter a project URL like https://abcdefghijklmnopqrst.supabase.co and its anon key' },
      { status: 400 }
    );
  }

  try {
    const settings = await getAuthSettings(ctx);
    const auth = {
      signupEnabled: !settings.disable_signup,
      emailConfirmation: !settings.mailer_autoconfirm,
      providers: Object.entries(settings.external || {})
        .filter(([, on]) => on)
        .map(([name]) => name),
    };

    let tables = null;
    let users: number | null = null;
    let managementError: string | null = null;
    if (ctx.accessToken) {
      try {
        [tables, users] = await Promise.all([listTables(ctx), countAuthUsers(ctx)]);
      } catch (e) {
        managementError = e instanceof Error ? e.message : 'Management API error';
      }
    }

    return NextResponse.json({
      connected: true,
      ref: ctx.ref,
      canRunSql: !!ctx.accessToken && !managementError,
      managementError,
      auth,
      tables,
      users,
    });
  } catch (e) {
    const status = e instanceof SupabaseError ? e.status : 502;
    return NextResponse.json(
      { connected: false, error: e instanceof Error ? e.message : 'Could not reach Supabase' },
      { status: status >= 400 && status < 600 ? status : 502 }
    );
  }
}
