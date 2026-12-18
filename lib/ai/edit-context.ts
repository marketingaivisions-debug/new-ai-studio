/**
 * What the AI gets to see of an app it is asked to change: the complete, current code, so it can make
 * any change the person asks for. Files are only left out when the app is too big to send whole, and
 * then the ones the request is about come first.
 */
import { projectPath } from '@/lib/ai/app-files';

/** About 60,000 tokens of code */
const MAX_CODE_CHARS = 240_000;

/** The largest single file the AI is given. Bigger ones are data, not code. */
export const MAX_FILE_CHARS = 400_000;

const CONFIG_FILE = /(^|\/)(vite|tailwind|postcss)\.config\.[cm]?js$|(^|\/)(package(-lock)?|tsconfig[^/]*)\.json$/;

type Files = Record<string, string | { content: string }>;

/** How much a file has to do with the request; higher comes first */
function relevance(path: string, content: string, words: string[]): number {
  if (CONFIG_FILE.test(path)) return -1;
  const name = path.toLowerCase();
  const code = content.toLowerCase();
  let score = /^src\/App\.[jt]sx?$/.test(path) ? 50 : 0;
  for (const word of words) {
    if (name.includes(word)) score += 20;
    if (code.includes(word)) score += 2;
  }
  return score;
}

export interface EditContext {
  /** The files as text for the AI */
  text: string;
  /** Files included in full */
  full: string[];
  /** Files only listed by name, because the app is too big */
  listed: string[];
}

export function editContext(files: Files, request: string): EditContext {
  const words = [...new Set(request.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])];
  const all = Object.entries(files)
    .map(([path, file]) => ({ path: projectPath(path), content: typeof file === 'string' ? file : file?.content }))
    .filter((f): f is { path: string; content: string } => typeof f.content === 'string')
    .map((f) => ({ ...f, score: relevance(f.path, f.content, words) }))
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));

  const full: typeof all = [];
  const listed: string[] = [];
  let used = 0;
  for (const file of all) {
    // The most relevant file always goes in whole, however long it is
    if (!full.length || used + file.content.length <= MAX_CODE_CHARS) {
      full.push(file);
      used += file.content.length;
    } else listed.push(file.path);
  }

  const parts = [
    "THE APP'S CURRENT CODE (complete and up to date; each file is shown from its first to its last line):",
    ...full.map((f) => `\n<file path="${f.path}">\n${f.content}\n</file>`),
  ];
  if (listed.length) {
    parts.push(`\nThese files exist too, but are not shown because the app is large. Import them as they are and do not rewrite them:\n${listed.map((p) => `- ${p}`).join('\n')}`);
  }
  return { text: parts.join('\n'), full: full.map((f) => f.path), listed };
}

/** The rules for changing an existing app */
export const EDIT_RULES = `THIS IS A CHANGE TO AN EXISTING APP. Its complete current code is in the user's message.

1. Make the whole change. Do everything the person asked for, everywhere it applies, in as many files as it takes. A change of theme, prices or wording has to reach every place that shows it.
2. Change the real code now. Never answer with instructions, a code sample to paste, or a message that you cannot see a file or need more information: the code is there. When something is unclear, make the sensible choice and mention it in the explanation.
3. Keep everything the request does not touch: other sections, text, behaviour and styling stay as they are. Do not redesign or rebuild the app unless asked to.
4. Write every file you change in full, from the first line to the last, as <file path="src/...">...</file> with the same path it has above. Never shorten it with "..." or comments like "rest of the code". Leave out files you don't change.
5. New pages, sections, components, forms, filters, animations, pop-ups, charts, carts and saved data are all fine when asked for. Add new files where they help, and connect them so they show up and work.
6. To remove something, edit the file it is in. Do not create files for that.
7. Do not write tailwind.config.js, vite.config.js or package.json; they are already set up. Import the packages you need and they are installed for you.
8. The steps and file lists below that describe creating an app from nothing are for new apps only. Do not recreate src/index.css or App.jsx from those samples.`;
