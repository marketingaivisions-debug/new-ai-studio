import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { BASE_PACKAGE_JSON } from '@/lib/sandbox/providers/local-provider';
import { authForRequest } from '@/lib/auth/server';
import { isSafeProjectPath } from '@/lib/projects/server';
import { isStudioFile } from '@/lib/ai/app-files';
import { MAX_FILE_CHARS } from '@/lib/ai/edit-context';
import { ownerDenied, sandboxOwnerForRequest } from '@/lib/sandbox/owner';
import { withStudioBridge } from '@/lib/sandbox/studio-bridge';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PACKAGE_NAME = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i;
/**
 * Settings that belong to the sandbox, not to the project. The lock file describes the sandbox's own
 * package.json. A saved Vite config from another kind of sandbox (say, made on someone's computer)
 * listens only there and refuses the preview's address, so the project would never show.
 */
const belongsToSandbox = (p: string, content: string) => p === 'package-lock.json' || (/^vite\.config\.\w+$/.test(p) && !content.includes('.e2b.app'));
const CONFIG = /^(vite|postcss|tailwind)\.config\.\w+$/;
/** Files the AI reads when it changes an app */
const FOR_AI = /\.(jsx?|tsx?|css)$/;
/** What the preview itself needs to run, whatever the project says */
const KEEP = /^(index\.html|package(-lock)?\.json|(vite|postcss|tailwind)\.config\.\w+)$/;

/** Waits until the preview's address shows a page, so people don't get the "not ready" one. At most 15 seconds. */
async function pageAnswers(url: string | null) {
  if (!url) return;
  for (const end = Date.now() + 15_000; Date.now() < end; await new Promise((r) => setTimeout(r, 400))) {
    const ok = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) }).then((r) => r.ok, () => false);
    if (ok) return;
  }
  console.warn('[projects/restore] the preview did not answer in time');
}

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
  const me = sandboxManager.person(who.owner);
  // With another project in it (opened in another tab meanwhile), this one must not be written over it
  if (!provider || (typeof body.sandboxId === 'string' && body.sandboxId !== me.sandboxId)) {
    return NextResponse.json({ error: 'The preview stopped before your project was in it. Open it again.' }, { status: 409 });
  }

  const { data: project, error } = await sb
    .from('projects')
    .select('id, name, prompt, files, file_count, site_id, backend_id')
    .eq('id', projectId)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!project) return NextResponse.json({ error: 'This project was not found. It may have been deleted.' }, { status: 404 });

  // Until everything is in, the sandbox holds half a project
  if (me.provider === provider) me.projectId = null;

  try {
    const files = (project.files || {}) as Record<string, string>;
    const written: string[] = [];
    const skipped: string[] = [];
    let packageJson: string | null = null;
    const todo: [string, string][] = [];
    for (const [p, content] of Object.entries(files)) {
      if (typeof content !== 'string' || !isSafeProjectPath(p)) continue;
      // the sandbox keeps its own package.json; the extra packages are installed below
      if (p === 'package.json') packageJson = content;
      else if (!belongsToSandbox(p, content)) todo.push([p, content]);
    }
    const writeNext = async () => {
      for (let next = todo.shift(); next; next = todo.shift()) {
        const [p, content] = next;
        try {
          // Writing a configuration file restarts the preview server, so only when it differs
          const body = /^vite\.config\.\w+$/.test(p) ? withStudioBridge(content) : content;
          const same = CONFIG.test(p) && (await provider.readFile(p).catch(() => '')).trim() === body.trim();
          if (!same) await provider.writeFile(p, body);
          written.push(p);
        } catch (e) {
          // The sandbox refuses some configuration that runs code; it keeps its own copy of that
          skipped.push(p);
          console.warn(`[projects/restore] kept the sandbox's ${p}:`, (e as Error).message);
        }
      }
    };
    await Promise.all(Array.from({ length: 8 }, writeNext));
    // Part of the app missing means it isn't open: working on, and saving, would lose that part
    const lost = skipped.filter((p) => !CONFIG.test(p));
    if (lost.length) throw new Error(`${lost.length === 1 ? 'One file' : `${lost.length} files`} of the project could not be opened. Try again.`);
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
    const ownPreview = provider.getSandboxInfo()?.provider === 'studio';
    if (ownPreview && packageJson) {
      // AI Studio's own preview takes the project's packages with their versions; nothing to install or wait for
      await provider.writeFile('package.json', packageJson);
    } else {
      if (packages.length) {
        const result = await provider.installPackages(packages);
        if (!result?.success) console.warn('[projects/restore] package install:', result?.stderr);
      }
      await pageAnswers(provider.getSandboxUrl());
    }

    // The AI reads the app from here, so the first change after reopening already knows every file
    const cache = me.provider === provider ? me.sandboxState?.fileCache : null;
    if (cache) {
      const lastModified = Date.now();
      cache.files = Object.fromEntries(
        written
          .filter((p) => FOR_AI.test(p) && !isStudioFile(p) && files[p].length < MAX_FILE_CHARS)
          .map((p) => [p, { content: files[p], lastModified }])
      );
      cache.lastSync = lastModified;
      me.projectId = projectId;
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
