import { NextRequest, NextResponse } from 'next/server';
import { authForRequest } from '@/lib/auth/server';
import { rememberGuestPreview } from '@/lib/preview/guest-previews';
import { createPreview, dropPreview, previewPath, writePreviewFile } from '@/lib/preview/store';
import { isSafeProjectPath } from '@/lib/projects/server';
import { starterFiles } from '@/lib/sandbox/providers/studio-provider';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VITE_KEY = /^VITE_[A-Z0-9_]{1,60}$/;

/**
 * A preview of a project in the account an admin is visiting. It is a preview of its own: not the customer's,
 * and not the admin's, whose open app stays as it is. The database decides whether the visit is good.
 */
export async function POST(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return NextResponse.json({ error: 'Sign-in is off.' }, { status: 400 });
  const body = await request.json().catch(() => null);
  const visit = typeof body?.visit === 'string' && UUID.test(body.visit) ? body.visit : null;
  const projectId = typeof body?.projectId === 'string' && UUID.test(body.projectId) ? body.projectId : null;
  if (!visit || !projectId) return NextResponse.json({ error: 'Unknown project' }, { status: 400 });

  const { data: open } = await sb.rpc('guest_current');
  if (open?.id !== visit) return NextResponse.json({ error: 'This guest visit has ended.' }, { status: 403 });
  const { data: project, error } = await sb.rpc('guest_project', { p_visit: visit, p_project: projectId });
  if (error) return NextResponse.json({ error: error.message }, { status: error.code === 'P0002' ? 404 : 403 });

  const saved = Object.entries((project.files ?? {}) as Record<string, unknown>).filter(
    (f): f is [string, string] => typeof f[1] === 'string' && isSafeProjectPath(f[0])
  );
  if (!saved.length) return NextResponse.json({ error: 'This project has no saved code yet.' }, { status: 404 });

  const rec = createPreview(null, true);
  try {
    // The same start as the builder's: the app's own files over the starter ones
    for (const [p, text] of [...Object.entries(starterFiles()), ...saved]) writePreviewFile(rec, p, text);
    const env = Object.entries((project.public_values ?? {}) as Record<string, unknown>)
      .filter(([k, v]) => VITE_KEY.test(k) && typeof v === 'string' && !/[\r\n]/.test(v))
      .map(([k, v]) => `${k}=${v}`);
    if (env.length) writePreviewFile(rec, '.env', env.join('\n') + '\n');
  } catch (e) {
    dropPreview(rec.id);
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
  rememberGuestPreview(visit, projectId, rec.id, open.expires_at);
  return NextResponse.json({ url: previewPath(rec.id) });
}
