import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { authForRequest } from '@/lib/auth/server';
import { previewOwner } from '@/lib/auth/visit-server';
import { readProjectFiles, refreshThumbnail } from '@/lib/projects/server';
import { serverPreviewUrl } from '@/lib/preview/store';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Saves the app in the active sandbox to the signed-in person's projects, so it shows on the
 * home page and can be opened again later. Creates the project the first time (returns its id),
 * then updates the same one. The preview picture is taken after the answer is sent.
 */
export async function POST(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return NextResponse.json({ error: 'Sign-in is off, so projects are not saved.' }, { status: 400 });
  const { data: auth } = await sb.auth.getUser();
  const user = auth.user;
  if (!user) return NextResponse.json({ error: 'Sign in again to save your project.' }, { status: 401 });

  // The app in this person's own sandbox (keyed by the user id the sign-in service just confirmed)
  const owner = previewOwner(request, user.id);
  await sandboxManager.revive(owner).catch(() => {});
  const provider = sandboxManager.getProvider(owner);
  if (!provider) return NextResponse.json({ error: 'There is no app to save yet.' }, { status: 400 });

  const body = await request.json().catch(() => ({}));
  // Each person has one sandbox. When it was replaced meanwhile (another project in another tab, or it
  // ended), its files are not this project's, and saving them would overwrite the project with them.
  const me = sandboxManager.person(owner);
  if (typeof body.sandboxId === 'string' && body.sandboxId !== me.sandboxId) {
    return NextResponse.json({ error: 'The preview now holds something else, so this was not saved. Open the project again.' }, { status: 409 });
  }
  const projectId = typeof body.projectId === 'string' && UUID.test(body.projectId) ? body.projectId : null;
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
  const prompt = typeof body.prompt === 'string' ? body.prompt.slice(0, 2000) : null;

  try {
    const files = await readProjectFiles(provider);
    const fileCount = Object.keys(files).length;
    if (!fileCount) return NextResponse.json({ error: 'The app has no files yet.' }, { status: 400 });

    let id = projectId;
    if (id) {
      const { data, error } = await sb
        .from('projects')
        .update({ files, file_count: fileCount, last_opened_at: new Date().toISOString() })
        .eq('id', id)
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!data) id = null; // deleted meanwhile, or not this person's: save as a new project
    }
    if (!id) {
      const { data, error } = await sb
        .from('projects')
        .insert({ name: name || 'Untitled project', prompt, files, file_count: fileCount })
        .select('id')
        .single();
      if (error) throw error;
      id = data.id as string;
    }

    if (me.provider === provider) me.projectId = id;

    const address = provider.getSandboxUrl?.();
    const url = address ? serverPreviewUrl(address) : null;
    if (url) {
      // Give the preview a moment to reload with the new code, then take its picture
      const savedId = id!;
      setTimeout(() => {
        refreshThumbnail(sb, user.id, savedId, url).catch((e) => console.warn('[projects] thumbnail:', e?.message));
      }, 2500);
    }
    return NextResponse.json({ id, fileCount });
  } catch (e: any) {
    const message = e?.message || 'Saving failed';
    const status = /200 projects|^Account limit reached/.test(message) ? 409 : /row-level security|permission/i.test(message) ? 403 : 500;
    if (status === 500) console.error('[projects/save]', e);
    return NextResponse.json({ error: status === 403 ? 'You cannot save projects on this device. Sign in again.' : message }, { status });
  }
}
