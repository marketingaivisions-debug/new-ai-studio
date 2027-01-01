// Run: node tests/prompt-accuracy.test.mjs
// What people ask for reaches the AI whole, nothing of ours overrides it, and the finished code is held against it.
// No AI here: these are the plain parts around it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outfile = path.join(root, 'node_modules/.cache', `prompt-accuracy-test-${process.pid}.mjs`);
await esbuild.build({
  stdin: {
    contents: `export * from '@/lib/ai/requirements'; export * from '@/lib/ai/new-app'; export * from '@/lib/ai/prompt-polish'; export * from '@/lib/ai/lean-build'; export * from '@/lib/ai/lean-context'; export * from '@/lib/ai/diff-edits'; export * from '@/lib/ai/sse'; export * from '@/lib/ai/code-check';`,
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true, platform: 'node', format: 'esm', outfile, alias: { '@': root }, packages: 'external', logLevel: 'error',
});
const t = await import(pathToFileURL(outfile).href).finally(() => fs.rmSync(outfile, { force: true }));

// ---------- before the first build, everything they said counts
const shop = 'Create a modern mobile shop landing page with a black and gold theme and online payment.';
assert.equal(t.wholeRequest(shop, []), shop, 'one message stays exactly as it was typed');
assert.equal(t.wholeRequest(shop, [{ type: 'system', content: 'Hello' }, { type: 'user', content: shop }]), shop, 'sent again: still once');
const answered = t.wholeRequest('Razorpay', [
  { type: 'user', content: shop },
  { type: 'ai', content: 'Which payment provider?', metadata: { question: { text: 'Which payment provider?' } } },
]);
for (const part of [shop, 'Which payment provider?', 'newest message: Razorpay']) assert.ok(answered.includes(part), part);
assert.ok(t.wholeRequest('try again', [{ type: 'user', content: shop }, { type: 'error', content: 'It failed' }]).includes(shop));
const long = t.wholeRequest('go on', Array.from({ length: 12 }, (_, i) => ({ type: 'user', content: `wish ${i} ${'x'.repeat(3000)}` })));
assert.ok(long.length < 13_000 && long.includes('wish 11') && !long.includes('wish 1 '), 'the newest are kept when there is too much');

// ---------- the list of what they asked for
const draft = '<must_have>\n- kind: landing page\n- look: black and gold\n- section: prices\n2. section: customer reviews\n- not: none\n</must_have>\nGOAL: sell phones.\nSTYLE: black #0b0b0b, gold #d4af37';
const { items, rest } = t.mustHaves(draft);
assert.deepEqual(items, ['kind: landing page', 'look: black and gold', 'section: prices', 'section: customer reviews']);
assert.ok(rest.startsWith('GOAL') && !rest.includes('must_have'));
assert.deepEqual(t.mustHaves(null), { items: [], rest: '' });
const sent = t.withBrief(shop, rest, { items });
assert.ok(sent.startsWith(shop) && sent.indexOf('customer reviews') < sent.indexOf('DESIGN BRIEF'), 'their words, then the list, then the brief');
assert.ok(t.withBrief(shop, '', { items }).includes('customer reviews') && !t.withBrief(shop, '', { items }).includes('DESIGN BRIEF'));
assert.ok(t.shouldPolish('a shop, with my logo from https://example.com/logo.png', { isEdit: false }), 'a link no longer skips the plan');
assert.ok(!t.shouldPolish('I want to recreate the x', { isEdit: false, copying: true }));

// ---------- nothing of ours overrides them
const system = t.newAppSystem({ hideNames: true, copying: false });
for (const bad of [/Footer minimum/i, /ALWAYS include a Navigation/i, /fewer files/i, /fewer COMPLETE/i, /Use ONLY React/i, /Prefer system fonts/i, /bg-blue-/, /scraped/i, /MODIFY the existing app/i]) assert.ok(!bad.test(system + t.DESIGN_QUALITY_RULES), String(bad));
assert.ok(/dashboard[^.]*without a marketing hero/i.test(system));
assert.ok(t.newAppSystem({ hideNames: false, copying: true }).includes('COPYING A WEBSITE'));
assert.ok(t.isCopyRequest('I want to recreate the https://a.b website as a complete React application based on') && !t.isCopyRequest('I want to recreate the look of my shop'));

// ---------- no notes for the AI to copy instead of writing code
const talk = [
  { type: 'user', content: 'add a team page' },
  { type: 'ai', content: 'The team page is there.', metadata: { appliedFiles: ['src/pages/Team.jsx'] } },
  { type: 'user', content: 'add a contact page' },
  { type: 'ai', content: "I'll build it.\n[Created src/pages/Contact.jsx, updated src/App.jsx]" },
  { type: 'user', content: 'it is not there' },
];
const history = t.chatHistory(talk, 'it is not there');
assert.ok(history.filter((m) => m.role === 'assistant').every((m) => !/\[(Created|Updated)|src\//.test(m.content)), JSON.stringify(history));
assert.ok(history[2].role === 'user' && history[2].content.includes('src/pages/Team.jsx') && history[2].content.endsWith('add a contact page'));
assert.ok(t.wroteNothing("I'll build it.\n[Created src/pages/Contact.jsx]") && !t.wroteNothing('<edit path="a">') && !t.wroteNothing('<question>x</question>'));

// ---------- a colour change reaches files it was not given
const files = Object.fromEntries(['Hero', 'Pricing', 'Footer', 'Header', 'Gallery', 'Team', 'Faq', 'Contact'].map((n) => [`src/components/${n}.jsx`, `export default function ${n}() {\n  return <section className="bg-blue-600 text-white"><h2 className="hover:bg-blue-700">${n}</h2></section>;\n}`]));
files['src/App.jsx'] = Object.keys(files).map((p) => `import ${p.split('/').pop().slice(0, -4)} from './components/${p.split('/').pop().slice(0, -4)}';`).join('\n');
const request = "Keep the existing website layout unchanged. Only change the primary color to dark green and update the hero heading to 'Grow Your Business Smarter'.";
const project = t.leanProject(files, request, []);
assert.ok(project.shown.length <= 5);
const message = t.leanMessages(project, { services: '', recent: [], request, notes: '' });
for (const p of Object.keys(files).filter((f) => f !== 'src/App.jsx')) assert.ok(message[2].content.includes(`${p}: bg-blue-600`), p);
assert.ok(!t.leanMessages(project, { services: '', recent: [], request: 'add a phone number', notes: '' })[2].content.includes('COLOURS IN USE'));
const recolour = Object.keys(files).filter((f) => f !== 'src/App.jsx').map((p) => `<edit path="${p}">\n<search all="true">bg-blue-600</search>\n<replace>bg-green-900</replace>\n</edit>`).join('\n');
const done = t.applyEdits(recolour, project.files, new Set(project.shown));
assert.deepEqual([done.changed.length, done.failed.length, /bg-blue-600/.test(done.text)], [8, 0, false]);

// ---------- the finished code
const answer = `<file path="src/App.jsx">\nimport Hero from './components/Hero';\nimport Pricing from "./components/Pricing.jsx";\nimport { list } from '../src/data/list';\nimport logo from './logo.svg';\nimport './index.css';\nimport { Menu } from 'lucide-react';\n</file>\n<file path="components/Hero.jsx">\nexport default function Hero() { return <h1 className="text-[#d4af37] bg-black">Gold phones</h1>; }\n</file>\n<explanation>Done.</explanation>`;
const written = t.filesIn(answer);
assert.deepEqual(Object.keys(written), ['src/App.jsx', 'src/components/Hero.jsx']);
assert.deepEqual(t.missingFiles(written).sort(), ['src/components/Pricing.jsx', 'src/data/list']);
assert.deepEqual(t.unusedParts({ ...written, 'src/pages/Contact.jsx': "import '../components/Hero'", 'src/pages/Shop.jsx': '', 'src/App.jsx': "const S = lazy(() => import('./pages/Shop'));" }, ['src/components/Hero.jsx', 'src/pages/Contact.jsx', 'src/pages/Shop.jsx']), ['src/pages/Contact.jsx']);
const fixed = t.withFiles(answer, { ...written, 'src/components/Pricing.jsx': 'x' });
assert.ok((fixed.match(/<file /g) || []).length === 3 && fixed.endsWith('<explanation>Done.</explanation>'));
const outline = t.outlineOf(`import a from 'b';\nconst items = [{ name: "Pixel 11", price: "₹49,999" }];\nexport default function P() { const [n, setN] = useState(0); return <form onSubmit={go} className="bg-[#0b0b0b] text-[#d4af37]"><h2>Best offers</h2><Phone /></form>; }`);
for (const part of ['Pixel 11', '₹49,999', 'Best offers', 'form', 'onSubmit', 'bg-[#0b0b0b]']) assert.ok(outline.includes(part), part);
const check = t.checkInput({ request: shop, items, files: written });
assert.ok(check.includes(shop) && check.includes('Gold phones') && check.includes('section: prices'));
const change = t.checkInput({ request, items: [], files: t.filesIn(done.text), before: files });
assert.ok(change.includes('AFTER THE CHANGE') && !/^\+.*bg-blue-600/m.test(change));
assert.deepEqual(t.readCheck('OK'), []);
assert.deepEqual(t.readCheck('It looks fine, nothing missing: all good'), []);
assert.deepEqual(t.readCheck('MISSING: customer reviews section\n- **MISSING:** gold on the buttons\nMISSING: customer reviews section'), ['customer reviews section', 'gold on the buttons']);
assert.ok(t.needsCheck(shop, { copying: false }) && !t.needsCheck('The preview shows this error. Fix it', { copying: false }) && !t.needsCheck('Text is x. Change nothing else.', { copying: false }));
assert.ok(t.repairFiles(written, ['customer reviews section']).includes('src/App.jsx'));
assert.ok(!/read_file/.test(t.REPAIR_SYSTEM) && /not shown, leave that file alone/.test(t.REPAIR_SYSTEM));

// ---------- a long message that arrives in pieces
const line = `data: ${JSON.stringify({ type: 'complete', generatedCode: 'é₹'.repeat(5000) })}\n\n`;
const bytes = new TextEncoder().encode(line);
const read = t.lineReader();
const got = [];
for (let i = 0; i < bytes.length; i += 1001) got.push(...read(bytes.slice(i, i + 1001)));
assert.equal(got.filter(Boolean).length, 1);
assert.equal(JSON.parse(got[0].slice(6)).generatedCode.length, 10_000);

// ---------- what the live tests of 2026-12-30 showed
assert.deepEqual(t.missingFiles({ 'src/components/Contact.jsx': "import { db } from '../lib/lumen';" }), [], 'the database file is AI Studio’s own');
const shopFiles = { 'src/App.jsx': "import Shop from './Shop';", 'src/Shop.jsx': "import { p } from './products';", 'src/products.js': 'export const p = [{ name: "Wool Coat", price: 480 }];', 'src/Old.jsx': 'export default () => <h2 className="bg-blue-900">Our agency services</h2>;' };
assert.deepEqual(Object.keys(t.filesInUse(shopFiles)), ['src/App.jsx', 'src/Shop.jsx', 'src/products.js']);
const seenShop = t.checkInput({ request: 'a fashion shop with a beige theme and prices', items: [], files: shopFiles, before: { 'src/App.jsx': '', 'src/Old.jsx': '' } });
assert.ok(seenShop.includes('price 480') && !seenShop.includes('agency') && !seenShop.includes('bg-blue-900'));
const bad = await t.codeMistakes({ 'src/Checkout.jsx': 'export default () => (\n  <divclassName="a">x</div>\n);', 'src/Footer.jsx': "import { Mail, Facebook } from 'lucide-react';\nexport default () => <Mail />;", 'src/Ok.jsx': 'export default () => <p>ok</p>;' });
assert.ok(bad.length === 2 && bad[0].includes('src/Checkout.jsx does not run, line 2') && bad[1].includes('Facebook') && !bad[1].includes('Mail,'), JSON.stringify(bad));
const photo = (id) => `https://images.unsplash.com/photo-${id}?w=800`;
const web = globalThis.fetch;
globalThis.fetch = async (url) => new Response(null, { status: String(url).includes('dead') ? 404 : 200 });
assert.deepEqual(await t.withoutDeadPhotos({ 'a.jsx': photo('1-dead') + ' ' + photo('2-fine'), 'b.jsx': photo('2-fine') }), { 'a.jsx': photo('2-fine') + ' ' + photo('2-fine') });
globalThis.fetch = async () => { throw new Error('offline'); };
assert.deepEqual(await t.withoutDeadPhotos({ 'a.jsx': photo('1-dead') }), {}, 'no internet: nothing is changed');
globalThis.fetch = web;
assert.ok(/no website in this project yet/.test(t.newAppSystem({ hideNames: false, copying: false })));

// ---------- what the live test of 2027-01-01 showed: "The change is made." and nothing had changed
const noCode = (a, q) => t.answerWithoutCode(a, q);
assert.equal(noCode('<plan>Green charts and icon.</plan>', 'make the charts green'), '');
assert.equal(noCode('<explanation>The charts are now green.</explanation>', 'make the charts green'), '');
assert.equal(noCode('I updated the icon.', 'make the icon green'), '');
assert.equal(noCode('<explanation>You are welcome!</explanation>', 'thank you'), 'You are welcome!');
assert.equal(noCode('Your site has 12 sections.', 'how many sections does it have?'), 'Your site has 12 sections.');
assert.ok(t.colourMap({ 'public/favicon.svg': '<svg><rect fill="#4F46E5"/></svg>' }).includes('public/favicon.svg: '), 'the tab icon gets the new colour too');

// ---------- what the live test of 2027-01-01 showed: the style sheet was dropped, and with it the fonts
const css = '@tailwind base;\n.serif {\n  font-family: serif;\n}';
for (const end of ['', '\n</style>', '\n</css>']) {
  const whole = t.withoutUnfinished('<file path="src/index.css">\n' + css + end + '\n<file path="src/App.jsx">\na\n</file>');
  assert.deepEqual([t.filesIn(whole.text)['src/index.css'], t.filesIn(whole.text)['src/App.jsx'], whole.cut], [css, 'a', []], end);
}
assert.deepEqual(t.withoutUnfinished('<file path="src/index.css">\n.a {\n  color:\n<file path="src/App.jsx">\na\n</file>').cut, ['src/index.css']);
assert.deepEqual(t.ownClasses({ 'src/A.jsx': '<h1 className="serif flex text-xl animate-slide-in animate-spin"><p className={`reveal ${x ? "b" : "c"} font-display hover:underline`} /></h1>' }), ['serif', 'animate-slide-in', 'reveal', 'font-display']);
assert.ok(t.cutProblem('src/index.css', { 'src/A.jsx': '<h1 className="serif">' }).includes('classes the app uses: serif'));

console.log('prompt accuracy: ok');
