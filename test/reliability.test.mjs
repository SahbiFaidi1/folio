// Reliability: all-or-nothing writes, cleanup of half-finished imports, and a clean stop with live connections open.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync, utimesSync, existsSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../server/index.js';
import {openStore} from '../server/store.js';

test('a transaction keeps all of its writes or none', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'folio-tx-'));
  const store = openStore(dir);
  try {
    assert.throws(() => store.tx(() => {store.put('pages', 'a', {title: 'A'}, 'u'); store.put('pages', 'b', {title: 'B'}, 'u'); throw new Error('halfway')}), /halfway/);
    assert.deepEqual(store.list('pages'), []);
    assert.equal(store.tx(() => {store.put('pages', 'c', {title: 'C'}, 'u'); return 7}), 7);
    assert.deepEqual(store.list('pages').map(d => d.id), ['c']);
  } finally {store.close(); store.close(); rmSync(dir, {recursive: true, force: true})}
});

test('a broken import leaves nothing behind', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'folio-imp-'));
  const app = createApp({mode: 'web', dataDir: dir, seedDir: path.join(dir, 'none'), env: {FOLIO_AI: 'off'}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + app.server.address().port;
  try {
    const r = await fetch(base + '/api/signup', {method: 'POST', headers: {'X-Folio': '1', 'Content-Type': 'application/json'}, body: JSON.stringify({email: 'o@example.test', name: 'O', password: 'owner-pass-123'})});
    const cookie = r.headers.get('set-cookie').split(';')[0];
    const before = app.store.db.prepare('SELECT COUNT(*) AS n FROM docs').get().n;
    const bad = await fetch(base + '/api/import?into=shared', {method: 'POST', headers: {'X-Folio': '1', Cookie: cookie, 'Content-Type': 'application/zip'}, body: Buffer.from('PK\u0003\u0004 this is not really a zip')});
    assert.ok(bad.status >= 400);
    assert.equal(app.store.db.prepare('SELECT COUNT(*) AS n FROM docs').get().n, before);
  } finally {await app.shutdown(); rmSync(dir, {recursive: true, force: true})}
});

test('uploaded bytes without a record are cleaned up once they are old', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'folio-orph-'));
  const app = createApp({mode: 'web', dataDir: dir, seedDir: path.join(dir, 'none'), env: {FOLIO_AI: 'off'}});
  try {
    const old = path.join(dir, 'files', 'orphan-old'), fresh = path.join(dir, 'files', 'orphan-new');
    writeFileSync(old, 'x'); writeFileSync(fresh, 'y'); const t = (Date.now() - 2 * 36e5) / 1000; utimesSync(old, t, t);
    const kept = app.files.add({id: 'u1'}, 'a.pdf', Buffer.from('%PDF-1.4 test'), false);
    utimesSync(path.join(dir, 'files', kept.id), t, t);
    assert.equal(app.files.sweepOrphans(), 1);
    assert.deepEqual([existsSync(old), existsSync(fresh), existsSync(path.join(dir, 'files', kept.id))], [false, true, true]);
  } finally {app.store.close(); rmSync(dir, {recursive: true, force: true})}
});

test('stopping the server ends live connections and closes the database, without waiting for them', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'folio-stop-'));
  const app = createApp({mode: 'web', dataDir: dir, seedDir: path.join(dir, 'none'), env: {FOLIO_AI: 'off'}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + app.server.address().port;
  try {
    const r = await fetch(base + '/api/signup', {method: 'POST', headers: {'X-Folio': '1', 'Content-Type': 'application/json'}, body: JSON.stringify({email: 'o@example.test', name: 'O', password: 'owner-pass-123'})});
    const es = await fetch(base + '/api/events', {headers: {Cookie: r.headers.get('set-cookie').split(';')[0]}});
    assert.equal(es.status, 200); const reading = es.text().catch(() => '');
    const t0 = Date.now(); await app.shutdown(5000);
    assert.ok(Date.now() - t0 < 2000, 'did not wait for the live connection');
    await reading;
    assert.throws(() => app.store.list('pages'), 'the database is closed');
  } finally {rmSync(dir, {recursive: true, force: true})}
});

test('a notification that fails is tried again, and given up on after the last try', async () => {
  const {makeHooks} = await import('../server/integrations/hooks.js');
  const hook = {id: 'h1', type: 'json', url: 'https://hooks.example.test/x', events: ['comment'], secret: 's'};
  let calls = 0, fails = 2; const sent = [];
  const request = async (url, o) => {calls++; if (fails-- > 0) throw new Error('offline'); sent.push(JSON.parse(o.body)); return {status: 200}};
  const errors = []; const log = console.error; console.error = (...a) => errors.push(a.join(' '));
  try {
    const h = makeHooks({list: () => [hook], nameOf: () => 'Ana', baseUrl: null, delayMs: 0, retryMs: [10, 10], request});
    h.onChange('comments', 'c1', {page: 'p', text: 'Looks good'}, 'u');
    await new Promise(r => setTimeout(r, 120));
    assert.equal(calls, 3); assert.equal(sent.length, 1); assert.equal(sent[0].title, 'Looks good');
    fails = 99; calls = 0;
    h.onChange('comments', 'c2', {page: 'p', text: 'Again'}, 'u');
    await new Promise(r => setTimeout(r, 120));
    assert.equal(calls, 3, 'one try and two retries, then it stops'); assert.ok(errors.some(e => /gave up/.test(e)));
    h.close();
  } finally {console.error = log}
});
