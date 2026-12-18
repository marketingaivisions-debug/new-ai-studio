/** Settings of the app itself. They stay where they are; the AI isn't asked to write them. */
const CONFIG = new Set(['tailwind.config.js', 'vite.config.js', 'package.json', 'package-lock.json', 'tsconfig.json', 'postcss.config.js']);

/** Code that only makes sense on a server: a request handler, or one that reads a secret */
const SERVER =
  /\bprocess\.env\b|export\s+default\s+(?:async\s+)?(?:function\s*\w*\s*)?\(\s*(?:_?req|request)\b|export\s+(?:async\s+function|const)\s+(?:GET|POST|PUT|PATCH|DELETE)\b|export\s+default\s*\{\s*(?:async\s+)?fetch\b/;

/** A file's path inside the project, however it was written: "/home/user/app/src/App.jsx" and "./src/App.jsx" are both "src/App.jsx" */
export const projectPath = (written: string) =>
  written
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/?(home\/user\/app|vercel\/sandbox)\//, '')
    .replace(/^(\.?\/)+/, '');

/**
 * Where a file the AI wrote belongs in the project. It often leaves "src/" out. Server functions live
 * in "api" at the project's root, where the host looks for them; "api/client.js" with the app's own
 * code is a part of the app like any other.
 */
export function appPath(written: string, content = '') {
  const path = projectPath(written);
  if (path.startsWith('src/') || path.startsWith('public/') || path === 'index.html' || CONFIG.has(path.split('/').pop() ?? '')) return path;
  if (path.startsWith('api/') && SERVER.test(content)) return path;
  return `src/${path}`;
}

/** Files AI Studio puts into every app and keeps up to date: the AI neither sees nor changes them */
export const isStudioFile = (path: string) => /^(public|api)\/studio\//.test(path);
