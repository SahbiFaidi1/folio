// What integrations may see and change: the shared pages, databases and rows only.
// Private sections live in other collections and are never read or written here. An imported page, database or row
// that someone moved into their private section leaves a marker in the shared space; the imported copy is then left out too.
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {sharingFor} from '../sharing.js';
import {embeddedRows} from '../embedded-rows.js';

const parse = (v, dflt) => {if (typeof v !== 'string') return v ?? dflt; try {return JSON.parse(v)} catch {return dflt}};
export const newDocId = () => randomBytes(16).toString('hex');

export function makeWorkspace(store, seedDir, publish) {
  let seed;
  const load = name => {const f = path.join(seedDir, 'data', name); try {return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : []} catch {return []}};
  const seeded = () => seed || (seed = {dbs: new Map(load('dbs.json').map(d => [d.id, d])), pages: new Map(load('pages.json').map(p => [p.id, p]))});
  const stored = col => new Map(store.list(col).map(d => [d.id, d.data]).filter(([, d]) => !d.moved));
  const moved = col => store.movedIds(col);
  const sharing = sharingFor(store, seedDir);
  const visible = (col, id) => sharing.canRead(null, col, id);
  const project = (col, id, data) => sharing.project(null, col, id, data);
  const missing = () => Object.assign(new Error('Not found.'), {status: 404});

  function database(id) {
    const s = seeded().dbs.get(id), o = store.get('dbs', id);
    if ((!s && !o) || o?.moved || o?.deleted || !visible('dbs', id)) return null;
    const sources = (o && parse(o.sources, null)) || s?.sources || [];
    return project('dbs', id, {id, title: o?.title ?? s?.title ?? '', icon: o?.icon ?? s?.icon ?? null, parent: o && 'parent' in o ? o.parent : s?.parent || null, sources: sources.map(x => ({name: x.name, schema: x.schema || {}, views: x.views || []}))});
  }
  function databases() {
    const ids = new Set([...seeded().dbs.keys(), ...stored('dbs').keys()]);
    return [...ids].map(database).filter(Boolean);
  }
  function rows(dbId, src = 0) {
    if (!database(dbId)) return [];
    const out = new Map(); const gone = moved('rows');
    for (const r of seeded().dbs.get(dbId)?.sources?.[src]?.rows || []) if (!gone.has(r.id)) out.set(r.id, {id: r.id, db: dbId, src, title: r.title || '', props: r.props || {}, deleted: false});
    for (const r of embeddedRows(dbId,store.get('dbs',dbId))) if ((r.src | 0) === src && !gone.has(r.id)) out.set(r.id,r);
    for (const [id, o] of stored('rows')) {
      const base = out.get(id);
      if ((o.db ?? base?.db) !== dbId || ((o.src ?? base?.src) | 0) !== src) {out.delete(id); continue}
      out.set(id, {id, db: dbId, src, title: o.title ?? base?.title ?? '', props: {...(base?.props || {}), ...parse(o.props, {})}, deleted: !!o.deleted, ext: o.ext || null, updatedAt: o.updatedAt || null});
    }
    return [...out.values()].filter(r => !r.deleted && visible('rows', r.id)).map(r => project('rows', r.id, r)).filter(Boolean);
  }
  function row(id) {const o = store.get('rows', id); return o && !o.moved && visible('rows', id) ? {id, db: o.db, src: o.src | 0, title: o.title || '', props: parse(o.props, {}), deleted: !!o.deleted, ext: o.ext || null} : null}
  // Check again at the write: a body read, calendar download or webhook can outlive its access.
  function writable(col,id,data) {if (!visible(col,id) || !sharing.canRead(null,col,id,data)) throw missing()}
  function putRow(id, {db, src = 0, title, props, deleted = false, ext = null, order}, by) {
    const data = {db, src, title: String(title || '').slice(0, 500), icon: null, props: JSON.stringify(props || {}), deleted: !!deleted, order: order ?? Date.now(), updatedAt: Date.now(), by, ...(ext ? {ext} : {})};
    writable('rows',id,data); store.put('rows', id, data, by); publish('rows', id, data, {quiet: true}); return id;
  }
  function putDb(id, {title, icon, parent, schema, views}, by) {
    const data = {title, icon, parent: parent || null, inline: false, deleted: false, sources: JSON.stringify([{name: 'Main', schema, views}]), updatedAt: Date.now(), by};
    writable('dbs',id,data); store.put('dbs', id, data, by); publish('dbs', id, data, {quiet: true}); return id;
  }
  function pages() {
    const gone = moved('pages');
    const out = new Map([...seeded().pages].filter(([id]) => !gone.has(id)).map(([id, p]) => [id, {id, title: p.title || '', icon: p.icon || null, parent: p.parent || null, content: p.content || ''}]));
    for (const [id, o] of stored('pages')) {if (o.deleted) {out.delete(id); continue} const b = out.get(id) || {}; out.set(id, {id, title: o.title ?? b.title ?? '', icon: o.icon ?? b.icon ?? null, parent: 'parent' in o ? o.parent : b.parent ?? null, content: o.content ?? b.content ?? '', updatedAt: o.updatedAt || null})}
    return [...out.values()].map(p => project('pages',p.id,p)).filter(Boolean);
  }
  function putPage(id, {title, content, icon, parent}, by) {
    const data = {title: String(title || '').slice(0, 500), icon: icon || null, cover: null, parent: parent || null, parentType: parent ? 'page' : null, content: String(content || ''), deleted: false, prev: '[]', updatedAt: Date.now(), by};
    writable('pages',id,data); store.put('pages', id, data, by); publish('pages', id, data, {quiet: true}); return id;
  }
  return {database, databases, rows, row, putRow, putDb, pages, putPage, project};
}
