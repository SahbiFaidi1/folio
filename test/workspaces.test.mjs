// Several workspaces on one server: each has its own content, people and roles; sharing is by invite link;
// nobody reaches a workspace they are not in. All content is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, existsSync, readdirSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../server/index.js';
import {backup} from '../scripts/backup.mjs';
import {merge} from './cookies.mjs';

const dir = mkdtempSync(path.join(os.tmpdir(), 'folio-ws-'));
const data = path.join(dir, 'data');
const app = createApp({mode: 'web', dataDir: data, seedDir: path.join(dir, 'none'), env: {FOLIO_AI: 'off'}});
await new Promise(r => app.server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + app.server.address().port;
test.after(() => {app.server.closeAllConnections(); app.server.close(); rmSync(dir, {recursive: true, force: true})});
function client() {
  let cookie = '';
  const c = async (method, url, body, headers = {}) => {
    const r = await fetch(base + url, {method, headers: {'X-Folio': '1', 'Content-Type': 'application/json', ...(cookie ? {Cookie: cookie} : {}), ...headers}, body: body === undefined ? undefined : JSON.stringify(body)});
    cookie = merge(cookie, r); return {status: r.status, json: await r.json().catch(() => null)};
  };
  c.in = ws => (m, u, b) => c(m, u, b, {'X-Folio-Workspace': ws}); return c;
}
const olive = client(), ana = client(), ben = client(), cara = client();
let side, sideB;

test('setup: Olive owns the first workspace; Ana is a member of it', async () => {
  await olive('POST', '/api/signup', {email: 'o@example.test', name: 'Olive', password: 'olive-pass-12345'});
  const {json} = await olive('POST', '/api/admin/invites', {role: 'member'});
  await ana('POST', '/api/signup', {email: 'a@example.test', name: 'Ana', password: 'ana-pass-1234567', invite: json.code});
  await olive('PUT', '/api/docs', {col: 'pages', id: 'mainpage', data: {title: 'First workspace page', content: 'main'}});
  const me = (await ana('GET', '/api/me')).json; assert.equal(me.ws.id, 'main'); assert.equal(me.user.role, 'member');
});

test('anyone can start a new workspace; they own it and it starts empty', async () => {
  const r = await ana('POST', '/api/workspaces', {name: 'Side project'}); assert.equal(r.status, 200);
  side = r.json.workspace; assert.match(side.id, /^w_/); assert.equal(side.role, 'owner');
  const docs = (await ana.in(side.id)('GET', '/api/docs?col=pages')).json.docs; assert.equal(docs.length, 0);
  await ana.in(side.id)('PUT', '/api/docs', {col: 'pages', id: 'sidepage', data: {title: 'Only in the side project', content: 'secret plan'}});
  assert.ok(existsSync(path.join(data, 'workspaces', side.id, 'folio.db')));
  // Ana's list shows both, with her role in each.
  assert.deepEqual((await ana('GET', '/api/workspaces')).json.workspaces.map(w => [w.name, w.role]), [['Folio', 'member'], ['Side project', 'owner']]);
});

test('content stays in its workspace: the first workspace does not see the new one, and the reverse', async () => {
  const mainIds = (await ana.in('main')('GET', '/api/docs?col=pages')).json.docs.map(d => d.id);
  const sideIds = (await ana.in(side.id)('GET', '/api/docs?col=pages')).json.docs.map(d => d.id);
  assert.deepEqual(mainIds, ['mainpage']); assert.deepEqual(sideIds, ['sidepage']);
});

test('the owner of the first workspace cannot read or write a workspace they are not in', async () => {
  const o = olive.in(side.id);
  assert.equal((await o('GET', '/api/docs?col=pages')).status, 403);
  assert.equal((await o('PUT', '/api/docs', {col: 'pages', id: 'x', data: {title: 'x'}})).status, 403);
  assert.equal((await o('GET', '/api/users')).status, 403);
  assert.equal((await o('GET', '/api/export')).status, 403);
  assert.equal((await olive('POST', '/api/workspaces/open', {id: side.id})).status, 403);
  // A made-up or malformed workspace id falls back to nothing, never to someone else's.
  assert.equal((await olive.in('w_AAAAAAAAAAAAAAAA')('GET', '/api/docs?col=pages')).status, 403);
  assert.deepEqual((await olive.in('../../etc')('GET', '/api/docs?col=pages')).json.docs.map(d => d.id), ['mainpage']);
});

test('sharing by invite link: someone new joins only that workspace', async () => {
  const code = (await ana.in(side.id)('POST', '/api/admin/invites', {role: 'viewer'})).json.code;
  // The first workspace's invites list does not show it.
  assert.ok(!(await olive('GET', '/api/admin/invites')).json.invites.some(i => i.code === code));
  const r = await ben('POST', '/api/signup', {email: 'b@example.test', name: 'Ben', password: 'ben-pass-12345678', invite: code});
  assert.equal(r.status, 200);
  const me = (await ben('GET', '/api/me')).json; assert.equal(me.ws.id, side.id); assert.equal(me.user.role, 'viewer');
  assert.deepEqual(me.workspaces.map(w => w.id), [side.id]);
  // Ben is not in the first workspace.
  assert.equal((await ben.in('main')('GET', '/api/docs?col=pages')).status, 403);
  assert.ok(!(await olive('GET', '/api/users')).json.users.some(u => u.name === 'Ben'));
  // As a viewer he reads but cannot edit; he may comment.
  const b = ben.in(side.id);
  assert.deepEqual((await b('GET', '/api/docs?col=pages')).json.docs.map(d => d.id), ['sidepage']);
  assert.equal((await b('PUT', '/api/docs', {col: 'pages', id: 'sidepage', data: {title: 'x'}})).status, 403);
  assert.equal((await b('PUT', '/api/docs', {col: 'comments', id: 'c1', data: {page: 'sidepage', text: 'Nice'}})).status, 200);
});

test('someone with an account joins with a link, and their role is per workspace', async () => {
  const code = (await ana.in(side.id)('POST', '/api/admin/invites', {role: 'member'})).json.code;
  assert.equal((await olive('POST', '/api/workspaces/join', {code})).status, 200);
  assert.equal((await olive('POST', '/api/workspaces/join', {code})).status, 400);   // a link works once
  const ws = (await olive('GET', '/api/workspaces')).json.workspaces;
  assert.deepEqual(ws.map(w => [w.id, w.role]), [['main', 'owner'], [side.id, 'member']]);
  // Owner of the first workspace, only a member here: no admin rights in the side project.
  assert.equal((await olive.in(side.id)('GET', '/api/admin/invites')).status, 403);
  assert.equal((await olive.in(side.id)('PUT', '/api/docs', {col: 'pages', id: 'olivepage', data: {title: 'From Olive'}})).status, 200);
});

test('private pages are private per person, inside each workspace', async () => {
  const ana2 = ana.in(side.id), ol = olive.in(side.id);
  const anaId = (await ana('GET', '/api/me')).json.user.id;
  await ana2('PUT', '/api/docs', {col: `data/users/${anaId}/lists/pages`, id: 'anapriv', data: {title: 'Ana only'}});
  assert.equal((await ol('GET', `/api/docs?col=data/users/${anaId}/lists/pages`)).status, 403);
  assert.equal((await ana.in('main')('GET', `/api/docs?col=data/users/${anaId}/lists/pages`)).json.docs.length, 0);
});

test('live updates reach only the people who have that workspace open', async () => {
  const listen = async (c, ws) => {
    const ac = new AbortController(); const seen = [];
    const r = await fetch(base + '/api/events?ws=' + ws, {headers: {Cookie: await cookieOf(c)}, signal: ac.signal});
    const rd = r.body.getReader(); (async () => {try {for (;;) {const {value, done} = await rd.read(); if (done) break; seen.push(Buffer.from(value).toString())}} catch {}})();
    return {seen, stop: () => ac.abort()};
  };
  const inSide = await listen(ben, side.id), inMain = await listen(olive, 'main');
  await new Promise(r => setTimeout(r, 50));
  await ana.in(side.id)('PUT', '/api/docs', {col: 'pages', id: 'live1', data: {title: 'Live in side', content: 'side text'}});
  await new Promise(r => setTimeout(r, 150));
  inSide.stop(); inMain.stop();
  assert.ok(inSide.seen.join('').includes('live1')); assert.ok(!inMain.seen.join('').includes('live1'));
});

test('a member can leave; the owner cannot (they delete instead); removing works per workspace', async () => {
  assert.equal((await ana('POST', '/api/workspaces/leave', {id: side.id})).status, 400);
  const benId = (await ben('GET', '/api/me')).json.user.id;
  assert.equal((await ana.in(side.id)('POST', '/api/admin/remove', {id: benId})).status, 200);
  assert.equal((await ben.in(side.id)('GET', '/api/docs?col=pages')).status, 403);
  // Ben still has his account and can be invited again or start his own.
  assert.equal((await ben('POST', '/api/workspaces', {name: "Ben's"})).status, 200);
  assert.equal((await olive('POST', '/api/workspaces/leave', {id: side.id})).status, 200);
  assert.equal((await olive.in(side.id)('GET', '/api/docs?col=pages')).status, 403);
});

test('someone removed from the first workspace keeps their other workspaces', async () => {
  const code = (await ana.in(side.id)('POST', '/api/admin/invites', {role: 'member'})).json.code;
  const su = await cara('POST', '/api/signup', {email: 'c@example.test', name: 'Cara', password: 'cara-pass-1234567', invite: (await olive('POST', '/api/admin/invites', {role: 'member'})).json.code});
  assert.equal(su.status, 200, JSON.stringify(su.json)); await cara('POST', '/api/workspaces/join', {code});
  const caraId = (await cara('GET', '/api/me')).json.user.id;
  assert.equal((await olive('POST', '/api/admin/remove', {id: caraId})).status, 200);
  assert.equal((await cara.in('main')('GET', '/api/docs?col=pages')).status, 403);
  assert.equal((await cara.in(side.id)('GET', '/api/docs?col=pages')).status, 200);
  assert.equal((await cara('GET', '/api/me')).json.ws.id, side.id);
});

test('backups include every workspace', () => {
  const r = backup({dataDir: data, outDir: path.join(dir, 'backups')});
  assert.ok(existsSync(path.join(r.path, 'workspaces', side.id, 'folio.db')));
  assert.ok(readdirSync(path.join(r.path, 'workspaces')).length >= 2);
});

test('deleting a workspace needs its name, takes it away from everyone and sets its folder aside', async () => {
  const a = ana.in(side.id);
  assert.equal((await a('DELETE', '/api/workspace?confirm=wrong')).status, 400);
  assert.equal((await a('DELETE', '/api/workspace?confirm=' + encodeURIComponent('Side project'))).status, 200);
  assert.equal((await a('GET', '/api/docs?col=pages')).status, 403);
  assert.equal((await cara.in(side.id)('GET', '/api/docs?col=pages')).status, 403);
  assert.ok(!existsSync(path.join(data, 'workspaces', side.id)));
  assert.ok(readdirSync(path.join(data, 'deleted-workspaces')).some(n => n.startsWith(side.id)));
  assert.equal((await olive('DELETE', '/api/workspace?confirm=Folio')).status, 400);   // the first one cannot be deleted
});

async function cookieOf(c) {
  // The jar lives inside the client: read it back by asking for /api/me with a probe request.
  let got = ''; const orig = globalThis.fetch;
  globalThis.fetch = (u, o) => {got = o?.headers?.Cookie || ''; return orig(u, o)};
  try {await c('GET', '/api/me')} finally {globalThis.fetch = orig}
  return got;
}

test('the Mac app (desktop mode) keeps several local workspaces apart too', async () => {
  const d = path.join(dir, 'desk'); const tok = 'local-token-for-test-0123456789';
  const desk = createApp({mode: 'desktop', localToken: tok, dataDir: d, seedDir: path.join(dir, 'none'), env: {FOLIO_AI: 'off'}});
  await new Promise(r => desk.server.listen(0, '127.0.0.1', r));
  const at = 'http://127.0.0.1:' + desk.server.address().port;
  const call = (m, u, b, ws) => fetch(at + u, {method: m, headers: {'X-Folio': '1', 'Content-Type': 'application/json', Cookie: 'folio_local=' + tok, ...(ws ? {'X-Folio-Workspace': ws} : {})}, body: b && JSON.stringify(b)}).then(async r => ({status: r.status, json: await r.json()}));
  try {
    const w = (await call('POST', '/api/workspaces', {name: 'Personal'})).json.workspace;
    await call('PUT', '/api/docs', {col: 'pages', id: 'a', data: {title: 'Work page'}}, 'main');
    await call('PUT', '/api/docs', {col: 'pages', id: 'b', data: {title: 'Personal page'}}, w.id);
    assert.deepEqual((await call('GET', '/api/docs?col=pages', undefined, 'main')).json.docs.map(x => x.id), ['a']);
    assert.deepEqual((await call('GET', '/api/docs?col=pages', undefined, w.id)).json.docs.map(x => x.id), ['b']);
    assert.equal((await call('POST', '/api/workspaces/join', {code: 'x'})).status, 404);   // sharing needs the online server
  } finally {desk.server.closeAllConnections(); desk.server.close()}
});
