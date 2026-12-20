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
const app = createApp({mode: 'web', dataDir: path.join(dir, 'data'), seedDir: seed, env: {FOLIO_AI: 'off', FOLIO_TRUST_PROXY: '1'}});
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

test('a comment carries its real author, and only the author or the owner may change or delete it', async () => {
  const c = {page: 'seedpage2', root: null, quote: '', text: 'Ship it', by: 'someone-else', name: 'The Owner', at: 1, resolved: false, deleted: false};
  assert.equal((await vic('PUT', '/api/docs', {col: 'comments', id: 'cm1', data: c})).status, 200);
  const saved = (await ana('GET', '/api/docs?col=comments')).json.docs.find(d => d.id === 'cm1').data;
  const vicId = (await vic('GET', '/api/me')).json.user.id;
  assert.equal(saved.by, vicId); assert.equal(saved.name, 'Vic', 'the name comes from the account, not the browser');
  // Others may resolve it, nothing else.
  assert.equal((await ana('PUT', '/api/docs', {col: 'comments', id: 'cm1', data: {...saved, resolved: true}})).status, 200);
  assert.equal((await ana('PUT', '/api/docs', {col: 'comments', id: 'cm1', data: {...saved, resolved: true, text: 'Do not ship'}})).status, 403);
  assert.equal((await ana('PUT', '/api/docs', {col: 'comments', id: 'cm1', data: {...saved, deleted: true}})).status, 403);
  assert.equal((await ana('DELETE', '/api/docs?col=comments&id=cm1')).status, 403);
  // The author can edit, but not hand the comment to someone else.
  assert.equal((await vic('PUT', '/api/docs', {col: 'comments', id: 'cm1', data: {...saved, resolved: true, text: 'Ship it today', by: 'x', name: 'X'}})).status, 200);
  const now = (await ana('GET', '/api/docs?col=comments')).json.docs.find(d => d.id === 'cm1').data;
  assert.deepEqual([now.text, now.by, now.name, now.resolved], ['Ship it today', vicId, 'Vic', true]);
  // An editor moving the page to their private section leaves only a marker; a viewer cannot.
  assert.equal((await vic('PUT', '/api/docs', {col: 'comments', id: 'cm2', data: {...c, text: 'Second'}})).status, 200);
  assert.equal((await ana('PUT', '/api/docs', {col: 'comments', id: 'cm2', data: {moved: true, deleted: true, at: 2}})).status, 200);
  assert.equal((await ana('GET', '/api/docs?col=comments')).json.docs.find(d => d.id === 'cm2').data.text, undefined);
  assert.equal((await owner('DELETE', '/api/docs?col=comments&id=cm1')).status, 200);
});

test('wrong passwords lock the account for a while, even when they come from many addresses', async () => {
  const from = i => ({'X-Forwarded-For': `203.0.113.${i}`});
  const login = (password, i) => fetch(base + '/api/login', {method: 'POST', headers: {'X-Folio': '1', 'Content-Type': 'application/json', ...from(i)}, body: JSON.stringify({email: 'V@example.test ', password})});
  for (let i = 0; i < 10; i++) assert.equal((await login('wrong-' + i, i)).status, 401);
  const r = await login(PW.vic, 50); assert.equal(r.status, 429, 'locked, even with the right password');
  assert.match((await r.json()).error, /15 minutes/);
  assert.equal((await fetch(base + '/api/login', {method: 'POST', headers: {'X-Folio': '1', 'Content-Type': 'application/json', ...from(60)}, body: JSON.stringify({email: 'a@example.test', password: PW.ana})})).status, 200, 'other accounts are not affected');
});

test('the address used for limits is the one our HTTPS front saw, not one the caller made up', async () => {
  // A caller can put anything first in X-Forwarded-For; the proxy adds the real address last.
  const tries = [];
  for (let i = 0; i < 11; i++) tries.push((await fetch(base + '/api/login', {method: 'POST', headers: {'X-Folio': '1', 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.0.${i}, 198.51.100.7`}, body: JSON.stringify({email: `nobody${i}@example.test`, password: 'x'})})).status);
  assert.equal(tries.at(-1), 429);
});

test('passwords have a sensible length, and very long ones do not slow the server down', async () => {
  const {json} = await owner('POST', '/api/admin/invites', {role: 'member'});
  const r = await fetch(base + '/api/signup', {method: 'POST', headers: {'X-Folio': '1', 'Content-Type': 'application/json', 'X-Forwarded-For': '192.0.2.200'}, body: JSON.stringify({email: 'long@example.test', name: 'Long', password: 'x'.repeat(5000), invite: json.code})});
  assert.equal(r.status, 400); assert.match((await r.json()).error, /at most 200/);
});

test('rate-limit counts are swept away once their window has passed', async () => {
  const {makeLimits} = await import('../server/limits.js');
  const l = makeLimits({sweepMs: 20});
  for (let i = 0; i < 500; i++) l.hit('k' + i, 5, 10);
  assert.equal(l.size(), 500); assert.equal(l.hit('a', 1, 1000), false); assert.equal(l.hit('a', 1, 1000), true); assert.ok(l.full('a', 1));
  await new Promise(r => setTimeout(r, 80)); assert.equal(l.size(), 1); l.close();
});

test('changing your password signs you out everywhere else; you can also sign out everywhere', async () => {
  const other = client();
  assert.equal((await other('POST', '/api/login', {email: 'a@example.test', password: PW.ana}, {'X-Forwarded-For': '192.0.2.10'})).status, 200);
  assert.equal((await ana('POST', '/api/password', {current: 'not it', next: 'new-ana-pass-123'})).status, 403);
  assert.equal((await ana('POST', '/api/password', {current: PW.ana, next: 'short'})).status, 400);
  assert.equal((await ana('POST', '/api/password', {current: PW.ana, next: 'new-ana-pass-123'})).status, 200);
  assert.equal((await ana('GET', '/api/me')).json.user.name, 'Ana', 'this device stays signed in');
  assert.equal((await other('GET', '/api/me')).json.user, null, 'the other device is signed out');
  assert.equal((await other('POST', '/api/login', {email: 'a@example.test', password: PW.ana}, {'X-Forwarded-For': '192.0.2.11'})).status, 401);
  PW.ana = 'new-ana-pass-123';
  assert.equal((await other('POST', '/api/login', {email: 'a@example.test', password: PW.ana}, {'X-Forwarded-For': '192.0.2.12'})).status, 200);
  assert.equal((await ana('POST', '/api/logout', {everywhere: true})).status, 200);
  assert.equal((await other('GET', '/api/me')).json.user, null);
  assert.equal((await ana('POST', '/api/login', {email: 'a@example.test', password: PW.ana}, {'X-Forwarded-For': '192.0.2.13'})).status, 200);
});

test('expired sessions and invite codes nobody used in time are removed and refused', async () => {
  const {json} = await owner('POST', '/api/admin/invites', {role: 'member'});
  app.store.db.prepare('UPDATE invites SET created = ? WHERE code = ?').run(Date.now() - 15 * 864e5, json.code);
  assert.ok(!(await owner('GET', '/api/admin/invites')).json.invites.some(i => i.code === json.code));
  const r = await fetch(base + '/api/signup', {method: 'POST', headers: {'X-Folio': '1', 'Content-Type': 'application/json', 'X-Forwarded-For': '192.0.2.30'}, body: JSON.stringify({email: 'late@example.test', name: 'Late', password: 'late-pass-12345', invite: json.code})});
  assert.equal(r.status, 400);
  app.store.db.prepare("INSERT INTO sessions (token, user, expires) VALUES ('old', 'u_x', 1)").run();
  assert.ok(app.auth.sweep() >= 2);
  assert.equal(app.store.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE token = 'old'").get().n, 0);
  assert.ok((await owner('GET', '/api/admin/invites')).json.invites.every(i => i.expires > Date.now()));
});

test('protective headers, private data folder, malformed addresses, and a cap on open live connections', async () => {
  const r = await fetch(base + '/login.html');
  for (const h of ['content-security-policy', 'x-content-type-options', 'cross-origin-opener-policy', 'permissions-policy', 'referrer-policy']) assert.ok(r.headers.get(h), h);
  assert.equal(r.headers.get('strict-transport-security'), null, 'no HSTS over plain http');
  const viaProxy = await fetch(base + '/login.html', {headers: {'X-Forwarded-Proto': 'https'}});
  assert.match(viaProxy.headers.get('strict-transport-security') || '', /max-age=/);
  assert.equal((await fetch(base + '/%E0%A4%A')).status, 400);
  if (process.platform !== 'win32') {
    const {statSync} = await import('node:fs');
    assert.equal(statSync(path.join(dir, 'data')).mode & 0o077, 0, 'data folder is private to its owner');
    assert.equal(statSync(path.join(dir, 'data/folio.db')).mode & 0o077, 0, 'database file is private to its owner');
  }
  const acs = [], codes = [];
  for (let i = 0; i < 13; i++) {const ac = new AbortController(); acs.push(ac); const res = await fetch(base + '/api/events', {headers: {Cookie: vic.cookie()}, signal: ac.signal}); codes.push(res.status); if (res.status !== 200) await res.body?.cancel()}
  assert.deepEqual([codes.slice(0, 12).every(c => c === 200), codes[12]], [true, 429]);
  for (const ac of acs) ac.abort();
});
