/**
 * Changes written as search and replace instead of whole files. The AI writes only the lines that change:
 *
 *   <edit path="src/components/Hero.jsx">
 *   <search>the lines as they are now</search>
 *   <replace>the lines as they should be</replace>
 *   </edit>
 *
 * The server puts them into the current files and hands on complete <file> blocks, so everything after that (the
 * preview, saving, installing packages) works as it does for a new app.
 *
 * Plain functions, so they can be tested (tests/token-saving.test.mjs).
 */
import { appPath, projectPath } from '@/lib/ai/app-files';

export interface FailedEdit {
  path: string;
  /** What the AI wrote for this file */
  block: string;
  reason: string;
}

export interface AppliedEdits {
  /** The answer with complete files in place of the edits */
  text: string;
  changed: string[];
  failed: FailedEdit[];
}

const EDIT = /<edit path="([^"]+)"[^>]*>([\s\S]*?)<\/edit>/g;
/**
 * DeepSeek often closes <replace> with </search>, and now and then forgets to close a part: what it means is still
 * clear, so a part ends at either closing tag, or where the next one starts
 */
const PAIR = /<search(\s+all="true")?>([\s\S]*?)(?:<\/(?:search|replace)>\s*)?<replace>([\s\S]*?)(?:<\/(?:replace|search)>|(?=<search[\s>])|$)/g;
const FILE = /<file path="([^"]+)">([\s\S]*?)<\/file>/g;

const lf = (s: string) => s.replace(/\r\n/g, '\n');
/** Without the line break after the opening tag and the one before the closing tag */
const inner = (s: string) => lf(s).replace(/^[ \t]*\n/, '').replace(/\n[ \t]*$/, '');

/** Where the lines are when only their indentation or trailing spaces differ: [from, to), or null when unclear */
function looseMatch(code: string, search: string): [number, number] | null {
  const want = search.split('\n').map((l) => l.trim());
  while (want.length && !want[0]) want.shift();
  while (want.length && !want[want.length - 1]) want.pop();
  if (!want.length) return null;
  const lines = code.split('\n');
  const found: number[] = [];
  for (let i = 0; i + want.length <= lines.length; i++) {
    if (want.every((w, j) => lines[i + j].trim() === w)) found.push(i);
  }
  if (found.length !== 1) return null;
  const from = lines.slice(0, found[0]).reduce((n, l) => n + l.length + 1, 0);
  return [from, from + lines.slice(found[0], found[0] + want.length).join('\n').length];
}

/** One search and replace in one file: the new code, or why it can't be placed */
export function replaceIn(code: string, search: string, replace: string, all = false): { code: string } | { error: string } {
  if (!search.trim()) return { error: 'the search part is empty' };
  if (all) return code.includes(search) ? { code: code.split(search).join(replace) } : { error: 'the search text is not in the file' };
  const at = code.indexOf(search);
  if (at !== -1) {
    if (code.indexOf(search, at + 1) !== -1) return { error: 'the search text is in the file more than once; include more lines around it' };
    return { code: code.slice(0, at) + replace + code.slice(at + search.length) };
  }
  const loose = looseMatch(code, search);
  return loose ? { code: code.slice(0, loose[0]) + replace + code.slice(loose[1]) } : { error: 'the search text is not in the file' };
}

/**
 * Leaves out a file or edit that was started and never finished: at the end of an answer that was cut off, or before
 * the same block starts again. `cut` lists the files that are missing because of it.
 */
/** A style sheet that is whole except for its closing tag: the next file starts right after its last rule */
function wholeStyles(block: string): string {
  const body = block.replace(/\s*<\/?[a-z]*>?\s*$/i, '').trimEnd();
  const css = body.slice(body.indexOf('>') + 1);
  const open = css.split('{').length;
  return open > 1 && open === css.split('}').length && /[};]$/.test(css) ? `${body}\n</file>\n\n` : '';
}

export function withoutUnfinished(text: string): { text: string; cut: string[] } {
  const starts = [...text.matchAll(/<(file|edit) path="([^"]+)"[^>]*>/g)];
  let out = '';
  let from = 0;
  const cut = new Set<string>();
  starts.forEach((m, i) => {
    if (m.index! < from) return;
    const next = starts[i + 1]?.index ?? text.length;
    if (text.slice(m.index!, next).includes(`</${m[1]}>`)) return;
    out += text.slice(from, m.index!);
    from = next;
    const styles = m[1] === 'file' && m[2].endsWith('.css') && starts[i + 1] && starts[i + 1][2] !== m[2] ? wholeStyles(text.slice(m.index!, next)) : '';
    if (styles) out += styles;
    else cut.add(m[2]);
  });
  out += text.slice(from);
  for (const m of out.matchAll(/<(?:file|edit) path="([^"]+)"/g)) cut.delete(m[1]);
  return { text: out, cut: [...cut] };
}

/**
 * Puts the edits of an answer into the current files. `seen`: the files the AI has read; another
 * existing file may only be written in full when nothing much gets lost.
 */
export function applyEdits(answer: string, files: Record<string, string>, seen: ReadonlySet<string>): AppliedEdits {
  const now: Record<string, string> = {};
  const failed: FailedEdit[] = [];
  const changed: string[] = [];
  const known = (written: string) => {
    const path = projectPath(written);
    return path in files || path in now ? path : appPath(written);
  };
  const mark = (path: string) => {
    if (!changed.includes(path)) changed.push(path);
  };

  for (const m of answer.matchAll(FILE)) {
    const path = known(m[1]);
    // Much shorter than what is there, and written without having read it: that would lose content
    if (path in files && !seen.has(path) && files[path].length > 600 && m[2].trim().length < files[path].length * 0.6) {
      failed.push({ path, block: m[0], reason: 'this file already exists with much more in it, and you had not read it' });
      continue;
    }
    now[path] = lf(m[2]).trim();
    mark(path);
  }
  for (const m of answer.matchAll(EDIT)) {
    const path = known(m[1]);
    const before = now[path] ?? (path in files ? lf(files[path]) : undefined);
    if (before === undefined) {
      failed.push({ path, block: m[0], reason: 'this file does not exist' });
      continue;
    }
    const pairs = [...m[2].matchAll(PAIR)];
    if (!pairs.length) failed.push({ path, block: m[0], reason: 'there is no <search> with a <replace> after it' });
    let code = before;
    for (const [whole, all, search, replace] of pairs) {
      const result = replaceIn(code, inner(search), inner(replace), !!all);
      if ('error' in result) failed.push({ path, block: `<edit path="${path}">\n${whole}\n</edit>`, reason: result.error });
      else code = result.code;
    }
    if (code !== before) {
      now[path] = code;
      mark(path);
    }
  }

  const rest = answer.replace(FILE, '').replace(EDIT, '').trim();
  const blocks = changed.map((p) => `<file path="${p}">\n${now[p]}\n</file>`);
  return { text: [...blocks, rest].filter(Boolean).join('\n\n'), changed, failed };
}
