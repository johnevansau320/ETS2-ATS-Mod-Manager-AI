'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Anthropic = require('@anthropic-ai/sdk').default;
const { parseLog } = require('../lib/gamelog');
const { buildReport } = require('../lib/logreport');
const { makeScrubber } = require('../lib/scrub');
const { SYSTEM_PROMPT, buildMessage, askAdvisor, validateAdvice, MODEL } = require('../lib/advisor');
const { FIX, MODS, IDS } = require('./helpers/logfix');

const scrub = makeScrubber({ profileName: 'Demo-Driver_77', docsDir: 'D:\\Game Docs', steamDirs: ['D:\\SteamLibrary'], userName: 'User' });
const active = IDS.map((id) => ({ id, name: MODS.find((m) => m.id === id).name, version: '1', findings: [] }));
const input = (over = {}) => ({
  game: 'ats', version: '1.62.1', active, rules: [[IDS[0], IDS[1]]],
  report: buildReport(parseLog(FIX), MODS, IDS), comparison: null, descriptions: { [IDS[1]]: 'Place above the base map.' },
  profileName: 'Demo-Driver_77', ...over,
});

test('message lists every active mod in order and no personal details', () => {
  const { text, estTokens, sent } = buildMessage(input(), scrub);
  let at = -1;
  for (const id of IDS) { const i = text.indexOf(id); assert.ok(i > at, id); at = i; }
  assert.ok(!text.includes('Demo-Driver'));
  assert.ok(!text.includes('Game Docs'));
  assert.match(text, /Place above the base map/);
  assert.equal(estTokens, Math.ceil(text.length / 4));
  assert.equal(sent.mods, 4); assert.equal(sent.descriptions, 1);
});

test('trims to budget and keeps the full load order', () => {
  const big = input();
  big.report.other = Array.from({ length: 500 }, (_, i) => ({ kind: `<ERROR> kind ${i} '…'`, count: 500 - i, examples: [`<ERROR> example ${i} `.repeat(20), 'b'.repeat(200), 'c'.repeat(200)], items: ['a.b'] }));
  big.descriptions = Object.fromEntries(IDS.map((id) => [id, 'd'.repeat(5000)]));
  const { text } = buildMessage(big, scrub, 20000);
  assert.ok(text.length <= 20000, String(text.length));
  for (const id of IDS) assert.ok(text.includes(id), id);
});

test('descriptions are cut to 1,500 characters', () => {
  const { text } = buildMessage(input({ descriptions: { [IDS[0]]: 'x'.repeat(4000) } }), scrub);
  assert.ok(!text.includes('x'.repeat(1501)));
  assert.ok(text.includes('x'.repeat(1500)));
});

const okAdvice = { summary: 'fine', suggestions: [], notes: [] };
const fake = (fn) => { const calls = []; return { calls, client: { beta: { messages: { parse: async (req) => { calls.push(req); return fn(req); } } } } }; };

test('askAdvisor sends the agreed request', async () => {
  const f = fake(() => ({ stop_reason: 'end_turn', parsed_output: okAdvice, usage: { input_tokens: 10000, output_tokens: 1000 } }));
  const r = await askAdvisor(f.client, 'hello');
  assert.equal(r.ok, true);
  const req = f.calls[0];
  assert.equal(req.model, 'claude-opus-5-5'); assert.equal(MODEL, 'claude-opus-5-5');
  assert.equal(req.output_config.effort, 'high');
  assert.ok(req.output_config.format);
  assert.equal(req.max_tokens, 16000);
  assert.equal(req.system, SYSTEM_PROMPT);
  assert.equal(req.fallbacks, 'default');
  assert.deepEqual(req.betas, ['server-side-fallback-2026-07-01']);
  assert.deepEqual(req.messages, [{ role: 'user', content: 'hello' }]);
  assert.equal(r.costUsd, 0.06);
  assert.deepEqual(r.usage, { input: 10000, output: 1000 });
});

test('refusal', async () => {
  const r = await askAdvisor(fake(() => ({ stop_reason: 'refusal', parsed_output: null, usage: {} })).client, 'x');
  assert.deepEqual(r, { ok: false, message: 'Claude declined to answer this one.' });
});
test('unreadable answer', async () => {
  const r = await askAdvisor(fake(() => ({ stop_reason: 'end_turn', parsed_output: null, usage: {} })).client, 'x');
  assert.deepEqual(r, { ok: false, message: 'The answer could not be read. Try again.' });
});
test('bad key', async () => {
  const r = await askAdvisor(fake(() => { throw new Anthropic.AuthenticationError(401, undefined, 'bad', new Headers()); }).client, 'x');
  assert.deepEqual(r, { ok: false, message: 'The API key was not accepted.' });
});
test('offline', async () => {
  const r = await askAdvisor(fake(() => { throw new Anthropic.APIConnectionError({ message: 'x' }); }).client, 'x');
  assert.deepEqual(r, { ok: false, message: 'Could not reach the Claude API. Check the internet connection.' });
});
test('other API error', async () => {
  const r = await askAdvisor(fake(() => { throw new Anthropic.APIError(400, undefined, 'credit balance is too low', new Headers()); }).client, 'x');
  assert.equal(r.ok, false); assert.match(r.message, /^Claude API error 400: .*credit balance is too low/);
});
test('unexpected error', async () => {
  const r = await askAdvisor(fake(() => { throw new Error('boom'); }).client, 'x');
  assert.deepEqual(r, { ok: false, message: 'Something went wrong asking Claude: boom' });
});

test('validateAdvice hides unknown and self-targeted suggestions', () => {
  const s = (action, mod, target) => ({ action, mod, target, reason: 'r', evidence: [] });
  const { advice, hidden } = validateAdvice({ summary: 's', notes: [], suggestions: [
    s('move_above', IDS[2], IDS[0]), s('move_above', 'Nope', IDS[0]), s('move_below', IDS[1], 'Nope'),
    s('move_above', IDS[1], IDS[1]), s('deactivate', IDS[3], null), s('check', IDS[0], null),
  ] }, IDS);
  assert.equal(hidden, 3);
  assert.deepEqual(advice.suggestions.map((x) => x.action), ['move_above', 'deactivate', 'check']);
});

test('API errors show the API message, not raw JSON', async () => {
  const body = { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } };
  const r = await askAdvisor(fake(() => { throw Anthropic.APIError.generate(400, body, undefined, new Headers()); }).client, 'x');
  assert.equal(r.message, 'Claude API error 400: Your credit balance is too low to access the Anthropic API.');
});

test('estimateCost is calibrated to the real 1.3.1 call: 77k chars of message cost about $0.29', () => {
  const { estimateCost } = require('../lib/advisor');
  // Real run 2026-12-18: estTokens(chars/4) 19,307 -> actual 37,903 input + 6,885 output = $0.29.
  const e = estimateCost('x'.repeat(19307 * 4));
  assert.ok(e.inputTokens >= 37903 && e.inputTokens <= 42000, `input ${e.inputTokens}`);
  assert.ok(e.usd >= 0.29 && e.usd <= 0.33, `usd ${e.usd}`);
  assert.equal(e.usd, Math.round(e.usd * 100) / 100);
});

test('estimateCost never undercounts a small message below the fixed instructions and answer', () => {
  const { estimateCost } = require('../lib/advisor');
  const e = estimateCost('');
  assert.ok(e.inputTokens >= 1500);
  assert.ok(e.usd >= 0.14);
});
