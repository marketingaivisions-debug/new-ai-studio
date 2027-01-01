// Run: node tests/usage-limits.test.mjs
/** The limit bars: percentages, when they start again, and which limit counts. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { build } from 'esbuild';

const out = await build({ stdin: { contents: `export * from './lib/ai/usage-limits';`, resolveDir: path.resolve('.'), loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node', alias: { '@': path.resolve('.') }, logLevel: 'error' });
const t = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

// 23:59 and 00:00 in India are on both sides of a new day
assert.equal(t.nextDayStart(Date.parse('2027-01-01T18:29:00Z')).toISOString(), '2027-01-01T18:30:00.000Z');
assert.equal(t.nextDayStart(Date.parse('2027-01-01T18:30:00Z')).toISOString(), '2027-01-02T18:30:00.000Z');

// Not 100% before the limit, and not 0% once something was used
assert.deepEqual([[0, 100], [1, 100000], [99999, 100000], [100000, 100000], [150000, 100000], [21, 100]].map(([u, l]) => t.percentUsed(u, l)), [0, 1, 99, 100, 100, 21]);

const now = Date.parse('2027-01-01T08:00:00Z');
const core = { windowTokens: 1_500_000, monthlyTokens: 5_000_000, usedWindow: 315_000, usedMonth: 4_600_000, monthEnds: '2027-01-14T10:00:00Z' };
const bars = t.limitBars(core, now, 'Asia/Kolkata');
assert.deepEqual(bars.map((b) => [b.id, b.percent, b.level, b.resets.replace(/\s/g, ' '), b.detail]), [
  ['today', 21, 'ok', 'Resets at 12:00 AM', '315K of 1.5M tokens used'],
  ['month', 92, 'full', 'Resets 14 Jan', '4.6M of 5M tokens used'],
]);
assert.equal(t.tightest(bars).id, 'month');
assert.equal(t.limitBars(core, now, 'Europe/London')[0].resets.replace(/\s/g, ' '), 'Resets at 6:30 PM');

// Pro: no daily limit. No limits at all: no bars. A month that is over: no wrong date
assert.deepEqual(t.limitBars({ ...core, windowTokens: null }, now).map((b) => b.id), ['month']);
assert.deepEqual(t.limitBars({ ...core, windowTokens: null, monthlyTokens: null }, now), []);
assert.equal(t.tightest([]), null);
assert.equal(t.limitBars({ ...core, monthEnds: '2026-12-14T10:00:00Z' }, now)[1].resets, '');

console.log('usage limits: ok');
