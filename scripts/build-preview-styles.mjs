/**
 * Makes public/preview-tools/tailwind-<version>.js from scripts/preview-styles/tailwind-browser.js and the installed
 * Tailwind 3. The result is kept in the repository; run this again after changing either:
 *   node scripts/build-preview-styles.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(path.join(root, 'node_modules', p), 'utf8');
const version = JSON.parse(read('tailwindcss/package.json')).version;

// What Tailwind asks of the computer it normally runs on: one file (its base styles), and nothing else
const STAND_INS = {
  fs: `const css = ${JSON.stringify(read('tailwindcss/lib/css/preflight.css'))}; module.exports = { readFileSync: () => css, statSync: () => ({ mtimeMs: 0 }), existsSync: () => false };`,
  path: `const join = (...p) => p.filter(Boolean).join('/'); module.exports = { join, resolve: join, dirname: (p) => p, extname: () => '', basename: (p) => p, relative: (a, b) => b, sep: '/', isAbsolute: () => true };`,
  url: 'module.exports = {};',
  crypto: 'module.exports = {};',
};

const result = await esbuild.build({
  entryPoints: [path.join(root, 'scripts/preview-styles/tailwind-browser.js')],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  charset: 'utf8',
  legalComments: 'none',
  define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}', __dirname: '""', __filename: '""', global: 'globalThis' },
  banner: { js: `/* Tailwind CSS v${version} (MIT License, Copyright (c) Tailwind Labs, Inc.) and its plugins, with PostCSS (MIT License, Copyright 2013 Andrey Sitnik) and other MIT-licensed packages, for AI Studio previews. Made by scripts/build-preview-styles.mjs */` },
  plugins: [
    {
      name: 'stand-ins',
      setup(b) {
        // Packages with a browser version of their own (postcss) already leave these out
        b.onResolve({ filter: /^(node:)?(fs|path|url|crypto)$/ }, (a) => (a.importer.includes('object-hash') ? undefined : { path: a.path.replace('node:', ''), namespace: 'stand-in' }));
        b.onResolve({ filter: /^object-hash$/ }, () => ({ path: require.resolve('object-hash/dist/object_hash.js') }));
        b.onLoad({ filter: /.*/, namespace: 'stand-in' }, (a) => ({ contents: STAND_INS[a.path], loader: 'js' }));
      },
    },
  ],
});
const dir = path.join(root, 'public/preview-tools');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `tailwind-${version}.js`);
fs.writeFileSync(file, result.outputFiles[0].text);
console.log(`${path.relative(root, file)}: ${Math.round(result.outputFiles[0].text.length / 1024)} KB`);
