/**
 * What can be found out about finished code without an AI: does each file read as code, are its icons real, do its
 * pictures exist. Seen live on 2026-12-30: `<divclassName=` kept a whole shop from showing.
 */
import * as esbuild from 'esbuild';

type Files = Record<string, string>;

/** Company logos lucide-react no longer has: importing one keeps the whole app from starting */
const NO_ICON = new Set(
  'Facebook Twitter Instagram Linkedin Youtube Github Gitlab Figma Slack Dribbble Chrome Twitch Codepen Codesandbox Framer Trello Pocket'
    .split(' ')
    .flatMap((n) => [n, `${n}Icon`, `Lucide${n}`]),
);

/** Mistakes in these files, in words the AI can act on */
export async function codeMistakes(files: Files): Promise<string[]> {
  const found = await Promise.all(
    Object.entries(files)
      .filter(([path]) => /\.[jt]sx?$/.test(path))
      .map(async ([path, code]) => {
        const out: string[] = [];
        try {
          await esbuild.transform(code, { loader: path.endsWith('.ts') ? 'ts' : path.endsWith('.tsx') ? 'tsx' : 'jsx', jsx: 'automatic', logLevel: 'silent' });
        } catch (error) {
          // Only mistakes in the code count, not trouble starting the checker
          const first = (error as esbuild.TransformFailure).errors?.[0];
          if (first?.location) out.push(`${path} does not run, line ${first.location.line}: ${first.text}. The line is: ${first.location.lineText.trim().slice(0, 200)}`);
        }
        for (const m of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]lucide-react['"]/g)) {
          const gone = m[1].split(',').map((n) => n.trim().split(/\s+as\s+/)[0]).filter((n) => NO_ICON.has(n));
          if (gone.length) out.push(`${path} uses icons that lucide-react does not have: ${gone.join(', ')}. Use the name as text, or another icon such as Globe, Mail or Share2`);
        }
        return out;
      }),
  );
  return found.flat();
}

const PHOTO = /https:\/\/images\.unsplash\.com\/photo-[\w-]+(?:\?[^\s"'`)<>\\]*)?/g;
const photoId = (url: string) => url.split('?')[0];

/** Photo addresses the AI remembered wrongly show as a broken picture: another photo of the same app takes their place */
export async function withoutDeadPhotos(files: Files): Promise<Files> {
  const urls = new Map<string, string>();
  for (const code of Object.values(files)) for (const m of code.matchAll(PHOTO)) urls.set(photoId(m[0]), m[0]);
  const ids = [...urls.keys()].slice(0, 40);
  const states = await Promise.all(
    ids.map((id) => fetch(urls.get(id)!, { method: 'HEAD', signal: AbortSignal.timeout(4000) }).then((r) => (r.status === 404 ? 'gone' : r.ok ? 'there' : 'unknown'), () => 'unknown')),
  );
  const gone = ids.filter((_, i) => states[i] === 'gone');
  const there = ids.filter((_, i) => states[i] === 'there');
  if (!gone.length || !there.length) return {};
  const changed: Files = {};
  for (const [path, code] of Object.entries(files)) {
    let next = code;
    gone.forEach((id, i) => {
      // One from the same file fits best
      const near = there.filter((t) => code.includes(t));
      const pool = near.length ? near : there;
      next = next.split(id).join(pool[i % pool.length]);
    });
    if (next !== code) changed[path] = next;
  }
  return changed;
}
