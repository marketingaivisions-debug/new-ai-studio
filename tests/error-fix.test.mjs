// Run: node tests/error-fix.test.mjs
import assert from 'node:assert/strict';
import { errorKind, previewFixPrompt, chatErrorFixPrompt, shortError, isConnectionError, MAX_AUTO_FIX_RETRIES } from '../lib/ai/error-fix.ts';

const cases = [
  ['authentication failed or timed out\nOpen More, then AI, and connect your Google account (Antigravity) again, then try again.', 'reconnect'],
  ['Connect your Google account again', 'reconnect'],
  ['Your AI sign-in has expired. Sign in again.', 'reconnect'],
  ['You have reached your monthly limit for AI STUDIO CORE.', 'limit'],
  ['The 8-hour limit is used up. It resets at 14:00.', 'limit'],
  ['Server is busy right now, try again in a minute.', 'retry'],
  ['Failed to apply code', 'retry'],
  ['Generation failed', 'retry'],
];
assert.ok(isConnectionError('network error') && isConnectionError('The app could not start. Check your internet connection and reload the preview.'));
assert.ok(!isConnectionError('These packages could not be loaded: foo') && !isConnectionError('src/App.jsx:5:2: Unexpected token'));
for (const [text, want] of cases) assert.equal(errorKind(text), want, text);

const missing = previewFixPrompt({ kind: 'missing', detail: 'src/components/Hero.jsx', parts: ['src/components/Hero.jsx', 'src/Footer.jsx'] });
assert.match(missing, /- components\/Hero\.jsx/);
assert.match(missing, /- Footer\.jsx/);
assert.doesNotMatch(missing, /src\//);

const err = previewFixPrompt({ kind: 'error', detail: "SyntaxError: Unexpected token '<' (12:4)" });
assert.match(err, /Unexpected token '<' \(12:4\)/);
assert.match(err, /keep everything else/i);

assert.match(chatErrorFixPrompt('Failed to apply code'), /Failed to apply code/);

assert.equal(shortError('\n\n  first line  \nsecond'), 'first line');
assert.equal(shortError('x'.repeat(300)).length, 140);
assert.equal(MAX_AUTO_FIX_RETRIES, 3);

console.log('error-fix: all passed');
