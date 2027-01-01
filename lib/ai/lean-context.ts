/**
 * What AI STUDIO CORE reads for a change: the list of files, package.json, and in full only the few files the request
 * is about. It opens any other file itself with read_file (lib/ai/lean-build.ts). Sending the whole app with every
 * message is what used up people's tokens.
 *
 * Plain functions, so they can be tested (tests/token-saving.test.mjs).
 */

/** Never sent: lock files, installed packages, built files, pictures and fonts */
const IGNORED_DIR = /(^|\/)(node_modules|\.git|dist|build|\.next)\//;
const IGNORED_FILE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$|\.(svg|png|jpe?g|webp|gif|avif|ico|woff2?|ttf|otf|eot|mp[34]|webm|pdf|zip)$/i;
/** The browser tab icon the AI draws itself: a few lines of text with the app's colour in it */
export const TAB_ICON = 'public/favicon.svg';
export const isIgnoredFile = (path: string) => path !== TAB_ICON && (IGNORED_DIR.test(path) || IGNORED_FILE.test(path));

export const MAX_RELEVANT_FILES = 5;
const MIN_RELEVANT_FILES = 2;
/** About 25,000 tokens for the relevant files together; the most relevant one always goes in */
const MAX_RELEVANT_CHARS = 100_000;
/** Longer files are data, not code: only their start is shown */
export const MAX_SHOWN_CHARS = 60_000;
export const MAX_HISTORY_TURNS = 6;

// ---------------------------------------------------------------- inline pictures

const INLINE_DATA = /data:[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[a-z0-9=-]+)*;base64,[A-Za-z0-9+/=]{100,}/gi;
/** Text from outside, such as a copied website, without its inline pictures */
export const withoutPictures = (text: string) => text.replace(INLINE_DATA, '[picture]');
const KEPT = /data:inline-(\d+)/g;

/** Takes inline base64 data out of the files; `restore` puts it back into whatever is saved */
export function withoutInlineData(files: Record<string, string>): { files: Record<string, string>; restore: (code: string) => string } {
  const kept: string[] = [];
  const out: Record<string, string> = {};
  for (const [path, content] of Object.entries(files)) {
    out[path] = content.replace(INLINE_DATA, (data) => `data:inline-${kept.push(data) - 1}`);
  }
  return { files: out, restore: (code) => code.replace(KEPT, (all, n) => kept[Number(n)] ?? all) };
}

// ---------------------------------------------------------------- choosing the files

const ENTRY = /^src\/(App|index|main)\.[jt]sx?$/;
const APP = /^src\/App\.[jt]sx?$/;
const CONFIG = /(^|\/)((vite|tailwind|postcss)\.config\.[cm]?[jt]s|package\.json|tsconfig[^/]*\.json)$/;
/** Words in nearly every request, which say nothing about where the change is */
const COMMON = new Set(
  'this that with from have make made want need please change changes changed update updated page site website your they them then there here will would should could into more some what when where which file files code error show shows preview fix keep everything else component components button color colour text jsx tsx src import export default'.split(' '),
);

const wordsOf = (s: string) => [...new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].filter((w) => !COMMON.has(w));

/**
 * The 2 to 5 files a request is about: those it names, those whose name or code has its words, those changed lately
 * (newest first in `recent`), and the app's main file.
 */
export function relevantFiles(files: Record<string, string>, request: string, recent: string[] = [], { maxFiles = MAX_RELEVANT_FILES, maxChars = MAX_RELEVANT_CHARS } = {}): string[] {
  const words = wordsOf(request);
  const asked = request.toLowerCase();
  const scored = Object.entries(files)
    .filter(([path]) => !CONFIG.test(path) && !isIgnoredFile(path))
    .map(([path, content]) => {
      const lower = path.toLowerCase();
      const name = lower.split('/').pop()!.replace(/\.[^.]+$/, '');
      const code = content.toLowerCase();
      let score = 0;
      if (asked.includes(lower) || asked.includes(lower.replace(/^src\//, ''))) score += 200;
      else if (asked.includes(lower.split('/').pop()!)) score += 120;
      for (const w of words) {
        if (name.includes(w) || (name.length > 3 && w.includes(name))) score += 40;
        else if (lower.includes(w)) score += 15;
        if (code.includes(w)) score += 4;
      }
      const at = recent.indexOf(path);
      if (at !== -1) score += Math.max(6, 18 - at * 3);
      if (APP.test(path)) score += 30;
      else if (ENTRY.test(path)) score += 1;
      return { path, score, size: Math.min(content.length, MAX_SHOWN_CHARS) };
    })
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));

  const picked: string[] = [];
  let used = 0;
  for (const f of scored) {
    if (picked.length >= maxFiles) break;
    if (picked.length >= MIN_RELEVANT_FILES && f.score < 4) break;
    if (picked.length && used + f.size > maxChars) continue;
    picked.push(f.path);
    used += f.size;
  }
  // Always in the same order, so an unchanged choice reads the same to the provider's cache
  return picked.sort();
}

// ---------------------------------------------------------------- as text

/** The part that stays the same from one message to the next */
export function structureText(files: Record<string, string>): string {
  const paths = Object.keys(files).filter((p) => !isIgnoredFile(p)).sort();
  const pkg = files['package.json'];
  return `THE APP'S FILES\n${paths.join('\n')}${pkg ? `\n\npackage.json (read only)\n${pkg.trim()}` : ''}`;
}

export function fileText(path: string, content: string): string {
  const cut = content.length > MAX_SHOWN_CHARS;
  return `<file path="${path}">\n${cut ? content.slice(0, MAX_SHOWN_CHARS) : content}\n</file>${cut ? `\n(${path} is longer; only its start is shown.)` : ''}`;
}

export const filesText = (files: Record<string, string>, paths: string[]) =>
  `THE FILES THIS REQUEST IS MOST LIKELY ABOUT (complete and up to date)\n\n${paths.map((p) => fileText(p, files[p])).join('\n\n')}`;

// ---------------------------------------------------------------- the conversation

export interface Turn {
  role: 'user' | 'assistant';
  content: string;
}

/** An old answer without its code, so files written long ago are not sent again and again */
export function withoutCode(text: string): string {
  return text
    .replace(/<(file|edit) path="[^"]+">[\s\S]*?(?:<\/\1>|$)/g, '')
    .replace(/```[^\n]*\n([\s\S]*?)(?:```|$)/g, (all, code: string) => (code.length < 300 ? all : ''))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Paths of the code in an answer */
const pathsIn = (text: string) => [...text.matchAll(/<(?:file|edit) path="([^"]+)"/g)].map((m) => m[1]);

/** A note such as "[Updated src/App.jsx]" that an earlier answer ended with; the AI copied those instead of writing code */
const OLD_NOTE = /^\s*\[(?:Created|Updated|Added|Changed|Deleted|Removed)\b[^\]]*\.(?:jsx?|tsx?|css|html|json|svg)\b[^\]]*\]\s*$/gim;

/**
 * The last few turns of the chat, without the message being sent now, the app's own notes, and old code.
 * Which files an answer changed is told in the person's next turn, never in the AI's own words: when its answers
 * ended with "[Updated src/App.jsx]", it learned to write just that note and no code at all.
 */
export function chatHistory(recent: unknown, request: string): Turn[] {
  const said = (Array.isArray(recent) ? recent : []).filter(
    (m) => (m?.type === 'user' || m?.type === 'ai') && typeof m.content === 'string' && m.content.trim(),
  );
  const last = said[said.length - 1];
  if (last?.type === 'user' && last.content.trim() === request.trim()) said.pop();

  const turns: Turn[] = [];
  let changed: string[] = [];
  said.forEach((m, i) => {
    const role = m.type === 'user' ? 'user' : 'assistant';
    let content: string = i === said.length - 1 && role === 'assistant' ? m.content : role === 'assistant' ? withoutCode(m.content) : m.content;
    if (role === 'assistant') {
      changed.push(...(Array.isArray(m.metadata?.appliedFiles) ? m.metadata.appliedFiles.filter((f: unknown) => typeof f === 'string') : pathsIn(m.content)));
      content = content.replace(OLD_NOTE, '').trim();
      if (!content) return;
    } else if (changed.length) {
      content = `(Files changed by the answer above: ${[...new Set(changed)].slice(0, 12).join(', ')})\n\n${content}`;
      changed = [];
    }
    content = content.slice(0, 6000);
    const before = turns[turns.length - 1];
    if (before?.role === role) before.content += `\n${content}`;
    else turns.push({ role, content });
  });
  // A turn is a request with its answer: count the requests from the end
  let asked = 0;
  let from = turns.length;
  while (from > 0 && asked < MAX_HISTORY_TURNS) if (turns[--from].role === 'user') asked++;
  const kept = turns.slice(from);
  return kept[0]?.role === 'assistant' ? kept.slice(1) : kept;
}
