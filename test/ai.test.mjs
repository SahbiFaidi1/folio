// The AI engine is provider-neutral. These tests run it against a stand-in OpenAI-compatible server
// and against a custom provider, so no real key or network is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {makeAI} from '../server/ai/index.js';

const run = async (ai, body) => {const ev = []; await ai.run(body, (e, d) => ev.push([e, d])); return ev};
const ask = {messages: [{role: 'user', content: 'hi'}]};
const tool = {name: 'search_workspace', description: 'Search', input_schema: {type: 'object', properties: {q: {type: 'string'}}}};

// A tiny chat-completions server: streams text, or a tool call when tools are offered, and records what it was sent.
const seen = [];
const fake = http.createServer((req, res) => {
  let b = ''; req.on('data', d => b += d); req.on('end', () => {
    const body = JSON.parse(b); seen.push({url: req.url, auth: req.headers.authorization, body});
    if (body.model === 'missing') {res.writeHead(404); return res.end('{"error":{"message":"no such model sk-secret"}}')}
    if (req.headers.authorization !== 'Bearer test-key') {res.writeHead(401); return res.end('{}')}
    res.writeHead(200, {'Content-Type': 'text/event-stream'});
    const send = d => res.write('data: ' + JSON.stringify({choices: [d]}) + '\n\n');
    const last = body.messages.at(-1);
    if (body.tools && last.role !== 'tool') {
      send({delta: {tool_calls: [{index: 0, id: 'call_1', function: {name: 'search_workspace', arguments: '{"q":'}}]}});
      send({delta: {tool_calls: [{index: 0, function: {arguments: '"plans"}'}}]}});
      send({delta: {}, finish_reason: 'tool_calls'});
    } else {send({delta: {content: 'Hel'}}); send({delta: {content: 'lo'}}); send({delta: {}, finish_reason: 'stop'})}
    res.end('data: [DONE]\n\n');
  });
});
await new Promise(r => fake.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${fake.address().port}/v1`;
const tmp = mkdtempSync(path.join(os.tmpdir(), 'folio-ai-test-'));
test.after(() => {fake.close(); rmSync(tmp, {recursive: true, force: true})});
const env = (extra = {}) => ({FOLIO_AI_BASE_URL: url, FOLIO_AI_KEY: 'test-key', FOLIO_MODEL: 'any-model', ...extra});

test('nothing configured: off, with a clear error', async () => {
  const ai = makeAI({env: {}});
  assert.equal(ai.status().provider, null);
  assert.equal((await run(ai, ask))[0][1].code, 'not_configured');
});

test('OpenAI-compatible service: streams text', async () => {
  const ai = makeAI({env: env()});
  assert.deepEqual([ai.status().provider, ai.status().tools], ['openai', true]);
  const ev = await run(ai, ask);
  assert.deepEqual(ev.filter(e => e[0] === 'text').map(e => e[1].text), ['Hel', 'lo']);
  assert.deepEqual(ev.at(-1), ['done', {content: [{type: 'text', text: 'Hello'}], stop_reason: 'end_turn'}]);
  const sent = seen.at(-1);
  assert.equal(sent.url, '/v1/chat/completions');
  assert.equal(sent.body.messages[0].role, 'system');
});

test('OpenAI-compatible service: tool call out, tool result back', async () => {
  const ai = makeAI({env: env()});
  const first = (await run(ai, {...ask, tools: [tool]})).at(-1)[1];
  assert.equal(first.stop_reason, 'tool_use');
  assert.deepEqual(first.content, [{type: 'tool_use', id: 'call_1', name: 'search_workspace', input: {q: 'plans'}}]);
  assert.equal(seen.at(-1).body.tools[0].function.parameters.type, 'object');
  const second = await run(ai, {tools: [tool], messages: [...ask.messages, {role: 'assistant', content: first.content}, {role: 'user', content: [{type: 'tool_result', tool_use_id: 'call_1', content: '["Plan A"]'}]}]});
  assert.equal(second.at(-1)[1].content[0].text, 'Hello');
  const m = seen.at(-1).body.messages;
  assert.equal(m.at(-2).tool_calls[0].function.arguments, '{"q":"plans"}');
  assert.deepEqual(m.at(-1), {role: 'tool', tool_call_id: 'call_1', content: '["Plan A"]'});
});

test('provider errors are translated and never echoed', async () => {
  const denied = (await run(makeAI({env: env({FOLIO_AI_KEY: 'wrong'})}), ask)).at(-1);
  assert.equal(denied[1].code, 'not_granted');
  const missing = (await run(makeAI({env: env({FOLIO_MODEL: 'missing'})}), ask)).at(-1);
  assert.equal(missing[1].code, 'bad_request');
  assert.ok(!JSON.stringify(missing).includes('sk-secret'));
  const down = (await run(makeAI({env: env({FOLIO_AI_BASE_URL: 'http://127.0.0.1:1/v1'})}), ask)).at(-1);
  assert.equal(down[1].code, 'offline');
});

test('a Claude key takes priority in auto mode; FOLIO_AI picks by name; off wins', () => {
  assert.equal(makeAI({env: env({ANTHROPIC_API_KEY: 'k'})}).status().provider, 'anthropic');
  assert.equal(makeAI({env: env({ANTHROPIC_API_KEY: 'k', FOLIO_AI: 'openai'})}).status().provider, 'openai');
  assert.equal(makeAI({env: env({FOLIO_AI: 'off'})}).status().provider, null);
  assert.equal(makeAI({env: {OPENAI_API_KEY: 'k'}}).status().provider, null, 'a model must be named');
  assert.equal(makeAI({env: {OPENAI_API_KEY: 'k', FOLIO_MODEL: 'm'}}).status().provider, 'openai');
});

test('your own engine: one file, loaded from FOLIO_AI_PROVIDER', async () => {
  const file = path.join(tmp, 'echo.mjs');
  writeFileSync(file, `export default {id: 'echo', label: 'Echo', tools: false, available: () => true, model: () => 'echo-1',
    async run({messages}, onText) {const t = 'You said: ' + messages.at(-1).content; onText(t); return {text: t}}};`);
  const ai = makeAI({env: {FOLIO_AI_PROVIDER: file}}); await ai.ready;
  assert.deepEqual([ai.status().provider, ai.status().model], ['echo', 'echo-1']);
  const ev = await run(ai, ask);
  assert.deepEqual(ev.at(-1), ['done', {content: [{type: 'text', text: 'You said: hi'}], stop_reason: 'end_turn'}]);
});

test('a provider passed in code works too, and a broken one is rejected', async () => {
  const ai = makeAI({env: {}, providers: [{id: 'mine', available: () => true, run: async () => ({text: 'ok'})}]});
  assert.equal((await run(ai, ask)).at(-1)[1].content[0].text, 'ok');
  assert.throws(() => makeAI({env: {}, providers: [{id: 'bad'}]}), /not an AI provider/);
});
