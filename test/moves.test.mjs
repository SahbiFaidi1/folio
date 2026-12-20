// Moving imported pages out of the shared space, and saves that would overwrite someone else's newer version.
// Made-up content only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../server/index.js';
import {exportZip} from '../server/exchange.js';
import {readZip} from '../server/zip.js';

process.env.FOLIO_AI = 'off';
const dir = mkdtempSync(path.join(os.tmpdir(), 'folio-moves-'));
const seed = path.join(dir, 'seed'); mkdirSync(path.join(seed, 'data'), {recursive: true});
writeFileSync(path.join(seed, 'data/pages.json'), JSON.stringify([
  {id: 'p-team', title: 'Team handbook', content: 'Shared'}, {id: 'p-salary', title: 'Salary bands', content: 'Secret numbers', parent: 'p-team'}]));
writeFileSync(path.join(seed, 'data/dbs.json'), JSON.stringify([{id: 'd-hires', title: 'Hires', parent: 'p-salary', sources: [{name: 'Main', schema: {Name: {type: 'title'}}, rows: [{id: 'r-1', title: 'Candidate A', props: {}}, {id: 'r-2', title: 'Candidate B', props: {}}]}]}]));
const app = createApp({mode: 'web', dataDir: path.join(dir, 'data'), seedDir: seed});
await new Promise(r => app.server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + app.server.address().port;
test.after(() => {app.server.closeAllConnections(); app.server.close(); rmSync(dir, {recursive: true, force: true})});

function client() {
  let cookie = '';
  return async (method, url, body) => {
    const r = await fetch(base + url, {method, headers: {'Content-Type': 'application/json', 'X-Folio': '1', ...(cookie ? {Cookie: cookie} : {})}, body: body ? JSON.stringify(body) : undefined});
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return {status: r.status, json: await r.json().catch(() => null)};
  };
}
const owner = client(), ana = client(); let ownerId, anaId;
const put = (c, col, id, data, expect) => c('PUT', '/api/docs', {col, id, data, ...(expect != null ? {expect} : {})});

test('two people sign in', async () => {
  ownerId = (await owner('POST', '/api/signup', {email: 'o@example.com', name: 'Owner', password: 'correct horse battery'})).json.user.id;
  const code = (await owner('POST', '/api/admin/invites', {role: 'member'})).json.code;
  anaId = (await ana('POST', '/api/signup', {email: 'a@example.com', name: 'Ana', password: 'correct horse battery', invite: code})).json.user.id;
});

test('a save built on an outdated version is refused and returns the newer one', async () => {
  assert.equal((await put(owner, 'pages', 'p-plan', {title: 'Plan', content: 'v1', updatedAt: 100}, 0)).status, 200);
  assert.equal((await put(ana, 'pages', 'p-plan', {title: 'Plan', content: 'v1 + Ana', updatedAt: 200}, 100)).status, 200);
  const late = await put(owner, 'pages', 'p-plan', {title: 'Plan', content: 'v1 + Owner', updatedAt: 300}, 100);
  assert.equal(late.status, 409); assert.equal(late.json.code, 'conflict'); assert.equal(late.json.doc.content, 'v1 + Ana');
  assert.equal((await put(owner, 'pages', 'p-plan', {title: 'Plan', content: 'v1 + Ana + Owner', updatedAt: 400}, 200)).status, 200);
  assert.equal((await put(owner, 'pages', 'p-new', {title: 'New', content: '', updatedAt: 1}, 0)).status, 200, 'a first save has nothing to clash with');
  assert.equal((await put(owner, 'pages', 'p-plan', {title: 'Plan', content: 'no check', updatedAt: 500})).status, 200, 'saves without a version are not checked');
});

test('imported pages moved out of the shared space are no longer served to anyone else', async () => {
  // The owner makes "Salary bands" private: the app writes private copies and leaves markers in the shared space.
  const mine = `data/users/${ownerId}/lists/`;
  await put(owner, mine + 'pages', 'p-salary', {title: 'Salary bands', content: 'Secret numbers', parent: 'p-team', updatedAt: 1});
  await put(owner, mine + 'dbs', 'd-hires', {title: 'Hires', parent: 'p-salary', sources: '[]', updatedAt: 1});
  for (const r of ['r-1', 'r-2']) await put(owner, mine + 'rows', r, {db: 'd-hires', title: r, props: '{}', updatedAt: 1});
  for (const [col, id] of [['pages', 'p-salary'], ['dbs', 'd-hires'], ['rows', 'r-1'], ['rows', 'r-2']]) await put(owner, col, id, {moved: true, updatedAt: 2});

  const pages = (await ana('GET', '/data/pages.json')).json, dbs = (await ana('GET', '/data/dbs.json')).json;
  assert.deepEqual(pages.map(p => p.id), ['p-team']);
  assert.deepEqual(dbs, []);
  assert.ok(!JSON.stringify(await ana('GET', '/api/docs?col=pages')).includes('Secret'));
  assert.equal((await ana('GET', '/api/docs?col=' + encodeURIComponent(mine + 'pages'))).status, 403);
  // Ana's export leaves them out; the owner's export keeps them, marked private.
  const names = async u => {const {zip} = exportZip({store: app.store, files: app.files, dataDir: path.join(dir, 'data'), seedDir: seed, user: u});
    const f = readZip(zip).find(e => e.name === 'data/pages.json'); return JSON.parse(f.data.toString()).map(p => p.id + (p.private ? '*' : ''))};
  assert.ok(!(await names({id: anaId, role: 'member'})).some(x => x.startsWith('p-salary')));
  assert.ok((await names({id: ownerId, role: 'owner'})).includes('p-salary*'));
  // Moving it back to the shared space replaces the marker, and everyone sees it again.
  await put(owner, 'pages', 'p-salary', {title: 'Salary bands', content: 'Now shared', parent: 'p-team', updatedAt: 3});
  assert.deepEqual((await ana('GET', '/data/pages.json')).json.map(p => p.id), ['p-team', 'p-salary']);
});
