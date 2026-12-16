import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { BASE_PACKAGE_JSON } from '@/lib/sandbox/providers/local-provider';
import { authForRequest } from '@/lib/auth/server';
import { isSafeProjectPath } from '@/lib/projects/server';
import { ownerDenied, sandboxOwnerForRequest } from '@/lib/sandbox/owner';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PACKAGE_NAME = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i;
/** What the preview itself needs to run, whatever the project says */
const KEEP = /^(index\.html|package(-lock)?\.json|(vite|postcss|tailwind)\.config\.\w+)$/;

/**
 * Opens a saved project: writes its files into the fresh sandbox and installs the extra
 * packages its package.json lists. Only the owner can open a project (row-level security).
 * With `replace` the project is open already and its saved files changed (a sync with GitHub):
 * files the saved project no longer has leave the sandbox too.
 */
export async function POST(request: NextRequest) {
  const sb = authForRequest(request);
  if (!sb) return NextResponse.json({ error: 'Sign-in is off, so projects are not available.' }, { status: 400 });

  const body = await request.json().catch(() => ({}));
  const projectId = typeof body.projectId === 'string' && UUID.test(body.projectId) ? body.projectId : null;
  if (!projectId) return NextResponse.json({ error: 'Unknown project' }, { status: 400 });

  // Into the signed-in person's own sandbox (waiting for it if it is still being prepared)
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);
  const provider = await sandboxManager.getReadyProvider(who.owner);
  if (!provider) return NextResponse.json({ error: 'The sandbox is not ready yet.' }, { status: 409 });

  const { data: project, error } = await sb
    .from('projects')
    .select('id, name, prompt, files, file_count, site_id, backend_id')
    .eq('id', projectId)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!project) return NextResponse.json({ error: 'This project was not found. It may have been deleted.' }, { status: 404 });

  try {
    const files = (project.files || {}) as Record<string, string>;
    const written: string[] = [];
    const skipped: string[] = [];
    let packageJson: string | null = null;
    for (const [p, content] of Object.entries(files)) {
      if (typeof content !== 'string' || !isSafeProjectPath(p)) continue;
      if (p === 'package.json') {
        packageJson = content;
        continue; // the sandbox keeps its own package.json; the extra packages are installed below
      }
      try {
        await provider.writeFile(p, content);
        written.push(p);
      } catch (e) {
        // The sandbox refuses some files (e.g. configuration that runs code); keep its own copy
        skipped.push(p);
        console.warn(`[projects/restore] kept the sandbox's ${p}:`, (e as Error).message);
      }
    }
    if (!written.length && skipped.length) throw new Error('None of the saved files could be written to the sandbox.');
    if (body.replace === true && written.length) {
      const there = (await provider.listFiles()).map((p) => p.replace(/\\/g, '/').replace(/^\.\//, ''));
      for (const p of there) if (isSafeProjectPath(p) && !KEEP.test(p) && files[p] === undefined) await provider.deleteFile(p);
    }

    let packages: string[] = [];
    if (packageJson) {
      try {
        const pkg = JSON.parse(packageJson);
        const base = Object.keys(BASE_PACKAGE_JSON.dependencies);
        packages = Object.keys({ ...(pkg.dependencies || {}) }).filter((n) => PACKAGE_NAME.test(n) && !base.includes(n)).slice(0, 40);
      } catch {}
    }
    if (packages.length) {
      const result = await provider.installPackages(packages);
      if (!result?.success) console.warn('[projects/restore] package install:', result?.stderr);
    }

    await sb.from('projects').update({ last_opened_at: new Date().toISOString() }).eq('id', projectId);

    return NextResponse.json({
      id: project.id,
      name: project.name,
      prompt: project.prompt,
      siteId: project.site_id,
      backendId: project.backend_id ?? null,
      files: written,
      packages,
    });
  } catch (e) {
    console.error('[projects/restore]', e);
    return NextResponse.json({ error: (e as Error).message || 'Opening the project failed' }, { status: 500 });
  }
}
