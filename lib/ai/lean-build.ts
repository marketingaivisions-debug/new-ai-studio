/**
 * How AI STUDIO CORE writes code without wasting tokens:
 * - the same instructions first in every message (LEAN_EDIT_SYSTEM), then the app's file list, and only then what
 *   changes, so the provider's cache covers as much as possible;
 * - changes as search and replace (lib/ai/diff-edits.ts), never whole files again;
 * - at most MAX_OUTPUT_TOKENS in one answer. An answer that needs more carries on where it stopped, a few times;
 * - read_file for a file it was not given.
 *
 * People's own API keys use the same way (OwnKeyLimits), so their credit lasts and small plans can be used. Their models
 * differ too much for a tool or a temperature: they ask for files in plain text, <read>, and keep their own settings.
 */
import { InvalidToolInputError, NoSuchToolError, generateText, streamText, tool, type LanguageModel, type ModelMessage } from 'ai';
import { z } from 'zod';
import { brand } from '@/config/brand';
import { projectPath } from '@/lib/ai/app-files';
import { applyEdits, withoutUnfinished, type AppliedEdits } from '@/lib/ai/diff-edits';
import { colourMap, LOOK_REQUEST } from '@/lib/ai/requirements';
import { chatHistory, fileText, filesText, relevantFiles, structureText, withoutInlineData } from '@/lib/ai/lean-context';

export const MAX_OUTPUT_TOKENS = 8192;
/** A whole new website is longer than one answer, and so is a change that adds pages */
const MAX_CONTINUES = { new: 3, edit: 3 };
/** Times it may ask for more files before it has to write; each time sends everything again */
const MAX_READS = 2;
const MAX_FILES_READ = 6;
/** DeepSeek writes a tool request as this when it wants a tool it doesn't have. Never code, never for people to see */
const TOOL_TEXT = /<[|｜\s]*(?:DSML|tool[▁_ ]calls?)/i;

/** Such tags inside the answer: a closing one is always left over; an opening one in a change starts a tool request */
const LEFT_OVER_TAG = /<\/｜[^<>\n]*>/g;
const ANY_TOOL_TAG = /<\/?｜[^<>\n]*>/g;
/** The end of a piece that may still become such a tag */
const TAG_STARTED = /<(?:\/?(?:｜[^<>\n]*)?)?$/;

/** The answer without left-over tool tags, also when one arrives in pieces: they break the file they land in */
export async function* withoutToolTags(stream: AsyncIterable<string>, tags = ANY_TOOL_TAG): AsyncGenerator<string> {
  let wait = '';
  for await (const text of stream) {
    wait = (wait + text).replace(tags, '');
    const from = wait.match(TAG_STARTED)?.index ?? wait.length;
    if (from > 0) yield wait.slice(0, from);
    wait = wait.slice(from);
  }
  if (wait) yield wait;
}

/** The same for every change by everyone: no names, dates, ids or settings in here, or the cache is lost */
export const LEAN_EDIT_SYSTEM = `You are ${brand.shortName}, an expert React developer who changes existing web apps (React, Vite, Tailwind CSS). If asked which AI model or company you are, say you are ${brand.shortName} and do not name any model or company.

You get: the list of the app's files, the files the request is most likely about, the conversation, and the person's request.

READING
- If the change needs a file that is listed but not shown, call read_file ONCE, with every file you need in that one call, and write no text before it. Read only what the change needs; the files you were given are often enough. Never guess what a file holds. Never read a file you were already given.
- Pictures stored inside the code are shown as data:inline-0, data:inline-1 and so on. Keep those exactly as they are.

HOW TO WRITE CHANGES
Start with one short plan, at most 60 words, in plain words:
<plan>What you will change, and where.</plan>
Then change existing files ONLY with search and replace. Never write an existing file out in full.
<edit path="src/components/Hero.jsx">
<search>
      <h1 className="text-4xl">Welcome</h1>
</search>
<replace>
      <h1 className="text-6xl">Welcome</h1>
</replace>
</edit>
- The search part is copied exactly from the current file, with its spaces, and is as short as possible while appearing only once in the file: usually 1 to 5 lines.
- Every <search> ends with </search> and every <replace> ends with </replace>.
- Several changes in one file: several <search> and <replace> pairs inside one <edit>, from top to bottom, not overlapping.
- To change the same text everywhere in a file, for example a colour class, use <search all="true">bg-blue-600</search>.
- To delete lines, leave the replace part empty.
- Only a file that does not exist yet is written in full: <file path="src/components/New.jsx">complete code</file>. Connect it so it shows up and works.

DOING THE WORK
- Work out what the person really means from the conversation. "Try again", "yes" or "it's not working" refer to the earlier messages.
- Make the whole change, in every place it applies. A change of theme, prices or wording has to reach every place that shows it.
- When you get COLOURS IN USE, a new colour for the app covers every file in that list that uses the old one, also files you were not given: change those with <search all="true"> on the exact class names or hex values in the list. Leave the other colours as they are.
- Texts, colours and names the person gives are used exactly as they wrote them.
- Only the <edit> and <file> blocks in the text of your answer change the app. There is no edit tool and no write tool. Never say something is done without writing its block.
- Match the size of the request. A small change stays small. For a broad one, such as "make it more professional", choose concrete colours, fonts, sections and real content yourself.
- Keep everything the request does not touch. Do not redesign or rebuild unless asked to.
- Change the real code now. Never answer with instructions, or say that you cannot see a file.
- When fixing an error, find its cause and change only what causes it.

CODE
- Use standard Tailwind classes only (bg-white, text-gray-900), not bg-background or text-foreground. No inline styles, no CSS files except src/index.css.
- Responsive from 360px phones up, with hover and focus states. No emojis in the app. Icons from lucide-react.
- Straight quotes only. A text with an apostrophe goes in double quotes. Every tag, bracket and string is closed. Every imported file exists.
- Never write tailwind.config.js, vite.config.js or package.json. Packages you import are installed for you. Use react-router-dom only when the app has it already or the person asks for separate pages.
- The page title, description, sharing picture and favicon live in <head> of index.html. Keep <div id="root"></div> and every <script> in it. New pictures and icons go to public/, for example public/favicon.svg, used as /favicon.svg.`;

const READ_TOOL = 'call read_file ONCE, with every file you need in that one call, and write no text before it.';
/** The same instructions for a model that asks for files in plain text */
export const OWN_KEY_EDIT_SYSTEM = LEAN_EDIT_SYSTEM.replace(
  READ_TOOL,
  'answer with only <read>src/components/Header.jsx, src/data/menu.js</read>, naming every file you need, and nothing else. You then get those files and write the change. You can do this once.',
);
/** For putting right what an answer left out: it gets the files it needs and can't open more */
export const REPAIR_SYSTEM = LEAN_EDIT_SYSTEM.replace(READ_TOOL, 'leave that file alone, except for a colour class you replace with <search all="true">.');
const READ_REQUEST_STARTED = /<read>/;
const READ_REQUEST = /<read>([\s\S]*?)<\/read>/;

/** What one of a person's own models is sent and may write */
export interface OwnKeyLimits {
  /** For one answer. Many models think before they write, and that counts too */
  maxOutput: number;
  maxFiles: number;
  maxChars: number;
}

/** Google's models write up to 65,536 tokens; Groq's free plan takes about 8,000 tokens a minute in all */
export const ownKeyLimits = (provider: string): OwnKeyLimits =>
  provider === 'gemini'
    ? { maxOutput: 65_536, maxFiles: 8, maxChars: 100_000 }
    : provider === 'groq'
      ? { maxOutput: MAX_OUTPUT_TOKENS, maxFiles: 3, maxChars: 10_000 }
      : { maxOutput: 16_000, maxFiles: 8, maxChars: 100_000 };

export interface LeanProject {
  /** Every file the AI may see, without inline pictures */
  files: Record<string, string>;
  /** Puts inline pictures back into code that is saved */
  restore: (code: string) => string;
  /** The files it was given in full */
  shown: string[];
}

export function leanProject(files: Record<string, string>, request: string, recent: string[], own?: OwnKeyLimits): LeanProject {
  const clean = withoutInlineData(files);
  return { ...clean, shown: relevantFiles(clean.files, request, recent, own) };
}

/** The fixed instructions, then the app's structure and services, then files, conversation and request */
export function leanMessages(project: LeanProject, { services, recent, request, notes, own }: { services: string; recent: unknown; request: string; notes: string; own?: OwnKeyLimits }): ModelMessage[] {
  return [
    { role: 'system', content: own ? OWN_KEY_EDIT_SYSTEM : LEAN_EDIT_SYSTEM },
    { role: 'user', content: `${structureText(project.files)}\n\n${services.trim()}` },
    { role: 'user', content: [filesText(project.files, project.shown), LOOK_REQUEST.test(request) ? colourMap(project.files) : ''].filter(Boolean).join('\n\n') },
    ...chatHistory(recent, request),
    { role: 'user', content: `${request}${notes ? `\n\n${notes}` : ''}` },
  ];
}

/** Lets the AI open files of this app that it was not given. `seen` collects what it has read */
function readFileTool(project: LeanProject, seen: Set<string>, onRead?: (path: string) => void) {
  let read = 0;
  return tool({
    description: 'Reads files of the app, by their paths in the file list. Only for files you were not given. Ask for all of them in one call.',
    inputSchema: z.object({ paths: z.array(z.string()).describe('For example ["src/components/Header.jsx", "src/data/menu.js"]') }),
    execute: async ({ paths }) =>
      paths
        .map((path) => {
          const p = projectPath(path);
          if (!(p in project.files)) return `There is no file ${p}. Use a path from the file list.`;
          if (seen.has(p)) return `You already have ${p}.`;
          if (++read > MAX_FILES_READ) return `${p} was not opened: you have read enough files. Write the change now.`;
          seen.add(p);
          onRead?.(p);
          return fileText(p, project.files[p]);
        })
        .join('\n\n'),
  });
}

export interface LeanStream {
  model: LanguageModel;
  messages: ModelMessage[];
  /** Only for a change: the app it can read files of */
  project?: LeanProject;
  seen?: Set<string>;
  onRead?: (path: string) => void;
  onError: (error: unknown) => void;
  /** Only with a person's own key */
  own?: OwnKeyLimits;
}

/** The answer as text, carrying on when it reaches the limit of one answer */
export async function* leanStream({ model, messages, project, seen = new Set(project?.shown), onRead, onError, own }: LeanStream): AsyncGenerator<string> {
  let talk = messages;
  let reads = 0;
  let continues = 0;
  const maxOutputTokens = own?.maxOutput ?? MAX_OUTPUT_TOKENS;
  let tools = project && !own ? { read_file: readFileTool(project, seen, onRead) } : undefined;
  /** What it was given at the start; the rest it read itself */
  const given = new Set(seen);
  /** Everything given out so far, in whole lines */
  let sofar = '';
  for (;;) {
    let failed = false;
    /** It called a tool that doesn't exist, such as "edit", in place of writing the change */
    let wrongTool: unknown;
    const result = streamText({
      model,
      messages: talk,
      maxOutputTokens,
      // Exact copies of the current code matter more than variety in a change. Several other models accept no temperature
      ...(project && !own ? { temperature: 0.2 } : {}),
      ...(tools ? { tools } : {}),
      onError: ({ error }) => {
        if (project && (NoSuchToolError.isInstance(error) || InvalidToolInputError.isInstance(error))) {
          wrongTool = error;
          return;
        }
        failed = true;
        onError(error);
      },
    });
    let part = '';
    // For a change: held back until it starts writing it, as "let me look at..." before reading is not the answer
    let held = project && !continues ? '' : null;
    let toolText = false;
    // The last line waits until it is whole. When an answer is cut off, that line is written again: carrying on in the
    // middle of one lost a character ("<div className" became "<divclassName", "bg-[" became "bg[")
    let line = '';
    let first = continues > 0;
    const wholeLines = (text: string) => {
      line += text;
      const end = line.lastIndexOf('\n') + 1;
      let out = line.slice(0, end);
      line = line.slice(end);
      if (first && out) {
        first = false;
        out = out.replace(/^\s*(?:```\w*|<path>[^<\n]*<\/path>)[ \t]*\n/, '');
      }
      sofar += out;
      return out;
    };
    for await (const text of withoutToolTags(result.textStream, project ? LEFT_OVER_TAG : ANY_TOOL_TAG)) {
      part += text;
      if (held === null) {
        // The wide bar only appears in a tool request written as text: nothing from there on is the answer
        const bar = project ? part.indexOf('<｜') : -1;
        if (bar < 0) yield wholeLines(text);
        else {
          toolText = true;
          const before = bar - (part.length - text.length);
          if (before > 0) yield wholeLines(text.slice(0, before));
        }
        continue;
      }
      held += text;
      if (TOOL_TEXT.test(held)) toolText = true;
      else if (!READ_REQUEST_STARTED.test(held) && /<[a-z]+[\s>]/.test(held)) {
        yield wholeLines(held);
        held = null;
      }
    }
    if (failed) return;
    const finish = await result.finishReason;
    const wanted = own && project && held ? held.match(READ_REQUEST)?.[1] : undefined;
    if (project && wanted !== undefined) {
      if (reads++) throw new Error('The AI could not finish this change. Nothing was changed. Please send it again.');
      const open = readFileTool(project, seen, onRead);
      const files = await open.execute!({ paths: wanted.split(/[\n,]+/).map((p) => p.trim()).filter(Boolean).slice(0, MAX_FILES_READ) }, { toolCallId: 'read', messages: [] });
      talk = [...messages, { role: 'assistant', content: `<read>${wanted}</read>` }, { role: 'user', content: `${files}\n\nThat is everything you can read. Write the change now, starting with <plan>.` }];
      continue;
    }
    // What it wrote before it called a tool stays, also when that ended without a new line
    if ((wrongTool || toolText) && line) yield wholeLines('\n');
    const opened = [...seen].filter((p) => !given.has(p));
    const openedFiles = project && opened.length ? [{ role: 'user' as const, content: filesText(project.files, opened) }] : [];
    if (wrongTool && project && /<\/(?:edit|file)>/.test(sofar) && ++reads <= MAX_READS) {
      // Part of the change is written already: only the rest is asked for
      console.warn('[lean-build] It called a tool that does not exist; asking for the rest as text');
      talk = [...messages.slice(0, -1), ...openedFiles, ...messages.slice(-1), { role: 'assistant', content: sofar }, { role: 'user', content: 'There is no such tool. Write the rest of the change as <edit> and <file> blocks in your answer, as text. Repeat nothing you already wrote.' }];
      tools = undefined;
      continue;
    }
    if (wrongTool) console.warn('[lean-build] It called a tool that does not exist; asking for the change as text');
    const asked = finish === 'tool-calls' || !!wrongTool;
    if (project && (asked || toolText)) {
      sofar = '';
      if (!tools) throw new Error('The AI could not finish this change. Nothing was changed. Please send it again.');
      if (asked && !wrongTool && ++reads < MAX_READS) {
        talk = [...talk, ...(await result.response).messages];
        continue;
      }
      // It has read enough. A clean start with everything it opened: without the tool, but with its earlier requests
      // for it in the conversation, DeepSeek writes one more request as text instead of the change
      tools = undefined;
      const last = messages[messages.length - 1];
      const now = 'You have every file you need now. read_file is not available any more, and there are no other tools: a change is written as <edit> and <file> blocks in your answer. Write the change itself, starting with <plan>.';
      talk = [
        ...messages.slice(0, -1),
        ...openedFiles,
        last.role === 'user' && Array.isArray(last.content)
          ? { role: 'user' as const, content: [...last.content, { type: 'text' as const, text: now }] }
          : { role: 'user' as const, content: `${last.content as string}\n\n${now}` },
      ];
      continue;
    }
    if (held) yield wholeLines(held);
    const goesOn = finish === 'length' && !!part.trim() && continues < (project ? MAX_CONTINUES.edit : MAX_CONTINUES.new);
    // Nothing to go back to when there is no whole line yet
    const again = goesOn && !!line && part.includes('\n');
    if (!again && line) {
      sofar += line;
      yield line;
    }
    if (!goesOn) return;
    continues++;
    console.log(`[lean-build] The answer reached ${maxOutputTokens} tokens; carrying on (${continues})`);
    const inside = sofar.match(/<(?:file|edit) path="([^"]+)"[^>]*>(?![\s\S]*<\/(?:file|edit)>)/)?.[1];
    talk = [
      ...talk,
      { role: 'assistant', content: again ? part.slice(0, part.length - line.length) : part },
      {
        role: 'user',
        content: again
          ? `Your answer was cut off there. Go on with the next line, written in full from its start, with its indentation.${inside ? ` You are still inside ${inside}: do not open it again.` : ''} Repeat nothing, add no introduction and no code fence.`
          : 'Your answer was cut off there. Carry on from the exact character where it stopped. Repeat nothing, add no introduction and no code fence.',
      },
    ];
  }
}

export interface LeanResult extends AppliedEdits {
  /** Files left out because the answer ended in the middle of them */
  cut: string[];
}

/**
 * Turns the edits of a finished answer into complete files. Edits that don't fit the code are asked for once more,
 * with just those files; whatever still doesn't fit is reported, never written half.
 */
export async function finishEdits(answer: string, project: LeanProject, seen: ReadonlySet<string>, model: LanguageModel, request: string, own?: OwnKeyLimits): Promise<LeanResult> {
  const whole = withoutUnfinished(answer);
  let result = applyEdits(whole.text, project.files, seen);
  if (result.failed.length) {
    console.warn('[lean-build] Edits that did not fit:', result.failed.map((f) => `${f.path}: ${f.reason}`));
    const current: Record<string, string> = { ...project.files };
    for (const m of result.text.matchAll(/<file path="([^"]+)">\n([\s\S]*?)\n<\/file>/g)) current[m[1]] = m[2];
    const paths = [...new Set(result.failed.map((f) => f.path))].filter((p) => p in current).slice(0, 4);
    try {
      if (paths.length) {
        const again = await generateText({
          model,
          maxOutputTokens: own?.maxOutput ?? MAX_OUTPUT_TOKENS,
          ...(own ? {} : { temperature: 0 }),
          abortSignal: AbortSignal.timeout(120_000),
          messages: [
            { role: 'system', content: own ? OWN_KEY_EDIT_SYSTEM : LEAN_EDIT_SYSTEM },
            {
              role: 'user',
              content: [
                `These changes could not be placed in the code:\n\n${result.failed.map((f) => `${f.path}: ${f.reason}\n${f.block.slice(0, 6000)}`).join('\n\n')}`,
                `The files as they are now:\n\n${paths.map((p) => fileText(p, current[p])).join('\n\n')}`,
                `The person's request, for context only: ${request.slice(0, 1500)}`,
                'Write only these changes again as <edit> blocks that fit the files as they are now. No plan, no explanation, nothing else.',
              ].join('\n\n'),
            },
          ],
        });
        const second = applyEdits(withoutUnfinished(again.text.replace(ANY_TOOL_TAG, '')).text, current, new Set(paths));
        const files = new Map<string, string>();
        for (const text of [result.text, second.text]) {
          for (const m of text.matchAll(/<file path="([^"]+)">\n([\s\S]*?)\n<\/file>/g)) files.set(m[1], m[0]);
        }
        const rest = result.text.replace(/<file path="[^"]+">\n[\s\S]*?\n<\/file>/g, '').trim();
        result = { text: [...files.values(), rest].filter(Boolean).join('\n\n'), changed: [...files.keys()], failed: second.changed.length ? second.failed : result.failed };
      }
    } catch (error) {
      console.warn('[lean-build] Could not place the edits again:', (error as Error)?.message);
    }
  }
  return { ...result, text: project.restore(result.text), cut: whole.cut };
}
