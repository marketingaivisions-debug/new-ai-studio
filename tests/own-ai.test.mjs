// Run: node tests/own-ai.test.mjs
// People's own API keys at every provider: a key is tried before it is saved, refusals are told in plain words, the
// newest model comes first, and changes are sent small. The providers are stand-ins: nothing leaves this computer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outfile = path.join(root, 'node_modules/.cache', `own-ai-test-${process.pid}.mjs`);
await esbuild.build({
  stdin: {
    contents: `export * from '@/lib/ai/connect-keys'; export * from '@/lib/ai/api-providers'; export * from '@/lib/ai/api-provider-server'; export * from '@/lib/ai/lean-build'; export * from '@/lib/ai/anthropic-errors'; export { generateText, streamText, APICallError } from 'ai';`,
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true, platform: 'node', format: 'esm', outfile, alias: { '@': root }, packages: 'external', logLevel: 'error',
});
const t = await import(pathToFileURL(outfile).href).finally(() => fs.rmSync(outfile, { force: true }));
console.warn = () => {};

const KEY = 'made-up-key-1234567890';
let provider;
let sent;
/** list: model ids, or [body, status]. chat(body, nth): [body, status], a stream of pieces, or an Error */
function standIn(id, list, chat) {
  provider = t.apiProviderById(id);
  sent = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input?.url ?? input);
    assert.ok(url.startsWith(provider.baseURL), url);
    const reply = ([body, status = 200]) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/key')) return reply([{ data: {} }]);
    if (url.endsWith('/models')) return reply(typeof list[0] === 'string' ? [{ data: list.map((m) => ({ id: m })) }] : list);
    const body = JSON.parse(init.body);
    sent.push(body);
    const a = chat(body, sent.length);
    if (a instanceof Error) throw a;
    if (a.pieces) return new Response(a.pieces.map((p) => `data: ${typeof p === 'string' ? p : JSON.stringify(p)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
    return reply(a);
  };
}
const OK = [{ id: 'x', created: 1, model: 'x', choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }];
const text = (content, end = 'stop') => ({ pieces: [{ id: 'x', created: 1, model: 'x', choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] }, { id: 'x', created: 1, model: 'x', choices: [{ index: 0, delta: {}, finish_reason: end }] }, '[DONE]'] });
let n = 0;
const settings = () => t.apiProviderSettings(provider, { [provider.keyEnv]: `${KEY}-${++n}` });
const tryKey = () => t.tryProviderKey(provider, settings());

// ---------- the newest model of each kind first, never the oldest and dearest
const OR = ['anthropic/claude-opus-4', 'anthropic/claude-opus-4.1', 'anthropic/claude-opus-5.6', 'anthropic/claude-opus-5.6:batch', 'anthropic/claude-3-opus', 'anthropic/claude-sonnet-4.5', 'anthropic/claude-sonnet-5.6', 'openai/gpt-6.2-sol', 'openai/gpt-5.6-sol', 'openai/gpt-6.2-cyber', 'z-ai/glm-5.3:free', 'google/gemma-4-31b-it:free'];
const or = t.startingModels(OR.map((id) => ({ id: `api:openrouter/${id}` })));
assert.deepEqual(or.best.slice(0, 3), ['api:openrouter/anthropic/claude-opus-5.6', 'api:openrouter/anthropic/claude-sonnet-5.6', 'api:openrouter/openai/gpt-6.2-sol']);
assert.equal(or.free[0], 'api:openrouter/z-ai/glm-5.3:free');
assert.equal(t.startingModel(['claude-opus-4-20250514', 'claude-opus-4-8'].map((id) => ({ id: `api:cline/${id}` }))), 'api:cline/claude-opus-4-8');
assert.equal(t.startingModel(['openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-120b'].map((id) => ({ id: `api:groq/${id}` }))), 'api:groq/openai/gpt-oss-120b');

// ---------- a good key at every provider people can bring a key for
const people = t.API_PROVIDERS.filter((p) => p.kind === 'cloud' && !t.isHiddenProvider(p));
assert.ok(people.length >= 18);
for (const p of people) {
  assert.ok(t.KEY_PAGES[p.id]?.startsWith('https://'), `${p.id} says where to get a key`);
  standIn(p.id, ['maker/some-chat-model'], () => OK);
  assert.deepEqual(await tryKey(), { model: `api:${p.id}/maker/some-chat-model` }, p.id);
  assert.equal(sent.length, 1);
}

// ---------- a wrong key, in the words each provider uses, also when its model list is open to anyone
for (const [id, body, status] of [
  ['gemini', [{ error: { code: 400, message: 'Please pass a valid API key', status: 'INVALID_ARGUMENT' } }], 400],
  ['xai', { code: 'invalid-argument', error: 'Incorrect API key provided. You can obtain an API key from https://console.x.ai.' }, 400],
  ['mistral', { detail: 'Invalid API Key' }, 401],
  ['cerebras', { message: 'Wrong API Key', type: 'invalid_request_error', code: 'wrong_api_key' }, 401],
  ['cline', { error: 'Unauthorized: Please re-authenticate your Cline account.' }, 401],
  ['zai', { error: { code: '401', message: 'token expired or incorrect' } }, 401],
]) {
  standIn(id, [body, status], () => [body, status]);
  assert.match((await tryKey()).error, /didn't accept your API key/, `${id} list`);
  standIn(id, ['some-chat-model'], () => [body, status]);
  assert.match((await tryKey()).error, /didn't accept your API key/, `${id} chat`);
}

// ---------- an account without credit
const poor = { error: { message: 'This request requires more credits, or fewer max_tokens. You requested up to 4000 tokens, but can only afford 533. To increase, visit https://openrouter.ai/settings/credits', code: 402 } };
standIn('openrouter', OR, (b) => (b.model.endsWith(':free') ? OK : [poor, 402]));
assert.deepEqual(await tryKey(), { model: 'api:openrouter/z-ai/glm-5.3:free' });
assert.equal(sent.length, 2, 'straight to a free model');
standIn('openrouter', OR.slice(0, 6), () => [poor, 402]);
assert.match((await tryKey()).error, /^Your OpenRouter account doesn't have enough credit/);
standIn('openai', ['gpt-6.2-sol'], () => [{ error: { message: 'You exceeded your current quota, please check your plan and billing details.', type: 'insufficient_quota', code: 'insufficient_quota' } }, 429]);
assert.match((await tryKey()).error, /^Your OpenAI account doesn't have enough credit/);

// ---------- the best model isn't for this account: the next one; a slow provider doesn't refuse a good key
standIn('gemini', ['models/gemini-helium', 'models/gemini-4-hydrogen'], (b) => (b.model.endsWith('helium') ? [[{ error: { code: 429, message: 'You exceeded your current quota, please check your plan and billing details.', status: 'RESOURCE_EXHAUSTED' } }], 429] : OK));
assert.deepEqual(await tryKey(), { model: 'api:gemini/models/gemini-4-hydrogen' });
standIn('zai', ['glm-5.3'], () => [{ error: { message: 'Bad gateway' } }, 502]);
assert.deepEqual(await tryKey(), { model: 'api:zai/glm-5.3' });

// ---------- OpenAI: only models that chat completions can use, and the limit its newer models take
standIn('openai', ['gpt-6.2-sol', 'gpt-5.5-pro', 'gpt-5-codex', 'gpt-6.2-cyber', 'gpt-live-1.2', 'davinci-002', 'text-embedding-3-large', 'gpt-6-luna', 'chat-latest'], () => OK);
assert.deepEqual((await t.providerModels(provider, settings(), true)).models.map((m) => m.id.slice(11)).sort(), ['chat-latest', 'gpt-6-luna', 'gpt-6.2-sol']);
await tryKey();
assert.equal(sent[0].max_completion_tokens, t.MIN_AFFORDABLE_TOKENS);
assert.equal(sent[0].max_tokens, undefined);

// ---------- while building
const ask = async (id, chat, model = 'some-model', maxOutputTokens = 16000) => {
  standIn(id, [model], chat);
  const s = settings();
  let failure;
  const r = t.streamText({ model: t.chatClient(provider, s).chat(model), prompt: 'x', maxOutputTokens, maxRetries: 0, onError: ({ error }) => (failure = error) });
  let out = '';
  for await (const part of r.textStream) out += part;
  return { out, error: failure && t.describeApiError(failure, provider, s, true) };
};
const afford = (k) => [{ error: { message: `You requested up to 16000 tokens, but can only afford ${k}.`, code: 402 } }, 402];
let r = await ask('openrouter', (b) => (b.max_tokens > 5892 ? afford(5892) : text('done')));
assert.equal(r.out, 'done');
assert.deepEqual(sent.map((b) => b.max_tokens), [16000, 5597]);
r = await ask('openrouter', () => afford(2000));
assert.equal(sent.length, 1, 'too short to be of use');
assert.match(r.error, /doesn't have enough credit/);
r = await ask('groq', () => [{ error: { message: 'Request too large for model `qwen/qwen3.8-27b` on input tokens per minute (ITPM): Limit 8000, Requested 25000', code: 'rate_limit_exceeded' } }, 413]);
assert.match(r.error, /too big for your Groq plan/);
r = await ask('mistral', () => [{ message: 'This model has a maximum context length of 32000 tokens' }, 400]);
assert.match(r.error, /too big for the model/);
r = await ask('openrouter', () => [{ error: { message: 'No endpoints found matching your data policy (Free model publication)', code: 404 } }, 404]);
assert.match(r.error, /privacy settings/);
r = await ask('openrouter', () => ({ pieces: [{ error: { message: 'Insufficient credits', code: 402 } }, '[DONE]'] }));
assert.match(r.error, /doesn't have enough credit/, 'a failure in the middle of an answer');
r = await ask('cline', () => [{ error: { message: 'Provider returned error', metadata: { raw: 'the temperature is not supported' } } }, 400]);
assert.match(r.error, /temperature is not supported/);
for (const e of [r.error]) assert.ok(!e.includes(KEY));

// ---------- changes with a person's own key: small, no tool and no temperature
const files = { 'src/App.jsx': 'import Hero from "./components/Hero";\nexport default () => <Hero />;', 'src/components/Hero.jsx': 'export default () => <h1>Welcome</h1>;', 'src/data/menu.js': 'export const menu = ["Tea"];', 'src/components/Big.jsx': `// ${'x'.repeat(30000)}` };
const own = t.ownKeyLimits('groq');
assert.ok(!t.leanProject({ ...files, 'src/components/Big.jsx': files['src/components/Big.jsx'] + ' welcome' }, 'change the welcome in the hero', [], own).shown.includes('src/components/Big.jsx'), 'small plans get small files');
assert.ok(t.OWN_KEY_EDIT_SYSTEM.includes('<read>') && !t.OWN_KEY_EDIT_SYSTEM.includes('read_file'));
assert.ok(t.LEAN_EDIT_SYSTEM.includes('read_file') && !t.LEAN_EDIT_SYSTEM.includes('<read>'), 'AI STUDIO CORE keeps its own instructions');
const change = async (request, chat) => {
  const project = { ...t.leanProject(files, request, [], own), shown: ['src/App.jsx'] };
  const seen = new Set(project.shown);
  standIn('groq', ['m'], chat);
  const model = t.chatClient(provider, settings()).chat('m');
  let out = '';
  for await (const p of t.leanStream({ model, messages: t.leanMessages(project, { services: '', recent: [], request, notes: '', own }), project, seen, onError: (e) => { throw e; }, own })) out += p;
  return { out, done: await t.finishEdits(out, project, seen, model, request, own) };
};
const edit = '<plan>Coffee.</plan><edit path="src/data/menu.js"><search>"Tea"</search><replace>"Tea", "Coffee"</replace></edit>';
let c = await change('add coffee to the menu', (_, k) => text(k === 1 ? '<read>src/data/menu.js</read>' : edit));
assert.equal(sent.length, 2);
assert.ok(JSON.stringify(sent[1].messages).includes('export const menu'), 'it gets the file it asked for');
assert.ok(sent.every((b) => b.temperature === undefined && b.tools === undefined));
assert.ok(!c.out.includes('<read>'));
assert.match(c.done.text, /"Tea", "Coffee"/);
await assert.rejects(change('x', () => text('<read>src/data/menu.js</read>')), /Nothing was changed/);
c = await change('add coffee', () => text(edit));
assert.match(c.done.text, /"Tea", "Coffee"/, 'an edit that fits is made, also in a file it only knew by name');

// ---------- Anthropic keys
const anth = (statusCode, type, message) => t.describeAnthropicError(new t.APICallError({ message, url: 'x', requestBodyValues: {}, statusCode, responseBody: JSON.stringify({ error: { type, message } }) }), true);
assert.match(anth(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'), /enough credit/);
assert.match(anth(401, 'authentication_error', 'invalid x-api-key'), /didn't accept your API key/);
assert.match(anth(529, 'overloaded_error', 'Overloaded'), /very busy/);
assert.match(t.describeAnthropicError({ type: 'overloaded_error', message: 'Overloaded' }, true), /very busy/);
assert.match(t.describeAnthropicError(new Error('credit balance is too low'), false), /Tell your admin/);

console.log('own-ai: all checks passed');
