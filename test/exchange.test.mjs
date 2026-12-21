// Export and import, end to end: what goes into an export (and what never does), a lossless round trip into a
// fresh workspace, a Markdown and CSV archive laid out like Notion's export, and archives that try to cause harm.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../server/index.js';
import {readZip, writeZip} from '../server/zip.js';
import {parseCsv} from '../server/exchange.js';
import {merge} from './cookies.mjs';

const dirs = [];
async function start(seed) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'folio-ex-')); dirs.push(dir);
  const seedDir = path.join(dir, 'seed'); mkdirSync(path.join(seedDir, 'data'), {recursive: true});
  writeFileSync(path.join(seedDir, 'data/pages.json'), JSON.stringify(seed?.pages || [])); writeFileSync(path.join(seedDir, 'data/dbs.json'), JSON.stringify(seed?.dbs || []));
  const app = createApp({mode: 'web', dataDir: path.join(dir, 'data'), seedDir, env: {FOLIO_AI: 'off'}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const client = () => {
    let cookie = '';
    return async (method, url, body, headers = {}) => {
      const raw = body instanceof Uint8Array;
      const r = await fetch(base + url, {method, headers: {'X-Folio': '1', ...(raw ? {} : {'Content-Type': 'application/json'}), ...(cookie ? {Cookie: cookie} : {}), ...headers}, body: raw ? body : body ? JSON.stringify(body) : undefined});
      cookie = merge(cookie, r);
      const buf = Buffer.from(await r.arrayBuffer()); let json = null; try {json = JSON.parse(buf.toString('utf8'))} catch {}
      return {status: r.status, json, bytes: buf, headers: r.headers};
    };
  };
  return {app, client};
}
const pw = () => 'pw-' + Math.random().toString(36).slice(2) + '-A1';
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6]);
const apps = [];
test.after(() => {for (const a of apps) {a.server.closeAllConnections(); a.server.close()} for (const d of dirs) rmSync(d, {recursive: true, force: true})});

const A = await start({pages: [{id: 'seedpage00000000000000000000001', title: 'Handbook', icon: '📘', parent: null, content: 'From the seed.'}]}); apps.push(A.app);
const owner = A.client(), ana = A.client(), vic = A.client();
const P1 = 'a1'.repeat(16), P2 = 'a2'.repeat(16), DB = 'd1'.repeat(16), R1 = 'r1'.repeat(16), MINE = 'f1'.repeat(16), HERS = 'e1'.repeat(16);
const docs = async (c, col) => (await c('GET', '/api/docs?col=' + encodeURIComponent(col))).json.docs.filter(d => !d.data.deleted);
const files = zip => Object.fromEntries(readZip(zip).map(e => [e.name, e.data]));
let anaZip, pubFile, privFile;

test('setup: shared pages, a database, and two people with private pages and files', async () => {
  assert.equal((await owner('POST', '/api/signup', {email: 'o@example.test', name: 'Olive', password: pw()})).status, 200);
  for (const [c, role, email, name] of [[ana, 'member', 'a@example.test', 'Ana'], [vic, 'viewer', 'v@example.test', 'Vic']]) {
    const {json} = await owner('POST', '/api/admin/invites', {role});
    assert.equal((await c('POST', '/api/signup', {email, name, password: pw(), invite: json.code})).status, 200);
  }
  const me = (await ana('GET', '/api/me')).json.user.id;
  pubFile = (await owner('POST', '/api/files?name=chart.png', PNG)).json;
  privFile = (await ana('POST', '/api/files?name=diary.png&private=1', PNG)).json;
  const put = (c, col, id, data) => c('PUT', '/api/docs', {col, id, data});
  await put(owner, 'pages', P1, {title: 'Team wiki', icon: '📚', parent: null, parentType: null, content: `Welcome.\n<image source="${pubFile.url}">Chart</image>\nSee <page url="https://folio.local/${P2}">Onboarding</page>.`, deleted: false, prev: '[]'});
  await put(owner, 'pages', P2, {title: 'Onboarding', parent: P1, parentType: 'page', content: `Back to <mention-page url="https://folio.local/${P1}">Team wiki</mention-page>.`, deleted: false, prev: JSON.stringify([{content: 'old draft'}])});
  await put(owner, 'dbs', DB, {title: 'Tasks', parent: P1, inline: true, deleted: false, sources: JSON.stringify([{name: 'Main', schema: {Name: {type: 'title'}, Status: {type: 'select', options: [{name: 'Open', color: 'gray'}]}, Due: {type: 'date'}, Cost: {type: 'number'}, Note: {type: 'text'}}, views: [{name: 'Table', type: 'table'}]}])});
  await put(owner, 'rows', R1, {db: DB, src: 0, title: 'Ship it', props: JSON.stringify({Status: 'Open', Due: {start: '2026-12-24'}, Cost: 12.5, Note: '=HYPERLINK("http://x")'}), deleted: false, order: 0});
  await put(owner, 'pages', R1, {title: 'Ship it', parent: DB, parentType: 'database', content: 'Row notes.', deleted: false, prev: '[]'});
  assert.equal((await put(owner, 'ownerpages', MINE, {title: 'Olive secret', parent: null, content: 'owner only', deleted: false, prev: '[]'})).status, 200);
  assert.equal((await put(ana, `data/users/${me}/lists/pages`, HERS, {title: 'Ana diary', parent: null, content: `<image source="${privFile.url}">me</image>`, deleted: false, prev: '[]'})).status, 200);
  await put(owner, 'pages', 'b'.repeat(32), {moved: true, deleted: true, title: '', content: ''});
});

test('export holds the shared workspace and only the exporter\'s own private pages', async () => {
  const r = await ana('GET', '/api/export');
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'application/zip'); assert.match(r.headers.get('content-disposition'), /attachment; filename="folio-export-/);
  anaZip = new Uint8Array(r.bytes); const z = files(r.bytes);
  const pages = JSON.parse(z['data/pages.json']); const titles = pages.map(p => p.title).sort();
  assert.deepEqual(titles, ['Ana diary', 'Handbook', 'Onboarding', 'Ship it', 'Team wiki']);
  assert.equal(pages.find(p => p.title === 'Ana diary').private, true); assert.equal(pages.find(p => p.title === 'Team wiki').private, false);
  assert.ok(pages.every(p => p.prev === undefined), 'no version history');
  const all = Object.values(z).map(b => b.toString('latin1')).join('\n');
  assert.ok(!all.includes('Olive secret') && !all.includes('owner only'), 'never the owner\'s private page, in any file');
  const man = JSON.parse(z['folio-export.json']); assert.equal(man.format, 'folio-export'); assert.equal(man.counts.files, 2);
  assert.ok(z['readable/Team wiki.md'].toString().includes('[Onboarding](Team%20wiki/Onboarding.md)'));
  assert.ok(z['readable/Team wiki.md'].toString().includes(`![Chart](../files/${pubFile.id}-chart.png)`));
  const csv = parseCsv(z['readable/Team wiki/Tasks.csv'].toString());
  assert.deepEqual(csv[0], ['Title', 'Status', 'Due', 'Cost', 'Note']);
  assert.deepEqual(csv[1], ['Ship it', 'Open', '2026-12-24', '12.5', '\'=HYPERLINK("http://x")'], 'a spreadsheet must not run it as a formula');
  assert.ok(z['readable/Team wiki/Tasks/Ship it.md'], 'row pages with text get a file');

  const o = files((await owner('GET', '/api/export')).bytes);
  const ot = JSON.parse(o['data/pages.json']).map(p => p.title);
  assert.ok(ot.includes('Olive secret') && !ot.includes('Ana diary'), 'the owner gets theirs, not Ana\'s');
  assert.ok(!Object.keys(o).some(n => n.includes(privFile.id)), 'nor Ana\'s private file');
  assert.equal((await vic('GET', '/api/export')).status, 200, 'viewers may export what they can read');
});

test('viewers cannot import; the destination must be named; junk is refused', async () => {
  assert.equal((await vic('POST', '/api/import?into=shared', anaZip)).status, 403);
  assert.equal((await ana('POST', '/api/import', anaZip)).status, 400);
  const bad = await ana('POST', '/api/import?into=shared', new TextEncoder().encode('not a zip at all, just text'));
  assert.equal(bad.status, 400); assert.match(bad.json.error, /not a zip/);
});

test('round trip into a fresh workspace: nothing lost, private stays private, links and files rewired', async () => {
  const B = await start(); apps.push(B.app); const bo = B.client(), bm = B.client();
  await bo('POST', '/api/signup', {email: 'b@example.test', name: 'Bea', password: pw()});
  const {json} = await bo('POST', '/api/admin/invites', {role: 'member'}); await bm('POST', '/api/signup', {email: 'm@example.test', name: 'Max', password: pw(), invite: json.code});
  const r = await bo('POST', '/api/import?into=shared', anaZip);
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.deepEqual(r.json.skipped, []);
  assert.equal(r.json.counts.files, 2); assert.equal(r.json.counts.rows, 1);
  const shared = await docs(bm, 'pages'); const by = t => shared.find(d => d.data.title === t);
  assert.ok(by('Team wiki') && by('Onboarding') && by('Handbook') && by('Ship it'));
  assert.ok(!shared.some(d => d.data.title === 'Ana diary'), 'a private page never lands in the shared space');
  const me = (await bo('GET', '/api/me')).json.user.id;
  const mine = await docs(bo, `data/users/${me}/lists/pages`);
  assert.ok(mine.some(d => d.data.title === 'Ana diary'), 'it is private to the person importing');
  const wiki = by('Team wiki'), onb = by('Onboarding'), root = shared.find(d => d.id === r.json.root);
  assert.match(root.data.title, /^Imported from Folio/); assert.equal(wiki.data.parent, root.id); assert.equal(onb.data.parent, wiki.id);
  assert.notEqual(wiki.id, P1, 'new ids');
  assert.ok(wiki.data.content.includes(`folio.local/${onb.id}`) && onb.data.content.includes(`folio.local/${wiki.id}`), 'links point at the new pages');
  const img = wiki.data.content.match(/files\/([A-Za-z0-9_-]{22})/)[1]; assert.notEqual(img, pubFile.id);
  const got = await bm('GET', '/files/' + img); assert.equal(got.status, 200); assert.deepEqual([...got.bytes], [...PNG]);
  const priv = mine.find(d => d.data.title === 'Ana diary').data.content.match(/files\/([A-Za-z0-9_-]{22})/)[1];
  assert.equal((await bm('GET', '/files/' + priv)).status, 404, 'the private file stayed private too');
  const db = (await docs(bm, 'dbs'))[0]; assert.equal(db.data.title, 'Tasks'); assert.equal(db.data.parent, wiki.id);
  assert.equal(JSON.parse(db.data.sources)[0].schema.Due.type, 'date');
  const row = (await docs(bm, 'rows'))[0]; assert.deepEqual(JSON.parse(row.data.props).Due, {start: '2026-12-24'}); assert.equal(row.data.db, db.id);
  assert.equal(by('Ship it').id, row.id); assert.equal(by('Ship it').data.parentType, 'database'); assert.equal(by('Ship it').data.content, 'Row notes.');

  const r2 = await bm('POST', '/api/import?into=private', anaZip);
  assert.equal(r2.status, 200); assert.equal((await docs(bo, 'pages')).length, shared.length, 'a private import adds nothing to the shared space');
});

test('Markdown and CSV archive laid out like Notion\'s export', async () => {
  const id = n => ' ' + String(n).repeat(32).slice(0, 32);
  const zip = writeZip([
    {name: `Export-x/Team Wiki${id(1)}.md`, data: `# Team Wiki\n\nStart with [Onboarding](Team%20Wiki${encodeURIComponent(id(1))}/Onboarding${encodeURIComponent(id(2))}.md).\n\n![Logo](Team%20Wiki${encodeURIComponent(id(1))}/logo.png)\n\nTasks: [Tasks](Team%20Wiki${encodeURIComponent(id(1))}/Tasks${encodeURIComponent(id(3))}.csv)\n`},
    {name: `Export-x/Team Wiki${id(1)}/Onboarding${id(2)}.md`, data: '# Onboarding\n\nHello.\n'},
    {name: `Export-x/Team Wiki${id(1)}/logo.png`, data: Buffer.from(PNG)},
    {name: `Export-x/Team Wiki${id(1)}/Tasks${id(3)}.csv`, data: 'Name,Status\nOnly part\n'},
    {name: `Export-x/Team Wiki${id(1)}/Tasks${id(3)}_all.csv`, data: '\ufeffName,Status,Tags,Due,Points,Done,Site\n"Fix, quickly",Open,"a, b","December 18, 2026",3,Yes,https://example.com\nWrite docs,Done,b,"December 20, 2026 → December 22, 2026",1.5,No,\nThird,Open,,,,No,\n'},
    {name: `Export-x/Team Wiki${id(1)}/Tasks${id(3)}/Fix, quickly${id(4)}.md`, data: '# Fix, quickly\n\nStatus: Open\nTags: a, b\n\nThe row\'s own text.\n'},
    {name: `Export-x/Ideas${id(5)}.csv`, data: 'Name\nReview\n'},
    {name: `Export-x/Ideas${id(5)}/Review${id(6)}.md`, data: '# Review\n\nDecision: defer launch\nMore text.\n'},
    {name: `Export-x/Loose/Note.md`, data: 'No heading here.'},
    {name: '__MACOSX/._junk', data: 'x'},
  ]);
  const B = await start(); apps.push(B.app); const bo = B.client();
  await bo('POST', '/api/signup', {email: 'n@example.test', name: 'Nia', password: pw()});
  const r = await bo('POST', '/api/import?into=shared', new Uint8Array(zip));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const pages = await docs(bo, 'pages'); const by = t => pages.find(d => d.data.title === t);
  const wiki = by('Team Wiki'), onb = by('Onboarding');
  assert.equal(wiki.data.parent, r.json.root); assert.equal(onb.data.parent, wiki.id);
  assert.ok(wiki.data.content.includes(`<mention-page url="https://folio.local/${onb.id}">Onboarding</mention-page>`));
  assert.match(wiki.data.content, /<image source="files\/[A-Za-z0-9_-]{22}">Logo<\/image>/);
  const db = (await docs(bo, 'dbs')).find(d => d.data.title === 'Tasks'); assert.ok(db); assert.equal(db.data.parent, wiki.id);
  assert.ok(wiki.data.content.includes(`<mention-database url="https://folio.local/${db.id}">`));
  const sch = JSON.parse(db.data.sources)[0].schema;
  assert.deepEqual(Object.fromEntries(Object.entries(sch).map(([k, v]) => [k, v.type])), {Name: 'title', Status: 'select', Tags: 'multi_select', Due: 'date', Points: 'number', Done: 'checkbox', Site: 'url'});
  const rows = (await docs(bo, 'rows')).filter(d => d.data.db === db.id).map(d => ({id: d.id, title: d.data.title, ...JSON.parse(d.data.props)}));
  assert.equal(rows.length, 3, 'the complete _all table, not the partial one');
  const fix = rows.find(x => x.title === 'Fix, quickly');
  assert.deepEqual([fix.Tags, fix.Due, fix.Points, fix.Done], [['a', 'b'], {start: '2026-12-18'}, 3, true]);
  assert.deepEqual(rows.find(x => x.title === 'Write docs').Due, {start: '2026-12-20', end: '2026-12-22'});
  const rowPage = pages.find(d => d.id === fix.id);
  assert.equal(rowPage.data.parentType, 'database'); assert.equal(rowPage.data.content, 'The row\'s own text.', 'property lines dropped');
  assert.equal(by('Review').data.content, 'Decision: defer launch\nMore text.', 'text with a colon is not taken for a property line');
  assert.equal(by('Note').data.parent, by('Loose').id, 'a folder without a page gets one');
});

test('quirks of a real Notion export: folders without ids, unflagged names, callouts, parentheses, file columns, linked views', async () => {
  const H = ' 0123456789abcdef0123456789abcdef', h = n => ' ' + String(n).repeat(32).slice(0, 32), q = s => encodeURIComponent(s).replace(/%2F/g, '/').replace(/'/g, '%27');
  const zip = Buffer.from(writeZip([
    {name: `Private & Shared/Home${H}.md`, data: `# Home\n\n<aside>\n💡 Read this **first**.\n\n</aside>\n\n[Plan](${q(`Home/100% Plan${h(1)}.md`)})\n\n[Team](${q(`Home/Team${h(2)}.csv`)})\n\n![shot.png](${q('Home/(1) Notes/shot.png')})\n\n[Long](${q(`Home/Encourage (e g set-up a${h(5)}.md`)})\n`},
    {name: `Private & Shared/Home/100% Plan${h(1)}.md`, data: '# 100% Plan\n\nGo.\n'},
    {name: `Private & Shared/Home/Encourage (e g set-up a${h(5)}.md`, data: '# Encourage (e.g. set-up a hub)\n\nText.\n'},
    {name: `Private & Shared/Home/(1) Notes/shot.png`, data: Buffer.from(PNG)},
    {name: `Private & Shared/Home/Team${h(2)}_all.csv`, data: `Name,CV\nAda,${q('Team/Ada/cv.pdf')}\n` + `"[Bob](https://bob.example)",\n`},
    {name: `Private & Shared/Home/Team/Ada${h(3)}.md`, data: '# Ada\n\nCV: cv.pdf\n\nAbout Ada.\n'},
    {name: `Private & Shared/Home/Team/Ada/cv.pdf`, data: Buffer.from('%PDF-1.4 test')},
    {name: `Private & Shared/Home/Team/Ada/Ada tasks${h(8)}_all.csv`, data: 'Name\nOnboard\n'},
    {name: `Private & Shared/Home/Team View${h(4)}_all.csv`, data: 'Name\nAda\n'},
    {name: `Private & Shared/Home/Team View/Zed${h(6)}.md`, data: '# Zed\n\nOnly in the source table.\n'},
    {name: `Private & Shared/Home/Source${h(7)}_all.csv`, data: 'Name\nZed\n'},
  ]));
  // Notion leaves the UTF-8 flag off: clear it everywhere, as in a real export.
  for (let i = zip.indexOf(Buffer.from([0x50, 0x4b])); i >= 0; i = zip.indexOf(Buffer.from([0x50, 0x4b]), i + 2)) {const sig = zip.readUInt32LE(i); if (sig === 0x04034b50) zip.writeUInt16LE(0, i + 6); if (sig === 0x02014b50) zip.writeUInt16LE(0, i + 8)}
  const B = await start(); apps.push(B.app); const bo = B.client();
  await bo('POST', '/api/signup', {email: 'q@example.test', name: 'Quin', password: pw()});
  const r = await bo('POST', '/api/import?into=shared', new Uint8Array(zip));
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.deepEqual(r.json.skipped, []);
  const pages = await docs(bo, 'pages'); const by = t => pages.find(d => d.data.title === t);
  const home = by('Home'), plan = by('100% Plan');
  assert.ok(plan, 'a % in a file name is not mistaken for an escape'); assert.equal(plan.data.parent, home.id, 'the "Home/" folder belongs to "Home <id>.md"');
  assert.ok(home.data.content.startsWith('<callout icon="💡">\n\tRead this **first**.\n</callout>'), home.data.content);
  assert.match(home.data.content, /<image source="files\/[A-Za-z0-9_-]{22}">shot\.png<\/image>/, 'a folder named "(1) …" in a link');
  assert.ok(home.data.content.includes(`folio.local/${by('Encourage (e.g. set-up a hub)').id}">Long<`), 'a cut-off name with an open parenthesis');
  const dbs = await docs(bo, 'dbs'); const team = dbs.find(d => d.data.title === 'Team');
  assert.equal(JSON.parse(team.data.sources)[0].schema.CV.type, 'files');
  const rows = (await docs(bo, 'rows')).map(d => ({id: d.id, db: d.data.db, title: d.data.title, ...JSON.parse(d.data.props)}));
  const ada = rows.find(x => x.title === 'Ada' && x.db === team.id);
  assert.match(ada.CV, /^\[cv\.pdf\]\(files\/[A-Za-z0-9_-]{22}\)$/, 'file cells are relative to the folder above the table');
  assert.equal(pages.find(d => d.id === ada.id).data.content, 'About Ada.');
  assert.equal(dbs.find(d => d.data.title === 'Ada tasks').data.parent, ada.id, 'a database inside a row\'s page stays inside it');
  assert.ok(rows.some(x => x.title === 'Bob'), 'a linked title stays a plain title');
  const src = dbs.find(d => d.data.title === 'Source'); const zed = rows.find(x => x.title === 'Zed');
  assert.equal(zed.db, src.id, 'a page filed under a linked view joins its row in the source table');
  assert.equal(rows.filter(x => x.title === 'Zed').length, 1);
  assert.equal(pages.find(d => d.id === zed.id).data.content, 'Only in the source table.');
});

test('relations in a Notion export become linked rows, two-way where both sides were exported', async () => {
  const hx = n => String(n).repeat(32).slice(0, 32);
  const P = hx(21), Q = hx(22), A = hx(23), B2 = hx(24), Z = hx(25);
  const enc = s => encodeURIComponent(s).replace(/%2F/g, '/');
  const zip = Buffer.from(writeZip([
    {name: `Ws/Projects ${P}_all.csv`, data: `Name,Tasks,Notes\nApollo,"${'Wire up'} (${enc(`Tasks/Wire up ${A}.md`)}), Test (it) (${enc(`Tasks/Test (it) ${B2}.md`)})",Gone (${enc(`Old/Gone ${hx(26)}.md`)})\nZephyr,,\n`},
    {name: `Ws/Tasks ${Q}_all.csv`, data: `Name,Project,Blocked by\nWire up,Apollo (${enc(`Projects/Apollo ${Z}.md`)}),\nTest (it),Apollo (${enc(`Projects/Apollo ${Z}.md`)}),Wire up (${enc(`Tasks/Wire up ${A}.md`)})\n`},
    {name: `Ws/Projects/Apollo ${Z}.md`, data: '# Apollo\n\nTasks: Wire up, Test (it)\n\nThe moon.'},
    {name: `Ws/Tasks/Wire up ${A}.md`, data: '# Wire up\n\nCables.'},
    {name: `Ws/Tasks/Test (it) ${B2}.md`, data: '# Test (it)\n\nChecks.'},
  ]));
  const C = await start(); apps.push(C.app); const co = C.client();
  await co('POST', '/api/signup', {email: 'r@example.test', name: 'Rel', password: pw()});
  const r = await co('POST', '/api/import?into=shared', new Uint8Array(zip));
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.counts.relations, 3);
  const dbs = await docs(co, 'dbs'); const rows = (await docs(co, 'rows')).map(d => ({id: d.id, ...d.data, props: JSON.parse(d.data.props)}));
  const db = t => dbs.find(d => d.data.title === t); const sch = t => JSON.parse(db(t).data.sources)[0].schema; const row = t => rows.find(x => x.title === t);
  assert.deepEqual(sch('Projects').Tasks, {type: 'relation', target: db('Tasks').id, twoWay: 'Project'});
  assert.deepEqual(sch('Tasks').Project, {type: 'relation', target: db('Projects').id, twoWay: 'Tasks'});
  assert.deepEqual(sch('Tasks')['Blocked by'], {type: 'relation', target: db('Tasks').id}, 'a one-way relation to its own table');
  assert.deepEqual(sch('Projects').Notes, {type: 'text'}, 'a column whose pages are not in the export keeps its titles as text');
  assert.deepEqual(row('Apollo').props.Tasks, [row('Wire up').id, row('Test (it)').id], 'a title with parentheses still resolves');
  assert.deepEqual(row('Zephyr').props.Tasks, []);
  assert.deepEqual(row('Wire up').props.Project, [row('Apollo').id]);
  assert.deepEqual(row('Test (it)').props['Blocked by'], [row('Wire up').id]);
  assert.equal(row('Apollo').props.Notes, 'Gone', 'only the title is kept, not the path');
  assert.equal(rows.filter(x => x.title === 'Apollo').length, 1, 'the row page joins its row');
});

test('zip safety: climbing names, bombs, encryption and damage are refused', () => {
  const evil = Buffer.from(writeZip([{name: 'aa/evil.txt', data: 'x'}]));
  for (let i = evil.indexOf('aa/evil'); i >= 0; i = evil.indexOf('aa/evil', i + 1)) evil.write('..', i);
  assert.throws(() => readZip(evil), /unsafe file name/);
  const bomb = writeZip([{name: 'zeros.bin', data: Buffer.alloc(4 * 1048576)}]);
  assert.ok(bomb.length < 20000, 'compresses well');
  assert.throws(() => readZip(bomb, {maxTotal: 1048576}), /expands to more than/);
  const [big] = readZip(bomb, {maxFile: 1048576}); assert.ok(big.tooLarge); assert.throws(() => big.data, /larger than 1 MB/);
  const many = writeZip(Array.from({length: 30}, (_, i) => ({name: `f${i}.md`, data: 'x'})));
  assert.throws(() => readZip(many, {maxEntries: 10}), /more than 10 files/);
  const enc = Buffer.from(writeZip([{name: 'a.md', data: 'x'}])); const c = enc.indexOf(Buffer.from([0x50, 0x4b, 1, 2])); enc.writeUInt16LE(0x0801, c + 8);
  assert.throws(() => readZip(enc), /Encrypted/);
  const dmg = Buffer.from(writeZip([{name: 'a.md', data: 'hello world, hello world, hello world, hello world, hello world, hello!'}])); dmg[40] ^= 0xff;
  assert.throws(() => readZip(dmg).map(e => e.data), /damaged|Could not unpack/);
  const noFlag = Buffer.from(writeZip([{name: 'ok/’ü.md', data: 'x'}])); for (let i = noFlag.indexOf(Buffer.from([0x50, 0x4b])); i >= 0; i = noFlag.indexOf(Buffer.from([0x50, 0x4b]), i + 2)) {const sig = noFlag.readUInt32LE(i); if (sig === 0x04034b50) noFlag.writeUInt16LE(0, i + 6); if (sig === 0x02014b50) noFlag.writeUInt16LE(0, i + 8)}
  assert.equal(readZip(noFlag)[0].name, 'ok/’ü.md', 'UTF-8 names without the flag, as Notion writes them');
  assert.deepEqual(readZip(writeZip([{name: 'ok/ü.md', data: 'ü'}])).map(e => [e.name, e.data.toString()]), [['ok/ü.md', 'ü']]);
});
