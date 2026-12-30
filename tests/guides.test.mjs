// Run: node tests/guides.test.mjs
/** Every "Learn How It Works" button opens a guide that exists and is complete, and every guide has a button. */
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import ts from 'typescript';

const js = ts.transpileModule(fs.readFileSync('lib/guide/guides.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  .replace(/^import .*brand.*$/m, fs.existsSync('config/brand.ts') ? `const { brand } = await import(${JSON.stringify('data:text/javascript,' + encodeURIComponent(ts.transpileModule(fs.readFileSync('config/brand.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText))});` : '');
const { GUIDES } = await import('data:text/javascript,' + encodeURIComponent(js));
const ids = Object.keys(GUIDES);

const files = execSync('git ls-files -co --exclude-standard app components', { encoding: 'utf8' }).split('\n').filter((f) => f.endsWith('.tsx'));
const used = new Map();
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8');
  for (const m of text.matchAll(/\bguide=(?:"([^"]+)"|\{([^}]*)\})/g)) {
    const found = m[1] ? [m[1]] : [...m[2].replace(/===\s*'[^']*'/g, '').matchAll(/'([^']+)'/g)].map((x) => x[1]);
    for (const id of found) used.set(id, [...(used.get(id) || []), f]);
  }
}

for (const [id, where] of used) assert.ok(ids.includes(id), `${where.join(', ')} opens the guide "${id}", which does not exist`);
assert.deepEqual(ids.filter((id) => !used.has(id)), [], 'guides without a button');

const seen = new Map();
for (const [id, g] of Object.entries(GUIDES)) {
  for (const part of ['title', 'overview', 'purpose', 'example']) assert.ok(typeof g[part] === 'string' && g[part].trim(), `${id}: ${part} is empty`);
  assert.ok(g.steps.length >= 2 && g.steps.length <= 7, `${id}: ${g.steps.length} steps`);
  assert.ok(g.tips.length >= 1 && g.tips.length <= 5, `${id}: ${g.tips.length} tips`);
  const all = JSON.stringify(g);
  assert.doesNotMatch(all, /claude|deepseek|undefined/i, `${id}: a word customers should not see`);
  assert.ok(!seen.has(g.overview), `${id} repeats the overview of ${seen.get(g.overview)}`);
  seen.set(g.overview, id);
}
console.log(`guides: ${ids.length} guides, ${[...used.values()].flat().length} buttons, all good`);
