// Run: node tests/usage-limits.test.mjs
/** The limit bars: percentages, when they start again, and which limit counts. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { build } from 'esbuild';

const out = await build({ stdin: { contents: `export * from './lib/ai/usage-limits'; export { companyLimitMessage } from './lib/ai/company-ai';`, resolveDir: path.resolve('.'), loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node', alias: { '@': path.resolve('.') }, logLevel: 'error' });
const t = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

// Not 100% before the limit, and not 0% once something was used
assert.deepEqual([[0, 100], [1, 100000], [99999, 100000], [100000, 100000], [150000, 100000], [21, 100]].map(([u, l]) => t.percentUsed(u, l)), [0, 1, 99, 100, 100, 21]);

const now = Date.parse('2027-01-01T08:00:00Z');
const core = {
  windowTokens: 1_000_000, windowHours: 5, weeklyTokens: 2_500_000, monthlyTokens: 5_000_000, usedWindow: 210_000, usedWeek: 2_300_000, usedMonth: 3_000_000,
  windowEnds: '2027-01-01T10:30:00Z', weekEnds: '2027-01-04T21:00:00Z', monthEnds: '2027-01-14T10:00:00Z',
};
const show = (u, zone = 'Asia/Kolkata') => t.limitBars(u, now, zone).map((b) => [b.id, b.label, b.percent, b.level, b.resets.replace(/\s/g, ' ')]);
assert.deepEqual(show(core), [
  ['window', '5-hour limit', 21, 'ok', 'Resets at 4:00 PM'],
  ['week', 'Weekly limit', 92, 'full', 'Resets Tue 2:30 AM'],
  ['month', 'Monthly limit', 60, 'ok', 'Resets 14 Jan'],
]);
assert.equal(t.limitBars(core, now)[0].detail, '210K of 1M tokens used');
assert.equal(t.tightest(t.limitBars(core, now)).id, 'week');
assert.equal(show({ ...core, windowHours: 8 }, 'Europe/London')[0].join(), 'window,8-hour limit,21,ok,Resets at 10:30 AM');

// A window or week that is over or never began counts as empty, also on a page left open
assert.deepEqual(show({ ...core, windowEnds: '2027-01-01T07:59:00Z', weekEnds: null }).slice(0, 2).map((b) => [b[2], b[4]]), [[0, 'Starts with your next build'], [0, 'Starts with your next build']]);

// Pro: the month only. No limits at all: no bars. A month that is over: no wrong date
assert.deepEqual(show({ ...core, windowTokens: null, weeklyTokens: null }).map((b) => b[0]), ['month']);
assert.deepEqual(show({ ...core, windowTokens: null, weeklyTokens: null, monthlyTokens: null }), []);
assert.equal(t.tightest([]), null);
assert.equal(show({ ...core, monthEnds: '2026-12-14T10:00:00Z' })[2][4], '');

// What the chat says when a limit is reached
const at = { hours: 5, resetsAt: '2027-01-01T10:30:00Z' };
assert.match(t.companyLimitMessage('window', 'CORE', 1_000_000, 'Core', null, at), /your 1M tokens for these 5 hours\. Add tokens to keep building now, or wait until Fri, 1 Jan, 4:00.pm \(India time\)\./i);
assert.match(t.companyLimitMessage('week', 'CORE', 2_500_000, 'Core', null, { resetsAt: core.weekEnds }), /2\.5M tokens for this week\..*Tue, 5 Jan, 2:30.am/i);
assert.match(t.companyLimitMessage('window', 'CORE', 1_000_000), /^You've used all 1M CORE tokens for these 5 hours\. To keep/);
assert.match(t.companyLimitMessage('month', 'CORE', 5_000_000, 'Core', core.monthEnds), /this month\..*14 January/);

console.log('usage limits: ok');
