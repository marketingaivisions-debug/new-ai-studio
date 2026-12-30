// Run: node tests/google-key.test.mjs
// A person's own Google AI Studio key: both kinds are recognised, a free key starts on a free model, and Google's
// refusals are told in plain words. Google is a stand-in here: nothing leaves this computer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = async (name, file) => {
  const outfile = path.join(root, 'node_modules/.cache', `google-key-test-${process.pid}-${name}.mjs`);
  await esbuild.build({ entryPoints: [path.join(root, file)], bundle: true, platform: 'node', format: 'esm', outfile, alias: { '@': root }, packages: 'external', logLevel: 'error' });
  try {
    return await import(pathToFileURL(outfile).href);
  } finally {
    fs.rmSync(outfile, { force: true });
  }
};

const { providerOfKey, startingModel } = await load('connect', 'lib/ai/connect-keys.ts');
const { apiProviderById, apiProviderSettings } = await load('providers', 'lib/ai/api-providers.ts');
const server = await load('server', 'lib/ai/api-provider-server.ts');

// Which provider a pasted key belongs to
assert.equal(providerOfKey('AQ.made-up-key'), 'gemini');
assert.equal(providerOfKey(' AIzaMadeUpKey '), 'gemini');
assert.equal(providerOfKey('sk-or-made-up'), 'openrouter');
assert.equal(providerOfKey('something-else'), null);

const LISTED = ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-3.8-flash-tts', 'gemini-3.8-live', 'gemini-3.1-pro-preview', 'gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-helium', 'gemini-live-1', 'gemini-embedding-2', 'gemini-3-pro-image', 'veo-4', 'lyria-3', 'genie-4', 'gemini-omni-1.2-flash'];
const GOOD = 'AQ.good-made-up-key';
const sent = [];
let answer = null; // what the next chat request gets
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  assert.ok(url.startsWith('https://generativelanguage.googleapis.com/v1beta/openai/'), url);
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  sent.push(init.body ? JSON.parse(init.body) : null);
  if (new Headers(init.headers).get('authorization') !== `Bearer ${GOOD}`) return reply([{ error: { code: 400, message: 'Invalid Auth key.', status: 'INVALID_ARGUMENT' } }], 400);
  if (url.endsWith('/models')) return reply({ object: 'list', data: LISTED.map((id) => ({ id: `models/${id}`, object: 'model' })) });
  return reply(...answer);
};

const gemini = apiProviderById('gemini');
const withKey = (key) => ({ GEMINI_API_KEY: key });
const list = (key, own = true) => server.providerModels(gemini, apiProviderSettings(gemini, withKey(key)), own);

// The model list: only models that write apps, and a free one first
const { models, error } = await list(GOOD);
assert.equal(error, undefined);
const ids = models.map((m) => m.id.replace('api:gemini/models/', ''));
for (const id of ['gemini-helium', 'gemini-4-hydrogen', 'gemini-4-carbon', 'gemini-3.8-flash']) assert.ok(ids.includes(id), id);
for (const id of ['gemini-3.8-flash-tts', 'gemini-3.8-live', 'gemini-live-1', 'gemini-embedding-2', 'gemini-3-pro-image', 'veo-4', 'lyria-3', 'genie-4', 'gemini-omni-1.2-flash']) assert.ok(!ids.includes(id), id);
assert.equal(startingModel(models), 'api:gemini/models/gemini-helium');
assert.equal(models.find((m) => m.id.endsWith('/gemini-4-carbon')).label, 'Gemini 4 Carbon');
const without = (...names) => models.filter((m) => !names.some((n) => m.id.endsWith(n)));
assert.equal(startingModel(without('gemini-helium')), 'api:gemini/models/gemini-4-hydrogen');
assert.match(startingModel(without('gemini-helium', 'gemini-4-hydrogen')), /-flash$/);
// Other providers keep their own order
assert.equal(startingModel([{ id: 'api:openrouter/google/gemini-helium' }, { id: 'api:openrouter/anthropic/claude-sonnet-5' }]), 'api:openrouter/anthropic/claude-sonnet-5');

// A refused key, in plain words
assert.match((await list('AQ.wrong-made-up')).error, /didn't accept your API key\. A new key can take a minute/);
assert.match((await list('AQ.wrong-server-key', false)).error, /server's API key/);

// Errors while building
const { generateText } = await import('ai');
const build = async (key, body) => {
  answer = body;
  const m = server.apiChatModel('api:gemini/models/gemini-helium', withKey(key), new Set(['gemini']));
  try {
    return (await generateText({ model: m.model, prompt: 'hi', maxRetries: 0 })).text;
  } catch (e) {
    return m.explain(e);
  }
};
assert.match(await build('AQ.wrong-made-up'), /didn't accept your API key/);
assert.match(await build(GOOD, [[{ error: { code: 429, message: 'quota', status: 'RESOURCE_EXHAUSTED' } }], 429]), /Google's free plan/);
const other = await build(GOOD, [{ error: { code: 400, message: 'Bad schema', status: 'INVALID_ARGUMENT' } }, 400]);
assert.doesNotMatch(other, /API key/);
// Google wraps its refusals in a list (seen live on 2026-12-30): the reason still reaches the person
assert.match(await build(GOOD, [[{ error: { code: 400, message: 'User location is not supported for the API use.', status: 'FAILED_PRECONDITION' } }], 400]), /User location is not supported/);
// Its name for the output limit: asked once more without one
answer = [[{ error: { code: 400, message: 'max_output_tokens must be lower', status: 'INVALID_ARGUMENT' } }], 400];
sent.length = 0;
const limited = server.apiChatModel('api:gemini/models/gemini-helium', withKey(GOOD), new Set(['gemini']));
await generateText({ model: limited.model, prompt: 'hi', maxRetries: 0, maxOutputTokens: 65536 }).catch(() => {});
assert.deepEqual(sent.map((b) => b.max_tokens ?? b.max_completion_tokens ?? null), [65536, null]);
assert.equal(await build(GOOD, [{ id: 'x', object: 'chat.completion', created: 1, model: 'm', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'hello' } }] }]), 'hello');

console.log('google-key: all passed');
