// Run: node tests/token-saving.test.mjs
// What AI STUDIO CORE is sent, how its changes are put into the code, how tokens are counted, and when it stops.
// The AI is a stand-in here: nothing leaves this computer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outfile = path.join(root, 'node_modules/.cache', `token-saving-test-${process.pid}.mjs`);
await esbuild.build({
  stdin: {
    contents: `export * from '@/lib/ai/token-meter'; export * from '@/lib/ai/lean-context'; export * from '@/lib/ai/diff-edits'; export * from '@/lib/ai/lean-build'; export { companyMiddleware } from '@/lib/ai/company-ai-server'; export { chatClient } from '@/lib/ai/api-provider-server'; export { filesSoFar } from '@/lib/ai/work-log'; export { wrapLanguageModel } from 'ai';`,
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true, platform: 'node', format: 'esm', outfile, alias: { '@': root }, packages: 'external', logLevel: 'error',
});
const t = await import(pathToFileURL(outfile).href).finally(() => fs.rmSync(outfile, { force: true }));

// ---------- counting
assert.deepEqual(t.meterTokens({ prompt_tokens: 40000, prompt_cache_hit_tokens: 30000, prompt_cache_miss_tokens: 10000, completion_tokens: 2000 }),
  { cacheHitTokens: 30000, cacheMissTokens: 10000, outputTokens: 2000, weightedTokens: 15000 });
assert.equal(t.meterTokens({ prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 30 }, completion_tokens: 5 }).weightedTokens, 78);
assert.equal(t.meterTokens({ prompt_tokens: 101, prompt_cache_hit_tokens: 1 }).weightedTokens, 101);
assert.equal(t.meterTokens({}).weightedTokens, 0);

// ---------- what is sent
const picture = `data:image/png;base64,${'A'.repeat(5000)}`;
const big = (name) => `export default function ${name}() {\n  return <section className="bg-blue-600">${name}</section>;\n}\n// ${'filler '.repeat(1500)}`;
const raw = {
  'package.json': '{"dependencies":{"react":"18"}}', 'package-lock.json': 'x'.repeat(200000), 'src/logo.svg': '<svg/>', 'node_modules/a/index.js': 'x', 'dist/a.js': 'x',
  'index.html': '<div id="root"></div>', 'src/main.jsx': 'import App from "./App"', 'src/index.css': '@tailwind base;',
  'src/App.jsx': 'import Hero from "./components/Hero";\nexport default function App() { return <Hero />; }',
  'src/components/Hero.jsx': `export default function Hero() {\n  return (\n    <section>\n      <h1 className="text-4xl">Welcome</h1>\n      <img src="${picture}" />\n    </section>\n  );\n}`,
  ...Object.fromEntries(['Pricing', 'Footer', 'Header', 'Gallery', 'Team', 'Faq', 'Contact', 'Blog', 'Services', 'Reviews'].map((n) => [`src/components/${n}.jsx`, big(n)])),
};
for (const p of ['package-lock.json', 'bun.lockb', 'yarn.lock', 'pnpm-lock.yaml', 'node_modules/x/y.js', '.git/HEAD', 'dist/a.js', 'build/a.js', '.next/x', 'a.svg', 'a.PNG', 'a.jpeg', 'a.webp', 'a.ico', 'f.woff2', 'f.ttf']) assert.ok(t.isIgnoredFile(p), p);
for (const p of ['src/App.jsx', 'src/builder/x.js', 'package.json', 'public/favicon.svg']) assert.ok(!t.isIgnoredFile(p), p);
const files = Object.fromEntries(Object.entries(raw).filter(([p]) => !t.isIgnoredFile(p)));

const pick = (q, recent = []) => t.leanProject(files, q, recent).shown;
assert.ok(pick('change the pricing to 999 rupees').includes('src/components/Pricing.jsx'));
assert.ok(pick('The preview shows this error: src/components/Faq.jsx: Unexpected token').includes('src/components/Faq.jsx'));
assert.ok(pick('try again', ['src/components/Team.jsx']).includes('src/components/Team.jsx'));
for (const q of ['try again', 'make it blue', 'change the hero, pricing, footer, header, gallery and team']) assert.ok(pick(q).length >= 2 && pick(q).length <= 5, q);

const recent = [];
for (let i = 1; i <= 9; i++) recent.push({ type: 'user', content: `request ${i}` }, { type: 'system', content: 'note' },
  { type: 'ai', content: `Done ${i}. <file path="src/components/Hero.jsx">${'old code '.repeat(500)}</file>`, metadata: { appliedFiles: ['src/components/Hero.jsx'] } });
recent.push({ type: 'user', content: 'make the welcome text bigger' });
const project = t.leanProject(files, 'make the welcome text bigger', []);
const build = (request, talk = recent) => t.leanMessages(t.leanProject(files, request, []), { services: 'SERVICES', recent: talk, request, notes: '' });
const messages = build('make the welcome text bigger');
const sent = JSON.stringify(messages);
assert.ok(!sent.includes('AAAAAAAAAA'), 'no inline pictures');
assert.ok(!sent.includes('package-lock'), 'no lock files');
assert.equal((sent.match(/request \d/g) || []).length, 6, 'six turns');
assert.ok(sent.includes('request 9') && !sent.includes('request 3'));
assert.equal((sent.match(/old code /g) || []).length, 500, 'only the newest answer keeps its code');
assert.equal(messages[0].role, 'system');
assert.match(messages[1].content, /^THE APP'S FILES\n[\s\S]*src\/components\/Blog\.jsx[\s\S]*package\.json/);
assert.equal(messages.at(-1).content, 'make the welcome text bigger');
// The first two messages never change from one request to the next: that is what the cache needs
const other = build('add a contact form', [{ type: 'user', content: 'hi' }]);
assert.deepEqual(other.slice(0, 2), messages.slice(0, 2));
assert.ok(!/\d{4}-\d\d|\b20\d\d\b/.test(t.LEAN_EDIT_SYSTEM));

// ---------- edits
const hero = project.files['src/components/Hero.jsx'];
const edit = (p, ...pairs) => `<edit path="${p}">\n${pairs.map(([a, b, all]) => `<search${all ? ' all="true"' : ''}>\n${a}\n</search>\n<replace>\n${b}\n</replace>`).join('\n')}\n</edit>`;
let r = t.applyEdits(edit('src/components/Hero.jsx', ['      <h1 className="text-4xl">Welcome</h1>', '      <h1 className="text-6xl">$& Welcome</h1>']) + '\n<explanation>Done.</explanation>', project.files, new Set());
assert.equal(r.failed.length, 0);
assert.ok(r.text.includes('text-6xl">$& Welcome') && !r.text.includes('text-4xl') && r.text.includes('<explanation>Done.'));
assert.ok(project.restore(r.text).includes(picture), 'the picture is back in the saved file');
r = t.applyEdits(edit('components/Hero.jsx', ['<h1 className="text-4xl">Welcome</h1>   ', '<h1>Hi</h1>']), project.files, new Set());
assert.deepEqual([r.changed, r.failed.length], [['src/components/Hero.jsx'], 0], 'path without src, other spaces');
r = t.applyEdits(edit('src/a.jsx', ['blue', 'red', true]), { 'src/a.jsx': 'blue blue\r\nblue' }, new Set());
assert.match(r.text, /red red\nred/);
r = t.applyEdits(edit('src/a.jsx', ['blue', 'red']), { 'src/a.jsx': 'blue blue' }, new Set());
assert.match(r.failed[0].reason, /more than once/);
assert.equal(r.changed.length, 0);
r = t.applyEdits('<file path="src/New.jsx">new</file><file path="src/App.jsx">all of it, new</file><file path="src/components/Blog.jsx">from memory</file>', project.files, new Set());
assert.deepEqual([r.changed, r.failed.map((f) => f.path)], [['src/New.jsx', 'src/App.jsx'], ['src/components/Blog.jsx']], 'an unread file is not cut short');
assert.deepEqual(t.withoutUnfinished('<file path="a">1</file><file path="b">half<file path="b">2</file><edit path="c"><sea'), { text: '<file path="a">1</file><file path="b">2</file>', cut: ['c'] });
assert.deepEqual(t.filesSoFar('<edit path="src/A.jsx">\nx\n</edit><file path="src/B.jsx">\ny'), [{ path: 'src/A.jsx', lines: 1, done: true }, { path: 'src/B.jsx', lines: 1, done: false }]);

// Closed with the wrong tag, or not at all, as DeepSeek does (seen live on 2026-12-29): still clear
for (const block of [
  '<search>\nblue\n</search>\n<replace>\nred\n</search>\n<search>\ngreen\n</search>\n<replace>\npink\n</search>',
  '<search>\nblue\n</replace>\n<replace>\nred\n</replace>\n<search>\ngreen\n</search>\n<replace>\npink',
  '<search>\nblue\n<replace>\nred\n<search>\ngreen\n<replace>\npink\n</replace>',
]) {
  r = t.applyEdits(`<edit path="src/a.jsx">\n${block}\n</edit>`, { 'src/a.jsx': 'blue\ngreen' }, new Set());
  assert.deepEqual([r.failed, r.text], [[], '<file path="src/a.jsx">\nred\npink\n</file>'], block);
}

// ---------- a whole answer, with the provider played by this test
const realFetch = globalThis.fetch;
async function play(answers, run) {
  const bodies = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    const a = answers[bodies.length - 1];
    const usage = { prompt_tokens: 10000, completion_tokens: 100, total_tokens: 10100, prompt_cache_hit_tokens: 9000, prompt_cache_miss_tokens: 1000, prompt_tokens_details: { cached_tokens: 9000 } };
    if (!body.stream) return Response.json({ id: '1', created: 1, model: 'm', choices: [{ index: 0, message: { role: 'assistant', content: a.text }, finish_reason: 'stop' }], usage });
    const chunk = (delta, finish_reason = null) => `data: ${JSON.stringify({ id: '1', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
    let out = [a.text ?? []].flat().map((content) => chunk({ role: 'assistant', content })).join('');
    if (a.tool) out += chunk({ tool_calls: [{ index: 0, id: `c${bodies.length}`, type: 'function', function: { name: a.tool, arguments: '{"path":"src/App.jsx"}' } }] });
    if (a.read) out += chunk({ tool_calls: [{ index: 0, id: `c${bodies.length}`, type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ paths: a.read }) } }] });
    out += chunk({}, a.read || a.tool ? 'tool_calls' : (a.end ?? 'stop')) + `data: ${JSON.stringify({ id: '1', created: 1, model: 'm', choices: [], usage })}\n\ndata: [DONE]\n\n`;
    return new Response(out, { headers: { 'content-type': 'text/event-stream' } });
  };
  const recorded = [];
  const client = t.chatClient({ id: 'deepseek', kind: 'cloud', baseURL: 'https://api.deepseek.com' }, { baseURL: 'https://api.deepseek.com', apiKey: 'made-up', label: 'x' }, (b) => JSON.stringify({ ...JSON.parse(b), thinking: { type: 'disabled' } }));
  const model = t.wrapLanguageModel({ model: client.chat('deepseek-flash'), middleware: t.companyMiddleware(null, (tokens) => recorded.push(tokens)) });
  try {
    return { ...(await run(model)), bodies, recorded };
  } finally {
    globalThis.fetch = realFetch;
  }
}
const collect = async (stream) => {
  let s = '';
  for await (const x of stream) s += x;
  return s;
};
const fail = (e) => { throw e; };

// It reads one more file, then changes both
let seen = new Set(project.shown);
let got = await play(
  [{ text: 'Let me look at the blog.', read: ['src/components/Blog.jsx', 'src/nope.jsx'] }, { text: '<plan>Bigger.</plan>' + edit('src/components/Blog.jsx', ['bg-blue-600', 'bg-red-600', true]) }],
  async (model) => ({ text: await collect(t.leanStream({ model, messages, project, seen, onError: fail })) }),
);
assert.equal(got.bodies.length, 2);
assert.deepEqual([got.bodies[0].max_tokens, got.bodies[0].thinking], [8192, { type: 'disabled' }]);
assert.ok(got.bodies[1].messages.at(-1).content.includes('export default function Blog') && got.bodies[1].messages.at(-1).content.includes('no file src/nope.jsx'));
assert.ok(got.text.startsWith('<plan>'), 'what it says before reading is not shown');
assert.deepEqual(got.bodies[1].messages.slice(0, got.bodies[0].messages.length), got.bodies[0].messages, 'the second request starts with the first, for the cache');
assert.ok(seen.has('src/components/Blog.jsx'));
assert.deepEqual(got.recorded.map((x) => [x.input, x.cached, x.output]), [[10000, 9000, 100], [10000, 9000, 100]]);
r = await t.finishEdits(got.text, project, seen, null, 'x');
assert.ok(r.text.includes('bg-red-600') && !r.failed.length);

// It keeps asking to read: the third request starts clean, with everything it opened and no tool
const raw2 = '\n<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="read_file">x</｜｜DSML｜｜ invoke>';
seen = new Set(project.shown);
got = await play([{ read: ['src/components/Blog.jsx'] }, { read: ['src/components/Faq.jsx'] }, { text: '<plan>ok</plan>' }], async (model) => ({ text: await collect(t.leanStream({ model, messages, project, seen, onError: fail })) }));
assert.deepEqual([got.bodies.length, got.bodies[2].tools, got.text], [3, undefined, '<plan>ok</plan>']);
assert.ok(!got.bodies[2].messages.some((m) => m.role === 'tool' || m.tool_calls));
const third = JSON.stringify(got.bodies[2].messages);
assert.ok(third.includes('export default function Blog') && third.includes('export default function Faq') && /Write the change itself/.test(got.bodies[2].messages.at(-1).content));
// A request for a file written as text (seen live on 2026-12-29) is never shown, and starts clean too
got = await play([{ text: raw2 }, { text: '<plan>ok</plan>' }], async (model) => ({ text: await collect(t.leanStream({ model, messages, project, onError: fail })) }));
assert.deepEqual([got.bodies.length, got.text], [2, '<plan>ok</plan>']);
await assert.rejects(play([{ text: raw2 }, { text: raw2 }], async (model) => ({ text: await collect(t.leanStream({ model, messages, project, onError: fail })) })), /Nothing was changed/);
// The same after it had started, arriving in pieces
got = await play([{ text: ['<plan>a</plan>', ' <', '｜｜DSML', '｜｜ calls>', raw2] }, { text: '<plan>ok</plan>' }], async (model) => ({ text: await collect(t.leanStream({ model, messages, project, onError: fail })) }));
assert.ok(got.text.startsWith('<plan>a</plan>') && got.text.endsWith('<plan>ok</plan>') && !/DSML|｜/.test(got.text), got.text);
// A plain answer without code still arrives
got = await play([{ text: 'Your site has 12 sections.' }], async (model) => ({ text: await collect(t.leanStream({ model, messages, project, onError: fail })) }));
assert.equal(got.text, 'Your site has 12 sections.');

// A left-over tag inside a file broke a new website (seen live on 2026-12-29), whole or in pieces; real code stays
const kept = '<file path="src/a.jsx">\nif (a < b) return <div>x</div>;\n';
for (const piece of [['</｜｜DSML｜｜ parameter>\n</file>'], ['<', '/', '｜｜DS', 'ML｜｜ param', 'eter>\n</file>']]) {
  for (const p of [undefined, project]) {
    got = await play([{ text: [kept, ...piece] }], async (model) => ({ text: await collect(t.leanStream({ model, messages, project: p, onError: fail })) }));
    assert.equal(got.text, `${kept}\n</file>`);
  }
}
got = await play([{ text: 'a <' }], async (model) => ({ text: await collect(t.leanStream({ model, messages, onError: fail })) }));
assert.equal(got.text, 'a <');

// A new website longer than one answer carries on, and stops after four answers
got = await play([{ text: '<file path="src/App.jsx">one ', end: 'length' }, { text: 'two</file>' }], async (model) => ({ text: await collect(t.leanStream({ model, messages, onError: fail })) }));
assert.equal(got.text, '<file path="src/App.jsx">one two</file>');
assert.equal(got.bodies[1].messages.at(-2).content, '<file path="src/App.jsx">one ');
// The line it was cut off in is written again, so no character is lost there (seen live on 2026-12-30: <divclassName=)
got = await play([{ text: ['<file path="src/App.jsx">\n  <p>one</p>\n', '  <div'], end: 'length' }, { text: '<path>src/App.jsx</path>\n  <div className="a" />\n</file>' }], async (model) => ({ text: await collect(t.leanStream({ model, messages, onError: fail })) }));
assert.equal(got.text, '<file path="src/App.jsx">\n  <p>one</p>\n  <div className="a" />\n</file>');
assert.equal(got.bodies[1].messages.at(-2).content, '<file path="src/App.jsx">\n  <p>one</p>\n');
assert.ok(got.bodies[1].messages.at(-1).content.includes('still inside src/App.jsx'));

// It calls an "edit" tool that doesn't exist: the change is asked for as text, and the person sees no error
got = await play([{ tool: 'edit' }, { text: '<plan>ok</plan>\n<edit path="src/App.jsx">x</edit>' }], async (model) => ({ text: await collect(t.leanStream({ model, messages, project, onError: fail })) }));
assert.deepEqual([got.bodies.length, got.text, got.bodies[1].tools], [2, '<plan>ok</plan>\n<edit path="src/App.jsx">x</edit>', undefined]);
got = await play([{ text: '<edit path="src/App.jsx">x</edit>\n', tool: 'edit' }, { text: '<edit path="src/b.jsx">y</edit>' }], async (model) => ({ text: await collect(t.leanStream({ model, messages, project, onError: fail })) }));
assert.equal(got.text, '<edit path="src/App.jsx">x</edit>\n<edit path="src/b.jsx">y</edit>');

got = await play(Array(9).fill({ text: 'x', end: 'length' }), async (model) => ({ text: await collect(t.leanStream({ model, messages, onError: fail })) }));
assert.equal(got.bodies.length, 4);
got = await play(Array(9).fill({ text: 'x', end: 'length' }), async (model) => ({ text: await collect(t.leanStream({ model, messages, project, onError: fail })) }));
assert.equal(got.bodies.length, 4);

// An edit that doesn't fit is asked for once more, and never twice
const wrong = edit('src/components/Hero.jsx', ['<h1>Not there</h1>', '<h1>Hi</h1>']);
got = await play([{ text: edit('src/components/Hero.jsx', ['<h1 className="text-4xl">Welcome</h1>', '<h1>Hi</h1>']) }], async (model) => ({ done: await t.finishEdits(wrong + edit('src/App.jsx', ['<Hero />', '<Hero big />']), project, seen, model, 'x') }));
assert.deepEqual([got.bodies.length, got.done.failed.length, got.done.changed.sort()], [1, 0, ['src/App.jsx', 'src/components/Hero.jsx']]);
assert.ok(got.done.text.includes('<Hero big />') && got.done.text.includes('<h1>Hi</h1>') && got.done.text.includes(picture));
got = await play([{ text: wrong }], async (model) => ({ done: await t.finishEdits(wrong, project, seen, model, 'x') }));
assert.deepEqual([got.bodies.length, got.done.failed.length, got.done.changed.length], [1, 1, 0]);

const size = (m) => Math.ceil(JSON.stringify(m).length / 4);
console.log(`ok. One change reads about ${size(messages)} tokens here (${size(messages.slice(0, 2))} of them the part that is cached); the whole app is about ${size(files)}.`);
