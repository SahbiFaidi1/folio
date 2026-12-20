// Security and reliability checks against a real server: what moves out of the shared space stays out,
// who may change a comment, sign-in limits, passwords and sessions, headers. All content is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../server/index.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'folio-sec-'));
const seed = path.join(dir, 'seed'); mkdirSync(path.join(seed, 'data'), {recursive: true});
writeFileSync(path.join(seed, 'data/pages.json'), JSON.stringify([{id: 'seedpage1', title: 'Moved away later', content: 'private plans'}, {id: 'seedpage2', title: 'Stays shared', content: ''}]));
writeFileSync(path.join(seed, 'data/dbs.json'), JSON.stringify([{id: 'seeddb1', title: 'Dates', sources: [{name: 'Main', schema: {Name: {type: 'title'}, When: {type: 'date'}}, views: [], rows: [{id: 'seedrow1', title: 'Moved row', props: {When: {start: '2027-01-05'}}}, {id: 'seedrow2', title: 'Shared row', props: {When: {start: '2027-01-06'}}}]}]}]));
const app = createApp({mode: 'web', dataDir: path.join(dir, 'data'), seedDir: seed, env: {FOLIO_AI: 'off'}});
await new Promise(r => app.server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + app.server.address().port;
test.after(() => {app.server.closeAllConnections(); app.server.close(); rmSync(dir, {recursive: true, force: true})});

function client() {
  let cookie = '';
  const c = async (method, url, body, headers = {}) => {
    const r = await fetch(base + url, {method, redirect: 'manual', headers: {'X-Folio': '1', 'Content-Type': 'application/json', ...(cookie ? {Cookie: cookie} : {}), ...headers}, body: body === undefined ? undefined : JSON.stringify(body)});
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return {status: r.status, json: await r.json().catch(() => null), headers: r.headers};
  };
  c.cookie = () => cookie; return c;
}
const owner = client(), ana = client(), vic = client();
const PW = {owner: 'owner-pass-123456', ana: 'ana-pass-1234567', vic: 'vic-pass-12345678'};

test('setup', async () => {
  assert.equal((await owner('POST', '/api/signup', {email: 'o@example.test', name: 'Olive', password: PW.owner})).status, 200);
  for (const [c, role, email, name, pw] of [[ana, 'member', 'a@example.test', 'Ana', PW.ana], [vic, 'viewer', 'v@example.test', 'Vic', PW.vic]]) {
    const {json} = await owner('POST', '/api/admin/invites', {role});
    assert.equal((await c('POST', '/api/signup', {email, name, password: pw, invite: json.code})).status, 200);
  }
});

test('what someone moved into their private section is not readable through tokens or calendar feeds', async () => {
  const tok = (await owner('POST', '/api/integrations', {kind: 'token', role: 'viewer'})).json.token;
  const feed = (await owner('POST', '/api/integrations', {kind: 'feed', db: 'seeddb1'})).json.path;
  const v1 = url => fetch(base + url, {headers: {Authorization: 'Bearer ' + tok}}).then(r => r.json());
  assert.ok((await v1('/api/v1/pages')).pages.some(p => p.id === 'seedpage1'));
  // Moving an imported item out of the shared space leaves a marker in its place.
  for (const [col, id] of [['pages', 'seedpage1'], ['rows', 'seedrow1']]) assert.equal((await ana('PUT', '/api/docs', {col, id, data: {moved: true, deleted: true, at: Date.now()}})).status, 200);
  const pages = (await v1('/api/v1/pages')).pages.map(p => p.id);
  assert.ok(!pages.includes('seedpage1') && pages.includes('seedpage2'));
  assert.equal((await fetch(base + '/api/v1/pages/seedpage1', {headers: {Authorization: 'Bearer ' + tok}})).status, 404);
  assert.deepEqual((await v1('/api/v1/databases/seeddb1/rows')).rows.map(r => r.title), ['Shared row']);
  const ics = await (await fetch(base + feed)).text();
  assert.match(ics, /Shared row/); assert.doesNotMatch(ics, /Moved row/);
  await ana('PUT', '/api/docs', {col: 'dbs', id: 'seeddb1', data: {moved: true, deleted: true, at: Date.now()}});
  assert.equal((await fetch(base + '/api/v1/databases/seeddb1', {headers: {Authorization: 'Bearer ' + tok}})).status, 404);
  assert.equal((await fetch(base + feed)).status, 404);
});
