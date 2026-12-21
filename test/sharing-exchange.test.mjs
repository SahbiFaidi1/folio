import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openStore} from '../server/store.js';
import {sharingFor} from '../server/sharing.js';
import {makeFiles} from '../server/files.js';
import {exportZip, importZip} from '../server/exchange.js';
import {readZip} from '../server/zip.js';

const author = {id: 'author', name: 'Author', role: 'member'};
const chosen = {id: 'chosen', name: 'Reader', role: 'viewer'};
const owner = {id: 'other', name: 'Owner', role: 'owner'};
const hidden = 'selected-root', child = 'selected-child', db = 'selected-db', row = 'selected-row';
const parent = 'open-parent';
function workspace(t, pages = [], dbs = []) {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'acl-exchange-')), seedDir = path.join(dataDir, 'seed');
  mkdirSync(path.join(seedDir, 'data'), {recursive: true});
  writeFileSync(path.join(seedDir, 'data/pages.json'), JSON.stringify(pages));
  writeFileSync(path.join(seedDir, 'data/dbs.json'), JSON.stringify(dbs));
  const store = openStore(dataDir), files = makeFiles(store, dataDir, {}, seedDir);
  t.after(() => {store.close(); rmSync(dataDir, {recursive: true, force: true})});
  return {dataDir, seedDir, store, files, sharing: sharingFor(store, seedDir)};
}
const entries = zip => Object.fromEntries(readZip(zip).map(e => [e.name, e.data]));
const raw = (e, name) => JSON.parse(e['data/' + name + '.json']);

test('an export checks selected ancestry across seed and stored pages, row pages, rows, comments and files', t => {
  const w = workspace(t, [
    {id: parent, title: 'Open index', content: `Open text\n<page url="/${hidden}">sealed-link-label</page>\n<mention-database url="collection://${db}">sealed-table-link</mention-database>`},
    {id: hidden, parent, title: 'sealed-root'}, {id: child, parent: hidden, title: 'sealed-child', content: 'sealed-seed-text'},
    {id: row, parent: db, parentType: 'database', title: 'sealed-row', content: 'sealed-row-text'},
  ], [{id: db, title: 'sealed-table', parent: child, sources: [{name: 'Records', schema: {Note: {type: 'text'}}, rows: [{id: row, title: 'sealed-row', props: {Note: 'sealed-value'}}]}]}]);
  const put = (col, id, data) => w.store.put(col, id, data, author.id);
  put('comments', 'entry', {page: row, text: 'sealed-comment'});
  put('comments', 'reply', {page: parent, root: 'entry', text: 'sealed-reply'});
  const file = w.files.add(author, 'sealed-file.bin', Buffer.from('sealed-bytes'), false);
  put('pages', child, {content: `sealed-overlay-text\n<file source="${file.url}">sealed-file</file>`});
  w.sharing.setMembers(hidden, author.id, [chosen.id]);

  for (const denied of [owner, {id: 'outsider', name: 'Member', role: 'member'}]) {
    const e = entries(exportZip({...w, user: denied}).zip);
    assert.deepEqual(raw(e, 'pages').map(p => p.id), [parent]);
    assert.deepEqual(raw(e, 'dbs'), []); assert.deepEqual(raw(e, 'comments'), []);
    assert.equal(raw(e, 'pages')[0].content.trim(), 'Open text');
    for (const [name, data] of Object.entries(e)) assert.doesNotMatch(name + data.toString(), /sealed-|selected-(root|child|db|row)/, name);
  }

  for (const reader of [author, chosen]) {
    const e = entries(exportZip({...w, user: reader}).zip);
    const pages = raw(e, 'pages'), dbs = raw(e, 'dbs'), comments = raw(e, 'comments');
    assert.equal(pages.length, 4); assert.equal(pages.find(p => p.id === parent).private, false);
    assert.ok(pages.filter(p => p.id !== parent).every(p => p.private));
    assert.equal(dbs.length, 1); assert.equal(dbs[0].private, true); assert.equal(dbs[0].sources[0].rows[0].private, true);
    assert.deepEqual(comments.map(c => c.private), [true, true]);
    const [attachment] = JSON.parse(e['folio-export.json']).files;
    assert.equal(attachment.private, true); assert.equal(e[attachment.path].toString(), 'sealed-bytes');
  }

  const dest = workspace(t), archive = exportZip({...w, user: chosen}).zip;
  importZip({...dest, user: author, bytes: archive, into: 'shared', publish() {}});
  const col = `data/users/${author.id}/lists/`;
  const openPages = dest.store.list('pages');
  assert.ok(openPages.some(p => p.data.title === 'Open index'));
  assert.doesNotMatch(JSON.stringify(openPages), /sealed-|selected-/);
  assert.deepEqual(dest.store.list('dbs'), []); assert.deepEqual(dest.store.list('rows'), []);
  const privatePages = dest.store.list(col + 'pages'), privateDb = dest.store.list(col + 'dbs')[0], privateRow = dest.store.list(col + 'rows')[0];
  const privateChild = privatePages.find(p => p.data.title === 'sealed-child');
  assert.equal(privateChild.data.parent, privatePages.find(p => p.data.title === 'sealed-root').id);
  assert.equal(privateDb.data.parent, privateChild.id); assert.equal(privateRow.data.db, privateDb.id);
  assert.equal(privatePages.find(p => p.id === privateRow.id).data.content, 'sealed-row-text');
  const imported = privateChild.data.content.match(/files\/([\w-]{22})/)[1]; assert.notEqual(imported, file.id);
  assert.equal(dest.files.mayRead(author, dest.files.get(imported)), true);
  assert.equal(dest.files.mayRead(owner, dest.files.get(imported)), false);

  w.sharing.setMembers(hidden, author.id, []);
  assert.deepEqual(raw(entries(exportZip({...w, user: chosen}).zip), 'pages').map(p => p.id), [parent]);
});
