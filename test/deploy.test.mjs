// The pieces a hosted workspace depends on: the health address, and backups that can really be put back.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, readdirSync, existsSync, readFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../server/index.js';
import {backup} from '../scripts/backup.mjs';
import {restore} from '../scripts/restore.mjs';

const dir = mkdtempSync(path.join(os.tmpdir(), 'folio-deploy-'));
const data = path.join(dir, 'data'), out = path.join(dir, 'backups');
test.after(() => rmSync(dir, {recursive: true, force: true}));

async function withServer(fn) {
  const app = createApp({mode: 'web', dataDir: data, seedDir: path.join(dir, 'none'), env: {FOLIO_AI: 'off'}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + app.server.address().port; let cookie = '';
  const call = async (method, url, body) => {
    const raw = body instanceof Uint8Array;
    const r = await fetch(base + url, {method, headers: {'X-Folio': '1', ...(raw ? {} : {'Content-Type': 'application/json'}), ...(cookie ? {Cookie: cookie} : {})}, body: raw ? body : body ? JSON.stringify(body) : undefined});
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const buf = Buffer.from(await r.arrayBuffer()); let json = null; try {json = JSON.parse(buf.toString())} catch {}
    return {status: r.status, json, bytes: buf};
  };
  try {return await fn(call, c => {cookie = c ?? cookie; return cookie})} finally {app.server.closeAllConnections(); await new Promise(r => app.server.close(r))}
}
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]);
const titles = async call => (await call('GET', '/api/docs?col=pages')).json.docs.map(d => d.data.title).sort();

test('health address answers without signing in and reveals nothing', async () => {
  await withServer(async call => {
    const h = await call('GET', '/healthz'); assert.deepEqual([h.status, h.json], [200, {ok: true}]);
  });
});

test('a backup taken while the server runs can be put back, uploads included', async () => {
  let session, fileUrl;
  await withServer(async (call, cookie) => {
    await call('POST', '/api/signup', {email: 'o@example.test', name: 'Olive', password: 'pw-' + Math.random().toString(36).slice(2) + 'A1'});
    await call('PUT', '/api/docs', {col: 'pages', id: 'keep', data: {title: 'Before the backup', content: 'x', deleted: false}});
    fileUrl = (await call('POST', '/api/files?name=a.png', PNG)).json.url;
    const b = backup({dataDir: data, outDir: out, now: new Date('2026-12-01T03:00:00Z')});
    assert.ok(b.bytes > 0); assert.equal(b.files, 1); assert.ok(existsSync(path.join(b.path, 'folio.db')));
    await call('PUT', '/api/docs', {col: 'pages', id: 'later', data: {title: 'After the backup', content: 'y', deleted: false}});
    assert.deepEqual(await titles(call), ['After the backup', 'Before the backup']);
    session = cookie();
  });
  const first = path.join(out, readdirSync(out)[0]);
  const r = restore(first, {dataDir: data});
  assert.ok(r.aside && existsSync(path.join(r.aside, 'folio.db')), 'the replaced data is kept aside');
  await withServer(async (call, cookie) => {
    cookie(session);
    assert.deepEqual(await titles(call), ['Before the backup'], 'pages are as they were at the backup; the same sign-in still works');
    assert.deepEqual([...(await call('GET', '/' + fileUrl)).bytes], [...PNG]);
  });
});

test('old backups are pruned, half-written ones never count, a damaged one is refused', () => {
  for (let d = 2; d <= 6; d++) backup({dataDir: data, outDir: out, keep: 3, now: new Date(`2026-12-0${d}T03:00:00Z`)});
  const left = readdirSync(out);
  assert.deepEqual(left, ['folio-2026-12-04T03-00-00Z', 'folio-2026-12-05T03-00-00Z', 'folio-2026-12-06T03-00-00Z']);
  assert.ok(!left.some(n => n.endsWith('.partial')));
  assert.throws(() => restore(path.join(dir, 'nope'), {dataDir: data}), /backup folder/);
  assert.throws(() => backup({dataDir: path.join(dir, 'empty'), outDir: out}), /No database/);
});

test('the container setup keeps personal data out of the image and the app off the open internet', () => {
  const root = new URL('..', import.meta.url);
  const ignore = readFileSync(new URL('.dockerignore', root), 'utf8').split('\n');
  for (const must of ['seed', 'data', '.env', 'deploy/.env', '.git']) assert.ok(ignore.includes(must), must);
  const compose = readFileSync(new URL('deploy/compose.yml', root), 'utf8');
  assert.match(compose, /FOLIO_SECURE: "1"/); assert.match(compose, /FOLIO_TRUST_PROXY: "1"/);
  assert.ok(!/FOLIO_OPEN_SIGNUP/.test(compose), 'sign-up stays invite-only');
  assert.ok(!/4010:4010/.test(compose), 'the app has no public port of its own');
  assert.match(readFileSync(new URL('Dockerfile', root), 'utf8'), /\nUSER node\n/);
});

// ---- hosting on a Mac: encrypted backups and the installer (nothing here starts or installs anything) ----
import {writeFileSync, statSync, mkdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {install, paths} from '../scripts/mac-host.mjs';

test('an encrypted backup is unreadable without the key, refuses a wrong key or a changed file, and restores', async () => {
  const d2 = path.join(dir, 'enc-data'), o2 = path.join(dir, 'enc-out'), key = path.join(dir, 'k1'), bad = path.join(dir, 'k2');
  writeFileSync(key, 'a'.repeat(43) + '\n'); writeFileSync(bad, 'b'.repeat(43) + '\n');
  const app = createApp({mode: 'web', dataDir: d2, seedDir: path.join(dir, 'none'), env: {FOLIO_AI: 'off'}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const h = {'X-Folio': '1', 'Content-Type': 'application/json'};
  const su = await fetch(base + '/api/signup', {method: 'POST', headers: h, body: JSON.stringify({email: 'e@example.test', name: 'Eve', password: 'pw-' + Math.random().toString(36).slice(2) + 'A1'})});
  const cookie = su.headers.get('set-cookie').split(';')[0];
  await fetch(base + '/api/docs', {method: 'PUT', headers: {...h, Cookie: cookie}, body: JSON.stringify({col: 'pages', id: 'sec', data: {title: 'Quarterly salary plan', content: 'TOPSECRETMARKER', deleted: false}})});
  const b = backup({dataDir: d2, outDir: o2, keyFile: key, now: new Date('2026-12-10T03:15:00Z')});
  app.server.closeAllConnections(); await new Promise(r => app.server.close(r));
  assert.ok(b.encrypted && b.path.endsWith('.fbk'));
  assert.deepEqual(readdirSync(o2), ['folio-2026-12-10T03-15-00Z.fbk'], 'only the encrypted file is in the backup folder');
  assert.ok(!existsSync(path.join(d2, '.backup-tmp')), 'no readable working copy is left behind');
  const bytes = readFileSync(b.path);
  assert.ok(!bytes.includes('TOPSECRETMARKER') && !bytes.includes('salary') && !bytes.includes('SQLite format'), 'nothing readable in the file');
  assert.equal(statSync(b.path).mode & 0o077, 0, 'the backup file is private to its owner');
  const target = path.join(dir, 'enc-restored');
  assert.throws(() => restore(b.path, {dataDir: target}), /encrypted/);
  assert.throws(() => restore(b.path, {dataDir: target, keyFile: bad}), /Wrong backup key/);
  const tampered = path.join(dir, 'tampered.fbk'); const t = Buffer.from(bytes); t[t.length >> 1] ^= 1; writeFileSync(tampered, t);
  assert.throws(() => restore(tampered, {dataDir: target, keyFile: key}), /changed or damaged/);
  assert.ok(!existsSync(path.join(target, 'folio.db')), 'a refused backup writes nothing');
  restore(b.path, {dataDir: target, keyFile: key});
  const {DatabaseSync} = await import('node:sqlite'); const db = new DatabaseSync(path.join(target, 'folio.db'), {readOnly: true});
  const all = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name); db.close();
  assert.ok(all.length > 0); assert.ok(readFileSync(path.join(target, 'folio.db')).includes('TOPSECRETMARKER'));
  assert.ok(!existsSync(path.join(target, '.restore-tmp')));
});

test('the Mac installer keeps the server off the network and its files private', () => {
  const home = path.join(dir, 'fakehome');
  const r = install({home, node: '/usr/local/bin/node', name: 'Acme & Co', url: 'https://mac.example.ts.net', dryRun: true});
  const p = paths(home); const sp = readFileSync(p.serverPlist, 'utf8'), bp = readFileSync(p.backupPlist, 'utf8');
  assert.match(sp, /<key>HOST<\/key><string>127\.0\.0\.1<\/string>/, 'listens on this Mac only');
  assert.match(sp, /<key>FOLIO_SECURE<\/key><string>1<\/string>/); assert.match(sp, /Acme &amp; Co/); assert.match(sp, /caffeinate/);
  assert.ok(!/OPEN_SIGNUP/.test(sp)); assert.match(bp, /FOLIO_BACKUP_KEY_FILE/);
  const key = readFileSync(p.key, 'utf8').trim(); assert.ok(key.length >= 43 && r.newKey);
  assert.ok(!sp.includes(key) && !bp.includes(key), 'the key itself is in no settings file');
  for (const f of [p.base, p.data, p.key, p.env]) assert.equal(statSync(f).mode & 0o077, 0, f + ' is private');
  assert.equal(install({home, node: '/usr/local/bin/node', dryRun: true}).newKey, false, 'installing again keeps the same key');
  assert.equal(readFileSync(p.key, 'utf8').trim(), key);
  assert.throws(() => install({home, url: 'http://plain.example', dryRun: true}), /https/);
  assert.throws(() => install({home, port: 80, dryRun: true}), /port/);
  if (process.platform === 'darwin') for (const f of [p.serverPlist, p.backupPlist]) assert.equal(spawnSync('plutil', ['-lint', f]).status, 0, 'valid launchd file');
});
