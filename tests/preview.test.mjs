// Run: node tests/preview.test.mjs
// Live previews: the page never needs cdn.tailwindcss.com, and a full disk neither loses previews nor touches sign-ins.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-studio-preview-test-'));
process.env.TMPDIR = process.env.TEMP = process.env.TMP = path.join(work, 'tmp');
fs.mkdirSync(process.env.TEMP);
const data = path.join(work, 'data');
process.env.AI_STUDIO_DATA_DIR = data;

const load = async (name, file) => {
  const outfile = path.join(root, 'node_modules/.cache', `preview-test-${process.pid}-${name}.mjs`);
  await esbuild.build({ entryPoints: [path.join(root, file)], bundle: true, platform: 'node', format: 'esm', outfile, alias: { '@': root }, external: ['esbuild'], logLevel: 'error' });
  try {
    return await import(pathToFileURL(outfile).href);
  } finally {
    fs.rmSync(outfile, { force: true });
  }
};
const until = async (ok) => {
  for (let i = 0; i < 50 && !ok(); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(ok());
};
const forget = () => globalThis.__aiStudioPreviews.records.clear(); // What a server restart does

try {
  const { createPreview, writePreviewFile, loadPreview } = await load('store', 'lib/preview/store.ts');
  const { buildPreview } = await load('build', 'lib/preview/build.ts');

  // The page
  const rec = createPreview('someone');
  writePreviewFile(rec, 'src/main.jsx', "import './index.css';\nimport { createRoot } from 'react-dom/client';\ncreateRoot(document.getElementById('root')).render(<h1 className=\"p-4\">Hi</h1>);");
  writePreviewFile(rec, 'src/index.css', '@tailwind base;\n@tailwind utilities;');
  writePreviewFile(rec, 'tailwind.config.js', "import forms from '@tailwindcss/forms';\nexport default { content: [], plugins: [forms] };");
  const { html, ok } = await buildPreview(rec);
  assert.ok(ok);
  assert.doesNotMatch(html, /cdn\.tailwindcss\.com/);
  const script = html.match(/<script src="(\/preview-tools\/[^"]+)" data-plugins="forms"><\/script>/)?.[1];
  assert.ok(script, 'the page loads AI Studio\'s own styling script');
  const tool = path.join(root, 'public', script);
  assert.ok(fs.statSync(tool).size > 100_000);
  assert.equal(spawnSync(process.execPath, ['--check', tool]).status, 0);
  const installed = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/tailwindcss/package.json'), 'utf8')).version;
  assert.ok(script.includes(installed), 'run: node scripts/build-preview-styles.mjs');

  // Kept on the lasting disk
  const kept = path.join(data, 'previews', `${rec.id}.json`);
  await until(() => fs.existsSync(kept));
  forget();
  assert.equal((await loadPreview(rec.id)).files.size, 3);

  // The lasting disk refuses: the preview goes to the spare one, nothing half-written stays
  fs.rmSync(path.join(data, 'previews'), { recursive: true });
  fs.writeFileSync(path.join(data, 'previews'), '');
  const second = createPreview('someone');
  writePreviewFile(second, 'a.txt', 'still here');
  const spare = path.join(os.tmpdir(), 'ai-studio-spare', 'previews');
  await until(() => fs.existsSync(path.join(spare, `${second.id}.json`)));
  forget();
  assert.equal((await loadPreview(second.id)).files.get('a.txt'), 'still here');
  assert.deepEqual(fs.readdirSync(spare).filter((n) => n.endsWith('.tmp')), []);

  // Clean-up: old leftovers go, sign-ins, new files and everything else stay
  fs.rmSync(path.join(data, 'previews'));
  const home = 'ai-plans/' + 'a'.repeat(32);
  const old = new Date(Date.now() - 3 * 86400_000);
  const put = (p, { size = 200_000, at = old } = {}) => {
    const full = path.join(data, p);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, Buffer.alloc(size));
    fs.utimesSync(full, at, at);
    return p;
  };
  const agy = 'antigravity-plans/' + 'b'.repeat(32);
  const gone = [put(`${agy}/.gemini/antigravity-cli/conversations/1.db`), put(`${agy}/.gemini/antigravity-cli/brain/1/session-note.md`, { size: 10 }), put('previews/pv1.json.7.tmp'), put(`${home}/.cache/a/big.bin`), put(`${home}/antigravity/.cache/big.bin`), put(`${home}/.claude/debug/log.txt`)];
  const stay = [
    put(`${agy}/.gemini/antigravity-cli/conversations/2.db`, { at: new Date() }),
    put(`${agy}/.gemini/antigravity-cli/settings.json`),
    put(`${agy}/.gemini/oauth_creds.json`),
    put(`${agy}/.local/share/keyrings/login.keyring`),
    put('previews/pv1.json'),
    put('previews/pv2.json.7.tmp', { at: new Date() }),
    put(`${home}/.cache/new.bin`, { at: new Date() }),
    put(`${home}/.cache/small.json`, { size: 500 }),
    put(`${home}/.cache/oauth_token.bin`),
    put(`${home}/.claude/.credentials.json`),
    put(`${home}/.claude/projects/x.jsonl`),
    put(`${home}/antigravity/.local/share/keyrings/login.keyring`),
    put('other/.cache/big.bin'),
  ];
  const { freeDiskSpace } = await load('disk', 'lib/server/disk-space.ts');
  await freeDiskSpace(data);
  for (const p of gone) assert.ok(!fs.existsSync(path.join(data, p)), `should be removed: ${p}`);
  for (const p of stay) assert.ok(fs.existsSync(path.join(data, p)), `must stay: ${p}`);
  console.log('preview tests passed');
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
