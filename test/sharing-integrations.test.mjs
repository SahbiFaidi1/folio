import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setImmediate as idle} from 'node:timers/promises';
import {openStore} from '../server/store.js';
import {sharingFor} from '../server/sharing.js';
import {makeIntegrations} from '../server/integrations/index.js';

const owner = {id: 'owner', role: 'owner', name: 'Owner'}, author = 'writer';
const root = 'tree-root', branch = 'tree-branch', db = 'tree-db', row = 'tree-row', open = 'open-page', publicDb = 'open-db';
const sources = JSON.stringify([{schema: {Day: {type: 'date'}, Links: {type: 'relation'}}, views: [{name: 'Table', type: 'table'}]}]);
const dated = {Day: {start: '2026-12-01'}};
function fixture(t, request = async () => {throw Error('Unexpected request')}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'acl-integration-')), store = openStore(dir);
  const put = (col, id, data) => store.put(col, id, data, author);
  put('pages', root, {title: 'sealed-root'}); put('pages', branch, {title: 'sealed-branch', parent: root});
  put('pages', open, {title: 'Open page', content: `Open text\n<page url="/${branch}">sealed-link</page>`});
  put('dbs', db, {title: 'sealed-table', parent: branch, sources}); put('dbs', publicDb, {title: 'Open table', parent: open, sources});
  put('rows', row, {title: 'sealed-record', db, props: JSON.stringify(dated)});
  put('pages', row, {title: 'sealed-record', parent: db, parentType: 'database', content: 'sealed-body'});
  put('rows', 'open-row', {db: publicDb, title: 'Open record', props: JSON.stringify({...dated, Links: [row]})});
  put('comments', 'comment', {page: row, text: 'sealed-comment'});
  const sharing = sharingFor(store, dir);
  const service = makeIntegrations({store, seedDir: dir, publish() {}, nameOf: () => 'Writer', request, env: {FOLIO_HOOK_DELAY_MS: '20'}});
  t.after(() => {service.close(); store.close(); rmSync(dir, {recursive: true, force: true})});
  const url = p => new URL(p, 'https://local.invalid');
  const admin = (method, endpoint, data) => service.admin({method}, url('/api/integrations' + endpoint), owner, async () => data);
  const call = async (method, endpoint, token, data, reading) => {
    let body = '', status;
    await service.outside({method, headers: token ? {authorization: 'Bearer ' + token} : {}}, {
      writeHead(n) {status = n}, end(b) {body = b || ''},
    }, url(endpoint), 'local', async () => {reading?.(); return Buffer.from(JSON.stringify(data || {}))});
    assert.equal(status, 200); return endpoint.startsWith('/api/v1/') ? JSON.parse(body) : body;
  };
  const restrict = () => sharing.setMembers(root, author, [owner.id]); // even the owner's connections are not selected people
  return {service, store, put, admin, call, restrict, sharing};
}
const denied = async (p, ...codes) => assert.rejects(p, e => codes.includes(e.status));

test('workspace tokens and existing feeds lose inherited pages, databases, rows and structured links', async t => {
  const {admin, call, restrict, store} = fixture(t);
  const {token} = await admin('POST', '', {kind: 'token', role: 'member'});
  const api = (method, p, data) => call(method, '/api/v1/' + p, token, data);
  const feed = await admin('POST', '', {kind: 'feed', db}), otherFeed = await admin('POST', '', {kind: 'feed', db: publicDb});
  assert.match(await call('GET', feed.path), /sealed-record/);
  assert.equal((await api('GET', 'pages/' + row)).content, 'sealed-body');
  restrict();
  const choices = (await admin('GET', '')).databases;
  assert.deepEqual(choices.map(d => d.id), [publicDb]);
  await denied(admin('POST', '', {kind: 'feed', db}), 400, 404);
  await denied(call('GET', feed.path), 404); await denied(call('HEAD', feed.path), 404);
  assert.match(await call('GET', otherFeed.path), /Open record/);
  assert.deepEqual((await api('GET', 'databases')).databases.map(d => d.id), [publicDb]);
  assert.deepEqual((await api('GET', 'pages')).pages.map(p => p.id), [open]);
  assert.equal((await api('GET', 'pages/' + open)).content.trim(), 'Open text');
  assert.deepEqual((await api('GET', `databases/${publicDb}/rows`)).rows[0].props.Links, []);
  for (const target of ['pages/' + root, 'pages/' + branch, 'pages/' + row, 'databases/' + db, `databases/${db}/rows`]) await denied(api('GET', target), 404);
  await denied(api('POST', 'pages', {title: 'Forbidden', parent: branch}), 400, 404);
  await denied(api('POST', `databases/${db}/rows`, {title: 'Forbidden'}), 404);
  await denied(api('PATCH', 'rows/' + row, {title: 'Forbidden'}), 404); await denied(api('DELETE', 'rows/' + row), 404);
  assert.equal(store.get('rows', row).title, 'sealed-record'); assert.equal(store.list('rows').length, 2);
  assert.ok((await api('POST', `databases/${publicDb}/rows`, {title: 'Allowed'})).id);
});

test('token writes and incoming calendar refreshes reauthorize the destination after an async body read', async t => {
  let downloads = 0, duringDownload;
  const f = fixture(t, async () => {downloads++; duringDownload?.(); return {status: 200, body: Buffer.from('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:one\nSUMMARY:New event\nDTSTART:20261224\nEND:VEVENT\nEND:VCALENDAR')}});
  const {token} = await f.admin('POST', '', {kind: 'token', role: 'member'});
  await denied(f.call('POST', `/api/v1/databases/${db}/rows`, token, {title: 'Too late'}, f.restrict), 403, 404);
  f.sharing.setMembers(root, author, null);
  await denied(f.call('PATCH', `/api/v1/rows/${row}`, token, {title: 'Too late'}, f.restrict), 403, 404);
  assert.equal(f.store.get('rows', row).title, 'sealed-record');
  const refresh = () => f.service.syncCalendar({id: 'importer', kind: 'ics', db, url: 'https://calendar.invalid/input'});
  await assert.rejects(refresh()); assert.equal(downloads, 0, 'do not contact a calendar on behalf of a hidden database');
  f.sharing.setMembers(root, author, null); duringDownload = f.restrict;
  await assert.rejects(refresh()); assert.equal(downloads, 1); assert.equal(f.store.list('rows').length, 2);
  // A source id already attached to a restricted row cannot overwrite it via an otherwise open database.
  duringDownload = null; f.sharing.setMembers(root, author, null); await refresh();
  const existing = f.store.list('rows').find(r => r.data.ext?.ics === 'importer'); assert.ok(existing);
  f.put('pages', 'retained', {title: 'Restricted container'});
  f.put('dbs', 'retained-db', {title: 'Restricted database', parent: 'retained', sources});
  const retained = {...existing.data, db: 'retained-db', title: 'Retained record'};
  f.put('rows', existing.id, retained); f.sharing.setMembers('retained', author, []);
  await refresh().catch(() => {}); assert.deepEqual(f.store.get('rows', existing.id), retained);
});

test('outgoing notifications check the audience at enqueue, delayed delivery and retry', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const sent = []; let status = 200;
  const f = fixture(t, async (_u, o) => {sent.push(JSON.parse(o.body)); return {status}});
  await f.admin('POST', '', {kind: 'hook', type: 'json', url: 'https://receiver.invalid/events'});
  const changed = (col, id) => f.service.onChange(col, id, f.store.get(col, id), author);
  const tick = async ms => {t.mock.timers.tick(ms); await idle()};
  f.restrict();
  for (const [c, id] of [['pages', branch], ['rows', row], ['comments', 'comment']]) changed(c, id);
  f.sharing.setMembers(root, author, null); await tick(100);
  assert.deepEqual(sent, [], 'a previously restricted change cannot be released from a queue later');
  changed('pages', branch); changed('rows', row); f.restrict(); changed('pages', open); await tick(100);
  assert.deepEqual(sent.map(e => e.id), [open], 'access revoked during debounce');
  f.sharing.setMembers(root, author, null); status = 503; changed('comments', 'comment'); await tick(1);
  assert.deepEqual(sent.map(e => e.id), [open, 'comment']);
  f.restrict(); status = 200; await tick(300001);
  assert.deepEqual(sent.map(e => e.id), [open, 'comment'], 'a pending retry does not deliver once the row page is restricted');
});

test('a queued notification cannot deliver a stale structured label for a newly restricted target', async t => {
  t.mock.timers.enable({apis: ['setTimeout']}); const sent = [];
  const f = fixture(t, async (_u, o) => {sent.push(o.body); return {status: 200}});
  await f.admin('POST', '', {kind: 'hook', type: 'json', url: 'https://receiver.invalid/events'});
  const comment = {page: open, text: `See <mention-page url="/${branch}">sealed-label</mention-page>`};
  f.put('comments', 'public-comment', comment); f.service.onChange('comments', 'public-comment', comment, author);
  f.restrict(); t.mock.timers.tick(1); await idle();
  assert.doesNotMatch(sent.join('\n'), /sealed-label|tree-branch/);
});
