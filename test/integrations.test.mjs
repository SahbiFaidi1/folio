// Uploads and integrations, end to end against a real server and stand-in outside services.
// No real Slack, GitHub or calendar service is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createHmac} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../server/index.js';
import {isPrivateAddress, safeRequest} from '../server/integrations/net.js';
import {toICS, parseICS} from '../server/integrations/calendar.js';
import {sniff} from '../server/files.js';

// A stand-in for the outside world: serves a calendar file and records what is posted to it.
const got = []; let calendar = '';
const outside = http.createServer((req, res) => {
  let b = ''; req.on('data', d => b += d); req.on('end', () => {
    if (req.url === '/cal.ics') {res.writeHead(200, {'Content-Type': 'text/calendar'}); return res.end(calendar)}
    if (req.url === '/redirect') {res.writeHead(302, {Location: '/cal.ics'}); return res.end()}
    got.push({url: req.url, headers: req.headers, body: b}); res.writeHead(req.url === '/fail' ? 500 : 200); res.end('ok');
  });
});
await new Promise(r => outside.listen(0, '127.0.0.1', r));
const out = 'http://127.0.0.1:' + outside.address().port;

const dir = mkdtempSync(path.join(os.tmpdir(), 'folio-int-'));
const app = createApp({mode: 'web', dataDir: dir, seedDir: path.join(dir, 'no-seed'), env: {FOLIO_AI: 'off', FOLIO_ALLOW_PRIVATE_URLS: '1', FOLIO_HOOK_DELAY_MS: '30', FOLIO_TZ: 'Europe/Berlin', FOLIO_MAX_UPLOAD_MB: '1'}});
await new Promise(r => app.server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + app.server.address().port;
test.after(() => {app.server.closeAllConnections(); app.server.close(); outside.close(); rmSync(dir, {recursive: true, force: true})});

function client() {
  let cookie = '';
  return async (method, url, body, headers = {}) => {
    const raw = body instanceof Uint8Array;
    const r = await fetch(base + url, {method, redirect: 'manual', headers: {'X-Folio': '1', ...(raw ? {} : {'Content-Type': 'application/json'}), ...(cookie ? {Cookie: cookie} : {}), ...headers}, body: raw ? body : body ? JSON.stringify(body) : undefined});
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const buf = Buffer.from(await r.arrayBuffer()); let json = null; try {json = JSON.parse(buf.toString('utf8'))} catch {}
    return {status: r.status, json, text: buf.toString('utf8'), bytes: buf, headers: r.headers};
  };
}
const owner = client(), ana = client(), vic = client(), anon = client();
const pw = () => 'pw-' + Math.random().toString(36).slice(2) + '-A1';
const wait = ms => new Promise(r => setTimeout(r, ms));
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const DB = 'db000000000000000000000000000001';

test('setup: owner, member, viewer and a database with a date', async () => {
  assert.equal((await owner('POST', '/api/signup', {email: 'o@example.test', name: 'Olive', password: pw()})).status, 200);
  for (const [c, role, email, name] of [[ana, 'member', 'a@example.test', 'Ana'], [vic, 'viewer', 'v@example.test', 'Vic']]) {
    const {json} = await owner('POST', '/api/admin/invites', {role});
    assert.equal((await c('POST', '/api/signup', {email, name, password: pw(), invite: json.code})).status, 200);
  }
  const sources = JSON.stringify([{name: 'Main', schema: {Name: {type: 'title'}, Date: {type: 'date'}, Where: {type: 'text'}, Status: {type: 'status', options: [{name: 'Open', color: 'gray'}]}}, views: [{name: 'Calendar', type: 'calendar'}]}]);
  assert.equal((await owner('PUT', '/api/docs', {col: 'dbs', id: DB, data: {title: 'Events', parent: null, sources, deleted: false}})).status, 200);
  await owner('PUT', '/api/docs', {col: 'rows', id: 'row1', data: {db: DB, src: 0, title: 'Launch, part 1', props: JSON.stringify({Date: {start: '2026-12-24', end: '2026-12-25'}, Status: 'Open'}), deleted: false}});
  await owner('PUT', '/api/docs', {col: 'rows', id: 'row2', data: {db: DB, src: 0, title: 'Call', props: JSON.stringify({Date: {start: '2026-12-28T09:30'}}), deleted: false}});
});

test('uploads: type comes from the bytes; private files stay with their uploader', async () => {
  assert.deepEqual(sniff(Buffer.from('<svg onload=alert(1)>')), ['application/octet-stream', false]);
  const pub = await ana('POST', '/api/files?name=' + encodeURIComponent('pic.png'), PNG);
  assert.equal(pub.status, 200); assert.equal(pub.json.type, 'image/png'); assert.match(pub.json.url, /^files\/[A-Za-z0-9_-]{22}$/);
  const seen = await vic('GET', '/' + pub.json.url);
  assert.equal(seen.status, 200); assert.deepEqual([...seen.bytes], [...PNG]);
  assert.match(seen.headers.get('content-security-policy'), /sandbox/); assert.match(seen.headers.get('content-disposition'), /^inline/);
  assert.equal((await anon('GET', '/' + pub.json.url)).status, 401);

  const priv = await ana('POST', '/api/files?name=secret.png&private=1', PNG);
  assert.equal((await ana('GET', '/' + priv.json.url)).status, 200);
  assert.equal((await owner('GET', '/' + priv.json.url)).status, 404, 'not even the owner');
  assert.equal((await owner('DELETE', '/api/files?id=' + priv.json.id)).status, 404);

  const html = await ana('POST', '/api/files?name=page.html', new TextEncoder().encode('<script>alert(1)</script>'));
  const dl = await ana('GET', '/' + html.json.url);
  assert.equal(dl.headers.get('content-type'), 'application/octet-stream'); assert.match(dl.headers.get('content-disposition'), /^attachment/);

  assert.equal((await vic('POST', '/api/files?name=x.png', PNG)).status, 403, 'viewers cannot upload');
  assert.equal((await ana('POST', '/api/files?name=x.png', PNG, {'X-Folio': ''})).status, 403, 'needs the app header');
  assert.equal((await ana('POST', '/api/files?name=big.bin', new Uint8Array(1048577))).status, 413);
  assert.equal((await owner('DELETE', '/api/files?id=' + pub.json.id)).status, 200);
  assert.equal((await ana('GET', '/' + pub.json.url)).status, 404);
});

test('only the owner manages connections', async () => {
  assert.equal((await ana('GET', '/api/integrations')).status, 403);
  assert.equal((await ana('POST', '/api/integrations', {kind: 'token'})).status, 403);
  const list = await owner('GET', '/api/integrations');
  assert.deepEqual(list.json.databases, [{id: DB, title: 'Events', dated: true}]);
});

test('calendar out: a secret address serves the dated rows', async () => {
  const made = await owner('POST', '/api/integrations', {kind: 'feed', db: DB});
  assert.match(made.json.path, /^\/cal\/[A-Za-z0-9_-]+\.ics$/);
  const feed = await anon('GET', made.json.path);
  assert.equal(feed.status, 200); assert.match(feed.headers.get('content-type'), /text\/calendar/);
  assert.match(feed.text, /SUMMARY:Launch\\, part 1/); assert.match(feed.text, /DTSTART;VALUE=DATE:20261224/); assert.match(feed.text, /DTEND;VALUE=DATE:20261226/);
  assert.match(feed.text, /DTSTART:20261228T093000/);
  assert.deepEqual(parseICS(feed.text).map(e => [e.title, e.start, e.end]), [['Launch, part 1', '2026-12-24', '2026-12-25'], ['Call', '2026-12-28T09:30', '']]);
  assert.equal((await anon('GET', '/cal/' + 'x'.repeat(32) + '.ics')).status, 404);
  const listed = (await owner('GET', '/api/integrations')).json.connections;
  assert.ok(!JSON.stringify(listed).includes(made.json.path.slice(5, 20)), 'the secret is never listed again');
  await owner('DELETE', '/api/integrations?id=' + listed.find(c => c.kind === 'feed').id);
  assert.equal((await anon('GET', made.json.path)).status, 404, 'removing the connection kills the address');
});

test('calendar in: events become rows, change with the calendar, and go when it drops them', async () => {
  const ev = (uid, title, rest) => `BEGIN:VEVENT\r\nUID:${uid}\r\nSUMMARY:${title}\r\n${rest}\r\nEND:VEVENT\r\n`;
  const cal = body => 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\n' + body + 'END:VCALENDAR\r\n';
  calendar = cal(ev('a1', 'Offsite', 'DTSTART;VALUE=DATE:20270111\r\nDTEND;VALUE=DATE:20270113\r\nLOCATION:Lisbon') + ev('b2', 'Standup with a very long title that is folded onto\r\n  the next line', 'DTSTART:20270112T083000Z\r\nDTEND:20270112T090000Z') + ev('c3', 'Gone', 'DTSTART;VALUE=DATE:20270115\r\nSTATUS:CANCELLED'));
  const made = await owner('POST', '/api/integrations', {kind: 'ics', db: DB, url: out + '/redirect'});
  assert.deepEqual([made.status, made.json.added, made.json.total], [200, 2, 2]);
  const rows = async () => (await owner('GET', '/api/docs?col=rows')).json.docs.filter(d => d.data.ext?.ics && !d.data.deleted).map(d => ({title: d.data.title, ...JSON.parse(d.data.props)}));
  let r = await rows();
  assert.deepEqual(r.find(x => x.title === 'Offsite'), {title: 'Offsite', Date: {start: '2027-01-11', end: '2027-01-12'}, Where: 'Lisbon'});
  assert.deepEqual(r.find(x => x.title.startsWith('Standup')).Date, {start: '2027-01-12T09:30', end: '2027-01-12T10:00'}, 'UTC time shown in the workspace time zone');
  assert.match(r.find(x => x.title.startsWith('Standup')).title, /folded onto the next line$/);

  const id = made.json.id;
  assert.deepEqual((await owner('POST', '/api/integrations/sync?id=' + id)).json, {added: 0, changed: 0, removed: 0, total: 2}, 'nothing changed, nothing written');
  calendar = cal(ev('a1', 'Offsite (moved)', 'DTSTART;VALUE=DATE:20270118'));
  assert.deepEqual((await owner('POST', '/api/integrations/sync?id=' + id)).json, {added: 0, changed: 1, removed: 1, total: 1});
  r = await rows(); assert.deepEqual(r.map(x => [x.title, x.Date.start]), [['Offsite (moved)', '2027-01-18']]);

  calendar = '<html>not a calendar</html>';
  assert.equal((await owner('POST', '/api/integrations/sync?id=' + id)).status, 502);
  assert.equal((await rows()).length, 1, 'a broken answer removes nothing');
  assert.equal((await owner('POST', '/api/integrations', {kind: 'ics', db: DB, url: out + '/cal.ics'})).status, 502, 'a bad calendar is not saved');
});

test('outbound requests refuse private networks unless allowed', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.16.0.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '0.0.0.0']) assert.ok(isPrivateAddress(ip), ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) assert.ok(!isPrivateAddress(ip), ip);
  await assert.rejects(safeRequest(out + '/cal.ics', {allowPrivate: false}), /https/);
  await assert.rejects(safeRequest('https://127.0.0.1:1/x', {allowPrivate: false}), /private network/);
  await assert.rejects(safeRequest('https://localhost:1/x', {allowPrivate: false}), /private network/);
  await assert.rejects(safeRequest('https://user:pw@example.com/', {allowPrivate: false}), /name and password/);
});

test('notifications: Slack text and signed JSON, shared changes only, once per burst', async () => {
  const slack = await owner('POST', '/api/integrations', {kind: 'hook', type: 'slack', url: out + '/slack', events: ['page', 'comment']});
  const json = await owner('POST', '/api/integrations', {kind: 'hook', type: 'json', url: out + '/json'});
  assert.ok(json.json.secret && !slack.json.secret);
  got.length = 0;
  const page = t => ({title: t, content: 'secret body text', parent: null, deleted: false});
  await ana('PUT', '/api/docs', {col: 'pages', id: 'pg1', data: page('Pla')});
  await ana('PUT', '/api/docs', {col: 'pages', id: 'pg1', data: page('Plan <b>')});
  const me = (await ana('GET', '/api/me')).json.user.id;
  await ana('PUT', '/api/docs', {col: `data/users/${me}/lists/pages`, id: 'priv1', data: page('My private page')});
  await vic('PUT', '/api/docs', {col: 'comments', id: 'c1', data: {page: 'pg1', text: 'Looks good', resolved: false, deleted: false}});
  await wait(250);
  const s = got.filter(g => g.url === '/slack').map(g => JSON.parse(g.body).text).sort();
  assert.deepEqual(s, ['*Ana* updated the page “Plan &lt;b&gt;”', '*Vic* commented: Looks good']);
  const j = got.filter(g => g.url === '/json');
  assert.equal(j.length, 2);
  for (const g of j) assert.equal(g.headers['x-folio-signature'], 'sha256=' + createHmac('sha256', json.json.secret).update(g.body).digest('hex'));
  assert.ok(!got.some(g => /private|secret body/i.test(g.body)), 'no private pages and no page text leave the server');
  assert.equal((await owner('POST', '/api/integrations/test?id=' + slack.json.id)).status, 200);
  const bad = await owner('POST', '/api/integrations', {kind: 'hook', type: 'json', url: out + '/fail'});
  assert.equal((await owner('POST', '/api/integrations/test?id=' + bad.json.id)).status, 502);
  for (const c of (await owner('GET', '/api/integrations')).json.connections.filter(c => c.kind === 'hook')) await owner('DELETE', '/api/integrations?id=' + c.id);
});

test('GitHub in: signed calls become rows; unsigned ones are refused', async () => {
  const made = await owner('POST', '/api/integrations', {kind: 'github'});
  const hook = (event, payload, secret = made.json.secret) => {const body = JSON.stringify(payload); return fetch(base + made.json.path, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-GitHub-Event': event, 'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', secret).update(body).digest('hex')}, body})};
  const issue = (state, title) => ({action: 'opened', repository: {full_name: 'acme/app'}, issue: {number: 7, title, state, html_url: 'https://github.com/acme/app/issues/7', user: {login: 'sam'}, labels: [{name: 'bug'}], updated_at: '2026-12-19T10:00:00Z'}});
  assert.equal((await hook('issues', issue('open', 'Crash on save'), 'wrong-secret')).status, 401);
  assert.equal((await hook('ping', {zen: 'ok'})).status, 200);
  assert.equal((await hook('issues', issue('open', 'Crash on save'))).status, 200);
  assert.equal((await hook('issues', issue('closed', 'Crash on save (fixed)'))).status, 200);
  assert.equal((await hook('pull_request', {action: 'closed', repository: {full_name: 'acme/app'}, pull_request: {number: 8, title: 'Fix crash', state: 'closed', merged: true, html_url: 'https://github.com/acme/app/pull/8', user: {login: 'kim'}, labels: []}})).status, 200);
  const rows = (await ana('GET', '/api/docs?col=rows')).json.docs.filter(d => d.id.startsWith('gh')).map(d => ({title: d.data.title, ...JSON.parse(d.data.props)}));
  assert.equal(rows.length, 2, 'one row per issue or pull request, updated in place');
  const i = rows.find(r => r.Type === 'Issue');
  assert.deepEqual([i.title, i.State, i.Repository, i.Number, i.Author, i.Labels, i.Link], ['Crash on save (fixed)', 'Closed', 'acme/app', 7, 'sam', ['bug'], 'https://github.com/acme/app/issues/7']);
  assert.equal(rows.find(r => r.Type === 'Pull request').State, 'Merged');
  const pages = (await ana('GET', '/api/docs?col=pages')).json.docs; assert.ok(pages.some(p => p.data.title === 'GitHub'), 'a page holding the database was created');
});

test('API tokens: shared content only, viewer tokens read only, no cookie needed', async () => {
  const tok = (await owner('POST', '/api/integrations', {kind: 'token', role: 'member', name: 'Zapier'})).json.token;
  const ro = (await owner('POST', '/api/integrations', {kind: 'token', role: 'viewer'})).json.token;
  const api = (t, method, url, body) => fetch(base + '/api/v1' + url, {method, headers: {Authorization: 'Bearer ' + t, 'Content-Type': 'application/json'}, body: body ? JSON.stringify(body) : undefined}).then(async r => ({status: r.status, json: await r.json().catch(() => null)}));
  assert.equal((await api('folio_' + 'x'.repeat(40), 'GET', '/databases')).status, 401);
  assert.equal((await fetch(base + '/api/v1/databases')).status, 401);
  assert.ok((await api(tok, 'GET', '/databases')).json.databases.some(d => d.id === DB));
  assert.deepEqual((await api(tok, 'GET', '/databases/' + DB)).json.properties.Status, {type: 'status', options: ['Open']});
  const made = await api(tok, 'POST', `/databases/${DB}/rows`, {title: 'From the API', props: {Date: {start: '2027-02-01'}, Status: 'Open'}});
  assert.equal(made.status, 200);
  assert.equal((await api(tok, 'POST', `/databases/${DB}/rows`, {title: 'x', props: {Nope: 1}})).status, 400);
  assert.equal((await api(tok, 'PATCH', '/rows/' + made.json.id, {props: {Where: 'Online'}})).status, 200);
  const row = (await api(ro, 'GET', `/databases/${DB}/rows`)).json.rows.find(r => r.id === made.json.id);
  assert.deepEqual(row, {id: made.json.id, title: 'From the API', props: {Date: {start: '2027-02-01'}, Status: 'Open', Where: 'Online'}});
  assert.equal((await api(ro, 'POST', `/databases/${DB}/rows`, {title: 'no'})).status, 403);
  assert.equal((await api(ro, 'DELETE', '/rows/' + made.json.id)).status, 403);
  const pg = await api(tok, 'POST', '/pages', {title: 'Made by a script', content: 'Hello'});
  assert.equal((await api(ro, 'GET', '/pages/' + pg.json.id)).json.content, 'Hello');
  const titles = (await api(tok, 'GET', '/pages')).json.pages.map(p => p.title);
  assert.ok(titles.includes('Plan <b>') && !titles.includes('My private page'), 'private pages are out of reach');
  assert.equal((await api(tok, 'DELETE', '/rows/' + made.json.id)).status, 200);
  assert.ok(!(await api(tok, 'GET', `/databases/${DB}/rows`)).json.rows.some(r => r.id === made.json.id));
});

test('calendar text survives a round trip', () => {
  const rows = [{id: 'r', title: 'Semi; comma, slash\\ and a very long title that needs folding because it goes past seventy-five bytes — ünïcödé', props: {D: {start: '2026-03-01'}}}];
  assert.equal(parseICS(toICS('X', rows, 'D'))[0].title, rows[0].title);
});
