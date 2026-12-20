// Many people editing at once: nobody's work is lost, whatever order the saves arrive in. All content is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../server/index.js';
import {merge} from './cookies.mjs';

const dir = mkdtempSync(path.join(os.tmpdir(), 'folio-collab-'));
const app = createApp({mode: 'web', dataDir: dir, seedDir: path.join(dir, 'none'), env: {FOLIO_AI: 'off'}});
await new Promise(r => app.server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + app.server.address().port;
test.after(() => {app.server.closeAllConnections(); app.server.close(); rmSync(dir, {recursive: true, force: true})});
function client() {
  let cookie = '';
  return async (method, url, body) => {
    const r = await fetch(base + url, {method, headers: {'X-Folio': '1', 'Content-Type': 'application/json', ...(cookie ? {Cookie: cookie} : {})}, body: body === undefined ? undefined : JSON.stringify(body)});
    cookie = merge(cookie, r); return {status: r.status, json: await r.json().catch(() => null)};
  };
}
const people = Array.from({length: 6}, client);
const get = async (col, id) => (await people[0]('GET', '/api/docs?col=' + col)).json.docs.find(d => d.id === id)?.data;
const L = (...x) => x.join('\n');

test('setup: six people in one workspace', async () => {
  await people[0]('POST', '/api/signup', {email: 'p0@example.test', name: 'P0', password: 'collab-pass-0000'});
  for (let i = 1; i < people.length; i++) {
    const {json} = await people[0]('POST', '/api/admin/invites', {role: 'member'});
    assert.equal((await people[i]('POST', '/api/signup', {email: `p${i}@example.test`, name: 'P' + i, password: 'collab-pass-000' + i, invite: json.code})).status, 200);
  }
});

test('six people typing into different paragraphs of one page at the same moment all keep their words', async () => {
  const start = L('# Plan', ...Array.from({length: 6}, (_, i) => `Paragraph ${i} says hello.`));
  await people[0]('PUT', '/api/docs', {col: 'pages', id: 'pg1', data: {title: 'Plan', content: start}});
  // Everyone edits from the same starting text and saves at once.
  const saves = people.map((c, i) => c('PUT', '/api/docs', {col: 'pages', id: 'pg1', base: start, fields: ['content'],
    data: {title: 'Plan', content: start.replace(`Paragraph ${i} says hello.`, `Paragraph ${i} says hello, from person ${i}.`)}}));
  for (const r of await Promise.all(saves)) assert.equal(r.status, 200);
  const now = (await get('pages', 'pg1')).content;
  for (let i = 0; i < 6; i++) assert.ok(now.includes(`from person ${i}.`), `person ${i}'s words are missing:\n${now}`);
  assert.equal((await get('pages', 'pg1'))._rev, 7);
});

test('two people editing different words of the same sentence both keep their edits', async () => {
  const start = 'We meet on Monday in Berlin.';
  await people[0]('PUT', '/api/docs', {col: 'pages', id: 'pg2', data: {title: 'Note', content: start}});
  const [a, b] = await Promise.all([
    people[1]('PUT', '/api/docs', {col: 'pages', id: 'pg2', base: start, fields: ['content'], data: {title: 'Note', content: 'We meet on Friday in Berlin.'}}),
    people[2]('PUT', '/api/docs', {col: 'pages', id: 'pg2', base: start, fields: ['content'], data: {title: 'Note', content: 'We meet on Monday in Hamburg.'}})]);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.equal((await get('pages', 'pg2')).content, 'We meet on Friday in Hamburg.');
});

test('changing the very same words keeps both versions and says so', async () => {
  const start = L('Budget', 'Total: 100');
  await people[0]('PUT', '/api/docs', {col: 'pages', id: 'pg3', data: {title: 'B', content: start}});
  await people[1]('PUT', '/api/docs', {col: 'pages', id: 'pg3', base: start, fields: ['content'], data: {title: 'B', content: L('Budget', 'Total: 120')}});
  const r = await people[2]('PUT', '/api/docs', {col: 'pages', id: 'pg3', base: start, fields: ['content'], data: {title: 'B', content: L('Budget', 'Total: 150')}});
  assert.equal(r.json.merged, true); assert.equal(r.json.clash, true);
  const now = (await get('pages', 'pg3')).content; assert.ok(now.includes('150') && now.includes('120'), now);
});

test('renaming a page while someone edits its text: both stick', async () => {
  await people[0]('PUT', '/api/docs', {col: 'pages', id: 'pg4', data: {title: 'Old name', content: 'Body'}});
  await Promise.all([
    people[1]('PUT', '/api/docs', {col: 'pages', id: 'pg4', fields: ['title'], data: {title: 'New name', content: 'Body'}}),
    people[2]('PUT', '/api/docs', {col: 'pages', id: 'pg4', base: 'Body', fields: ['content'], data: {title: 'Old name', content: 'Body, longer'}})]);
  const d = await get('pages', 'pg4'); assert.equal(d.title, 'New name'); assert.equal(d.content, 'Body, longer');
});

test('people filling in different properties of the same database row all keep their values', async () => {
  await people[0]('PUT', '/api/docs', {col: 'rows', id: 'r1', data: {db: 'd1', title: 'Deal', props: JSON.stringify({Stage: 'Lead'})}});
  await Promise.all([
    people[1]('PUT', '/api/docs', {col: 'rows', id: 'r1', fields: [], props: ['Stage'], data: {db: 'd1', title: 'Deal', props: JSON.stringify({Stage: 'Won'})}}),
    people[2]('PUT', '/api/docs', {col: 'rows', id: 'r1', fields: [], props: ['Owner'], data: {db: 'd1', title: 'Deal', props: JSON.stringify({Stage: 'Lead', Owner: 'Ana'})}}),
    people[3]('PUT', '/api/docs', {col: 'rows', id: 'r1', fields: ['title'], props: [], data: {db: 'd1', title: 'Big deal', props: JSON.stringify({Stage: 'Lead'})}})]);
  const d = await get('rows', 'r1');
  assert.deepEqual(JSON.parse(d.props), {Stage: 'Won', Owner: 'Ana'}); assert.equal(d.title, 'Big deal');
});

test('a save that names no fields still replaces the whole document (older clients keep working)', async () => {
  await people[0]('PUT', '/api/docs', {col: 'pages', id: 'pg5', data: {title: 'A', content: 'x', icon: '⭐'}});
  await people[1]('PUT', '/api/docs', {col: 'pages', id: 'pg5', data: {title: 'B', content: 'y'}});
  const d = await get('pages', 'pg5'); assert.equal(d.title, 'B'); assert.equal(d.icon, undefined);
});

test('field names that could reach object internals are ignored', async () => {
  await people[0]('PUT', '/api/docs', {col: 'rows', id: 'r2', data: {db: 'd1', title: 'R', props: '{}'}});
  const r = await people[1]('PUT', '/api/docs', {col: 'rows', id: 'r2', fields: ['__proto__', 'constructor'], props: ['__proto__'], data: {db: 'd1', title: 'R', props: '{"__proto__":{"x":1}}'}});
  assert.equal(r.status, 200); assert.equal(({}).x, undefined);
});
