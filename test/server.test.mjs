// End-to-end checks against a real server on a temporary database.
// The privacy rules are the point: nobody may read another person's private pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../server/index.js';
import {access} from '../server/store.js';

process.env.FOLIO_AI = 'off';
const dir = mkdtempSync(path.join(os.tmpdir(), 'folio-test-'));
const app = createApp({mode: 'web', dataDir: dir});
await new Promise(r => app.server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + app.server.address().port;
test.after(() => {app.server.closeAllConnections(); app.server.close(); rmSync(dir, {recursive: true, force: true})});

function client() {
  let cookie = '';
  return async (method, url, body, headers = {'X-Folio': '1'}) => {
    const r = await fetch(base + url, {method, redirect: 'manual', headers: {'Content-Type': 'application/json', ...(cookie ? {Cookie: cookie} : {}), ...headers}, body: body ? JSON.stringify(body) : undefined});
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return {status: r.status, json: await r.json().catch(() => null), headers: r.headers};
  };
}
const owner = client(), ana = client(), vic = client(), anon = client();
let ownerId, anaId;

test('access rules', () => {
  const o = {id: 'o', role: 'owner'}, m = {id: 'm', role: 'member'}, v = {id: 'v', role: 'viewer'};
  assert.deepEqual(access(m, 'pages'), {read: true, write: true});
  assert.deepEqual(access(v, 'pages'), {read: true, write: false});
  assert.deepEqual(access(v, 'comments'), {read: true, write: true});
  assert.deepEqual(access(m, 'data/users/m/lists/pages'), {read: true, write: true});
  assert.deepEqual(access(m, 'data/users/o/lists/pages'), {read: false, write: false});
  assert.deepEqual(access(o, 'data/users/m/lists/pages'), {read: false, write: false}, 'even the owner cannot read a member\'s private pages');
  assert.deepEqual(access(m, 'ownerpages'), {read: false, write: false});
  assert.deepEqual(access(o, 'ownerpages'), {read: true, write: true});
  for (const bad of ['users', 'sessions', 'data/users/m/lists/secrets', '../pages', '', null, 'pages/x']) assert.deepEqual(access(m, bad), {read: false, write: false});
  assert.deepEqual(access(null, 'pages'), {read: false, write: false});
});

test('nothing is served without signing in', async () => {
  assert.equal((await anon('GET', '/')).status, 302);
  for (const u of ['/data/pages.json', '/img/pk/index.json', '/app.js', '/api/docs?col=pages', '/api/users', '/api/events']) assert.equal((await anon('GET', u)).status, 401, u);
  assert.equal((await anon('GET', '/login.html')).status, 200);
});

test('first account owns the workspace; others need an invite', async () => {
  assert.equal((await anon('GET', '/api/me')).json.setup, true);
  assert.equal((await owner('POST', '/api/signup', {email: 'owner@example.com', name: 'Owner', password: 'short'})).status, 400);
  const r = await owner('POST', '/api/signup', {email: 'owner@example.com', name: 'Owner', password: 'correct horse battery'});
  assert.equal(r.status, 200); assert.equal(r.json.user.role, 'owner'); ownerId = r.json.user.id;
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
  assert.equal((await ana('POST', '/api/signup', {email: 'ana@example.com', name: 'Ana', password: 'correct horse battery'})).status, 400);
  const code = (await owner('POST', '/api/admin/invites', {role: 'member'})).json.code;
  const a = await ana('POST', '/api/signup', {email: 'ana@example.com', name: 'Ana', password: 'correct horse battery', invite: code});
  assert.equal(a.json.user.role, 'member'); anaId = a.json.user.id;
  assert.equal((await vic('POST', '/api/signup', {email: 'vic@example.com', name: 'Vic', password: 'correct horse battery', invite: code})).status, 400, 'an invite works once');
  const vcode = (await owner('POST', '/api/admin/invites', {role: 'viewer'})).json.code;
  assert.equal((await vic('POST', '/api/signup', {email: 'vic@example.com', name: 'Vic', password: 'correct horse battery', invite: vcode})).json.user.role, 'viewer');
});

test('sign in and out', async () => {
  const c = client();
  assert.equal((await c('POST', '/api/login', {email: 'ana@example.com', password: 'wrong password!'})).status, 401);
  assert.equal((await c('POST', '/api/login', {email: 'nobody@example.com', password: 'wrong password!'})).status, 401);
  assert.equal((await c('POST', '/api/login', {email: 'ANA@example.com', password: 'correct horse battery'})).status, 200);
  assert.equal((await c('GET', '/api/me')).json.user.name, 'Ana');
  await c('POST', '/api/logout', {});
  assert.equal((await c('GET', '/api/docs?col=pages')).status, 401);
});

test('writes need our own header and origin', async () => {
  assert.equal((await ana('PUT', '/api/docs', {col: 'pages', id: 'x1', data: {title: 'x'}}, {})).status, 403);
  assert.equal((await ana('PUT', '/api/docs', {col: 'pages', id: 'x1', data: {title: 'x'}}, {'X-Folio': '1', Origin: 'https://evil.example'})).status, 403);
});

test('shared pages are visible to everyone; private pages only to their author', async () => {
  const mine = `data/users/${anaId}/lists/pages`;
  assert.equal((await ana('PUT', '/api/docs', {col: 'pages', id: 'team1', data: {title: 'Team page'}})).status, 200);
  assert.equal((await ana('PUT', '/api/docs', {col: mine, id: 'priv1', data: {title: 'Ana private'}})).status, 200);
  assert.equal((await ana('PUT', '/api/docs', {col: `data/users/${anaId}/lists/comments`, id: 'c1', data: {text: 'private note'}})).status, 200);
  assert.deepEqual((await owner('GET', '/api/docs?col=pages')).json.docs.map(d => d.id), ['team1']);
  assert.deepEqual((await vic('GET', '/api/docs?col=pages')).json.docs.map(d => d.id), ['team1']);
  assert.deepEqual((await ana('GET', '/api/docs?col=' + encodeURIComponent(mine))).json.docs.map(d => d.id), ['priv1']);
  for (const other of [owner, vic]) {
    assert.equal((await other('GET', '/api/docs?col=' + encodeURIComponent(mine))).status, 403);
    assert.equal((await other('PUT', '/api/docs', {col: mine, id: 'priv1', data: {title: 'hijack'}})).status, 403);
    assert.equal((await other('DELETE', `/api/docs?col=${encodeURIComponent(mine)}&id=priv1`)).status, 403);
  }
  assert.equal((await owner('PUT', '/api/docs', {col: 'ownerpages', id: 'o1', data: {title: 'Owner only'}})).status, 200);
  assert.equal((await ana('GET', '/api/docs?col=ownerpages')).status, 403);
  assert.equal((await ana('GET', '/api/docs?col=sessions')).status, 403);
});

test('viewers can comment but not edit', async () => {
  assert.equal((await vic('PUT', '/api/docs', {col: 'pages', id: 'team1', data: {title: 'defaced'}})).status, 403);
  assert.equal((await vic('PUT', '/api/docs', {col: 'rows', id: 'r1', data: {title: 'r'}})).status, 403);
  assert.equal((await vic('PUT', '/api/docs', {col: 'comments', id: 'vc1', data: {text: 'hello'}})).status, 200);
});

test('live updates never carry another person\'s private pages', async () => {
  const login = await fetch(base + '/api/login', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Folio': '1'}, body: JSON.stringify({email: 'owner@example.com', password: 'correct horse battery'})});
  const ac = new AbortController();
  const es = await fetch(base + '/api/events', {headers: {Cookie: login.headers.get('set-cookie').split(';')[0]}, signal: ac.signal});
  const rd = es.body.getReader(); let seen = '';
  const pump = (async () => {try {for (;;) {const {done, value} = await rd.read(); if (done) break; seen += new TextDecoder().decode(value)}} catch {}})();
  await ana('PUT', '/api/docs', {col: `data/users/${anaId}/lists/pages`, id: 'priv2', data: {title: 'SECRET-ANA'}});
  await ana('PUT', '/api/docs', {col: 'pages', id: 'team2', data: {title: 'PUBLIC-ANA'}});
  await new Promise(r => setTimeout(r, 150)); ac.abort(); await pump;
  assert.match(seen, /PUBLIC-ANA/); assert.doesNotMatch(seen, /SECRET-ANA/);
});

test('only the owner manages people; removing someone ends their access', async () => {
  assert.equal((await ana('POST', '/api/admin/invites', {role: 'member'})).status, 403);
  assert.equal((await ana('POST', '/api/admin/role', {id: ownerId, role: 'viewer'})).status, 403);
  assert.ok(!(await ana('GET', '/api/users')).json.users.some(u => u.email), 'members do not see email addresses');
  const vicId = (await vic('GET', '/api/me')).json.user.id;
  assert.equal((await owner('POST', '/api/admin/remove', {id: vicId})).status, 200);
  assert.equal((await vic('GET', '/api/docs?col=pages')).status, 401);
  assert.equal((await owner('POST', '/api/admin/remove', {id: ownerId})).status, 400);
  assert.equal((await owner('GET', '/api/me')).json.user.role, 'owner', 'the owner cannot be removed');
});

test('files outside the web folder are never served', async () => {
  for (const u of ['/..%2fpackage.json', '/%2e%2e/server/index.js', '/data/..%2f..%2fpackage.json', '/img/%2e%2e/%2e%2e/.env.example']) assert.notEqual((await ana('GET', u)).status, 200, u);
  assert.equal((await ana('GET', '/api/ai')).status, 404);
});

test('AI is off without a key and says so', async () => {
  assert.equal((await ana('GET', '/api/me')).json.ai.provider, null);
  const r = await fetch(base + '/api/ai', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Folio': '1'}, body: '{}'});
  assert.equal(r.status, 401);
});
