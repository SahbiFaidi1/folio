// Export and import.
// Export: one zip with everything a person may read (the shared workspace plus their own private section, never
// anyone else's), in two forms: data/ (Folio's own format, also usable as a seed folder, for a lossless move) and
// readable/ (Markdown pages and CSV tables for any other tool). Uploaded files the person may open are included.
// Import: a Folio export, or any zip of Markdown and CSV files (Notion's "Markdown & CSV" export included).
// Imported items get new ids, land under one new "Imported" page, and are never made more visible than they were:
// anything private in the archive stays private to the person importing.
import {randomBytes} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {readZip, writeZip} from './zip.js';
import {sharingFor} from './sharing.js';
import {embeddedRows} from './embedded-rows.js';

const COLS = ['pages', 'dbs', 'rows', 'comments', 'library'];
const parse = (v, dflt) => {if (typeof v !== 'string') return v ?? dflt; try {return JSON.parse(v)} catch {return dflt}};
const newId = () => randomBytes(16).toString('hex');
const FILE_REF = /files\/([A-Za-z0-9_-]{22})/g;
const PALETTE = ['gray', 'blue', 'green', 'yellow', 'orange', 'red', 'purple', 'pink', 'brown'];
const fail = msg => {throw Object.assign(new Error(msg), {status: 400})};

/* ---------------- reading what a person may see ---------------- */
function gather({store, seedDir, user}) {
  const load = n => {const f = path.join(seedDir, 'data', n); try {return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : []} catch {return []}};
  const sharing = sharingFor(store, seedDir);
  const maps = () => Object.fromEntries(COLS.map(c => [c, new Map()]));
  const out = maps();
  const source = s => ({name: s.name || 'Main', schema: s.schema || {}, views: s.views || []});
  const places = ['', `data/users/${user.id}/lists/`, ...(user.role === 'owner' ? ['owner'] : [])];
  for (const prefix of places) {
    const scope = maps(), {pages, dbs, rows, comments, library} = scope;
    if (!prefix) {
      for (const {prev, by, ...p} of load('pages.json')) pages.set(p.id, p);
      for (const d of load('dbs.json')) {
        dbs.set(d.id, {id: d.id, title: d.title || '', icon: d.icon || null, parent: d.parent || null, inline: !!d.inline, sources: (d.sources || []).map(source)});
        (d.sources || []).forEach((s, src) => (s.rows || []).forEach((r, i) => rows.set(r.id, {id: r.id, db: d.id, src, title: r.title || '', icon: r.icon || null, props: r.props || {}, order: i})));
      }
    }
    for (const {id, data: o} of store.list(prefix + 'pages')) {
      if (o.moved || o.deleted) {pages.delete(id); continue}
      const {prev, by, ...rest} = o; pages.set(id, {...pages.get(id), ...rest, id});
    }
    for (const {id, data: o} of store.list(prefix + 'dbs')) {
      if (o.moved || o.deleted) {dbs.delete(id); continue}
      const base = dbs.get(id) || {sources: []}; const src = parse(o.sources, null);
      for (const r of embeddedRows(id,o)) rows.set(r.id,r);
      dbs.set(id, {id, title: o.title ?? base.title ?? '', icon: o.icon ?? base.icon ?? null, parent: 'parent' in o ? o.parent : base.parent || null, inline: o.inline ?? base.inline ?? false,
        sources: (Array.isArray(src) && src.length ? src : base.sources).map(source)});
    }
    for (const {id, data: o} of store.list(prefix + 'rows')) {
      if (o.moved || o.deleted) {rows.delete(id); continue}
      const base = rows.get(id) || {};
      rows.set(id, {id, db: o.db ?? base.db, src: (o.src ?? base.src ?? 0) | 0, title: o.title ?? base.title ?? '', icon: o.icon ?? base.icon ?? null, props: {...(base.props || {}), ...parse(o.props, {})}, order: o.order ?? base.order ?? 0});
    }
    for (const {id, data: o} of store.list(prefix + 'comments')) if (!o.deleted && !o.moved) comments.set(id, {id, page: o.page, root: o.root || null, quote: o.quote || '', text: o.text || '', name: o.name || '', at: o.at || null, resolved: !!o.resolved});
    for (const {id, data: o} of store.list(prefix + 'library')) if (!o.deleted && !o.moved) library.set(id, {...o, id});
    // Authorize the merged seed + overlay, before it can enter any zip entry. An allowed copy of
    // selected material must stay private on import; shared records must not carry protected link labels.
    for (const c of COLS) for (const [id, data] of scope[c]) {
      const col = prefix + c;
      if (!sharing.canRead(user, col, id)) continue;
      const priv = !!prefix || sharing.restricted(col, id);
      const visible = sharing.project(priv ? user : null, col, id, data);
      if (visible) out[c].set(id, {...visible, private: priv});
    }
  }
  for (const [id, r] of out.rows) if (!out.dbs.has(r.db)) out.rows.delete(id);
  return {...out, comments: [...out.comments.values()], library: [...out.library.values()]};
}

/* ---------------- readable copy: Markdown and CSV ---------------- */
const safeName = s => (String(s || '').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Untitled').replace(/^\.+/, '_');
function csvCell(v) {
  let s = v == null ? '' : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? (v.start ? v.start + (v.end ? ' → ' + v.end : '') : JSON.stringify(v)) : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;   // a spreadsheet must never run a cell as a formula
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function readable(w, fileNames) {
  const out = []; const where = new Map();   // id -> path without extension
  const kids = new Map(); const add = (p, id) => {if (!kids.has(p)) kids.set(p, []); kids.get(p).push(id)};
  const rowIds = new Set(w.rows.keys());
  for (const [id, p] of w.pages) if (!rowIds.has(id)) add(w.pages.has(p.parent) || w.dbs.has(p.parent) ? p.parent : null, id);
  for (const [id, d] of w.dbs) add(w.pages.has(d.parent) ? d.parent : null, id);
  const used = new Set(); const uniq = p => {let q = p, n = 2; while (used.has(q.toLowerCase())) q = `${p} (${n++})`; used.add(q.toLowerCase()); return q};
  const place = (parent, dir, seen = new Set()) => {
    for (const id of kids.get(parent) || []) {
      if (seen.has(id)) continue; seen.add(id);
      const it = w.pages.get(id) || w.dbs.get(id); const p = uniq(`${dir}${safeName(it.title)}`); where.set(id, p);
      place(id, p + '/', seen);
      if (w.dbs.has(id)) for (const r of [...w.rows.values()].filter(r => r.db === id)) if (w.pages.get(r.id)?.content?.trim()) where.set(r.id, uniq(`${p}/${safeName(r.title)}`));
    }
  };
  place(null, 'readable/');
  const rel = (from, to) => {const a = from.split('/').slice(0, -1), b = to.split('/'); let i = 0; while (i < a.length && a[i] === b[i]) i++; return [...a.slice(i).map(() => '..'), ...b.slice(i)].map(encodeURIComponent).join('/')};
  const idIn = u => (String(u).match(/([0-9a-f]{32}|[A-Za-z0-9_-]{8,80})$/) || [])[1];
  const md = (text, me) => String(text || '')
    .replace(/<empty-block\s*\/>/g, '')
    .replace(/<(page|database|mention-page|mention-database)\s+url="([^"]*)"[^>]*?(?:\/>|>([\s\S]*?)<\/\1>)/g, (_, k, u, t) => {
      const id = idIn(u); const to = where.get(id); const label = (t || '').replace(/<[^>]+>/g, '').trim() || (w.pages.get(id) || w.dbs.get(id))?.title || 'Untitled';
      return to ? `[${label}](${rel(me, to + (w.dbs.has(id) ? '.csv' : '.md'))})` : label;
    })
    .replace(/<mention-user[^>]*?(?:\/>|>([\s\S]*?)<\/mention-user>)/g, (_, t) => '@' + (t || 'someone'))
    .replace(/<mention-date\s+([^>]*?)\/?>(?:<\/mention-date>)?/g, (_, a) => (a.match(/start="([^"]*)"/) || [])[1] || '')
    .replace(/<(image|file|pdf|video|audio)\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g, (m, k, a, t) => {
      const u = (a.match(/(?:source|url)="([^"]*)"/) || [])[1] || ''; const f = u.match(/^files\/([A-Za-z0-9_-]{22})$/); const label = (t || '').replace(/<[^>]+>/g, '').trim() || k;
      if (f && fileNames.has(f[1])) return `${k === 'image' ? '!' : ''}[${label}](${rel(me, 'files/' + fileNames.get(f[1]))})`;
      return u.startsWith('https://') ? `[${label}](${u})` : label;
    })
    .replace(/<callout[^>]*icon="([^"]*)"[^>]*>/g, '> $1').replace(/<\/?(callout|columns|column|toggle|details|summary|synced_block)[^>]*>/g, '')
    .replace(/<[a-z_-]+(\s[^>]*)?\/>/g, '').replace(/\s*\{color="[a-z_]+"\}\s*$/gm, '').replace(/^\t+/gm, m => '  '.repeat(m.length));
  for (const [id, p] of w.pages) {const to = where.get(id); if (to) out.push({name: to + '.md', data: `# ${p.title || 'Untitled'}\n\n${md(p.content, to + '.md')}\n`})}
  for (const [id, d] of w.dbs) {
    const to = where.get(id); if (!to) continue;
    d.sources.forEach((s, src) => {
      const cols = Object.entries(s.schema).filter(([, x]) => x.type !== 'title').map(([n]) => n);
      const lines = [['Title', ...cols].map(csvCell).join(',')];
      for (const r of [...w.rows.values()].filter(r => r.db === id && r.src === src).sort((a, b) => a.order - b.order)) lines.push([r.title, ...cols.map(c => r.props?.[c])].map(csvCell).join(','));
      out.push({name: `${to}${d.sources.length > 1 ? ' - ' + safeName(s.name) : ''}.csv`, data: '\ufeff' + lines.join('\r\n') + '\r\n'});
    });
  }
  return out;
}

/* ---------------- export ---------------- */
export function exportZip({store, files, dataDir, seedDir, user, name = 'Folio', now = new Date()}) {
  const w = gather({store, seedDir, user});
  const referenced = new Map();
  for (const item of [...w.pages.values(), ...w.dbs.values(), ...w.rows.values(), ...w.comments, ...w.library]) {
    for (const [, id] of JSON.stringify(item).matchAll(FILE_REF)) referenced.set(id, referenced.get(id) || item.private);
  }
  const fileList = []; const fileNames = new Map();
  for (const [id, privateRef] of referenced) {
    const f = files.get(id); if (!files.mayRead(user, f)) continue;
    const disk = path.join(dataDir, 'files', id); if (!existsSync(disk)) continue;
    const fname = `${id}-${safeName(f.name)}`; fileNames.set(id, fname);
    fileList.push({entry: {name: 'files/' + fname, data: readFileSync(disk)}, meta: {id, name: f.name, type: f.type, private: !!privateRef || files.isRestricted(f), path: 'files/' + fname}});
  }
  const dbsOut = [...w.dbs.values()].map(d => ({...d, sources: d.sources.map((s, src) => ({...s, rows: [...w.rows.values()].filter(r => r.db === d.id && r.src === src).sort((a, b) => a.order - b.order).map(({id, title, icon, props, private: p}) => ({id, title, icon, props, private: p}))}))}));
  const manifest = {format: 'folio-export', version: 1, workspace: name, exportedAt: now.toISOString(), exportedBy: user.name,
    counts: {pages: w.pages.size, databases: w.dbs.size, rows: w.rows.size, comments: w.comments.length, files: fileList.length}, files: fileList.map(f => f.meta),
    notes: 'Use import to restore data/; selected and private content stays private to the importer. readable/ is a copy for other tools. Version history is not included.'};
  const entries = [
    {name: 'folio-export.json', data: JSON.stringify(manifest, null, 1)},
    {name: 'data/pages.json', data: JSON.stringify([...w.pages.values()])},
    {name: 'data/dbs.json', data: JSON.stringify(dbsOut)},
    {name: 'data/comments.json', data: JSON.stringify(w.comments)},
    {name: 'data/library.json', data: JSON.stringify(w.library)},
    {name: 'README.txt', data: `Folio export of "${name}", ${now.toISOString().slice(0, 10)}, made by ${user.name}.\r\n\r\nIt holds only content ${user.name} could read at export. Selected and private items stay private when imported.\r\n\r\nreadable/  Markdown pages and CSV tables, for any other tool.\r\ndata/      Folio's own format. Import this zip into Folio (Settings > Export and import) to move without losing anything.\r\nfiles/     Uploaded files.\r\n\r\nNot included: version history. Comments are in data/comments.json but are not imported again.\r\n`},
    ...readable(w, fileNames), ...fileList.map(f => f.entry),
  ];
  return {zip: writeZip(entries), counts: manifest.counts};
}

/* ---------------- import: shared machinery ---------------- */
function makeWriter({store, files, user, publish, into, title, now}) {
  const col = (c, priv) => priv ? `data/users/${user.id}/lists/${c}` : c;
  const roots = {}; const counts = {pages: 0, databases: 0, rows: 0, files: 0, private: 0};
  const put = (c, priv, id, data) => {const p = col(c, priv); store.put(p, id, data, user.id); publish(p, id, data)};
  const page = (id, priv, {title: t, icon = null, cover = null, parent, parentType = 'page', content = '', extra = {}}) => {
    put('pages', priv, id, {title: String(t || '').slice(0, 500), icon, cover, parent: parent || null, parentType: parent ? parentType : null, content: String(content || ''), deleted: false, prev: '[]', ...extra, updatedAt: Date.now(), by: user.id});
    if (parentType !== 'database') {counts.pages++; if (priv) counts.private++}
  };
  const root = priv => roots[priv] || (roots[priv] = (() => {const id = newId(); page(id, priv, {title: `${title} (${now.toISOString().slice(0, 10)})${priv && into === 'shared' ? ' – private' : ''}`, icon: '📥', parent: null, content: priv && into === 'shared' ? 'These pages were private where they came from, so they stay private to you.' : ''}); counts.pages--; if (priv) counts.private--; return id})());
  const db = (id, priv, {title: t, icon = null, parent, inline = false, sources}) => {put('dbs', priv, id, {title: String(t || '').slice(0, 500), icon, parent, inline, deleted: false, sources: JSON.stringify(sources), updatedAt: Date.now(), by: user.id}); counts.databases++; if (priv) counts.private++};
  const row = (id, priv, {db: d, src = 0, title: t, icon = null, props, order}) => {put('rows', priv, id, {db: d, src, title: String(t || '').slice(0, 500), icon, props: JSON.stringify(props || {}), deleted: false, order, updatedAt: Date.now(), by: user.id}); counts.rows++};
  const upload = (name, bytes, priv) => {const r = files.add(user, name, bytes, priv); counts.files++; return r.id};
  return {page, db, row, root, upload, counts};
}

/* ---------------- import a Folio export ---------------- */
function importFolio(entries, ctx) {
  const get = n => {const e = entries.find(x => x.name === n || x.name.endsWith('/' + n)); return e ? parse(e.data.toString('utf8'), null) : null};
  const manifest = get('folio-export.json'); const pages = get('data/pages.json') || [], dbs = get('data/dbs.json') || [];
  if (!Array.isArray(pages) || !Array.isArray(dbs)) fail('The export is damaged: data/pages.json or data/dbs.json cannot be read.');
  const W = ctx.writer; const into = ctx.into;
  const ids = new Map(); const remember = id => {if (typeof id === 'string' && id && !ids.has(id)) ids.set(id, newId())};
  pages.forEach(p => remember(p.id)); dbs.forEach(d => {remember(d.id); (d.sources || []).forEach(s => (s.rows || []).forEach(r => remember(r.id)))});
  // Files: uploaded again with new ids. A file that was private stays private.
  const fileMap = new Map(); const byPath = new Map(entries.map(e => [e.name.replace(/^[^/]+\/(?=files\/)/, ''), e]));
  for (const f of manifest?.files || []) {
    const e = byPath.get(f.path); if (!e || !/^[A-Za-z0-9_-]{22}$/.test(f.id || '')) continue;
    try {fileMap.set(f.id, W.upload(f.name, e.data, into === 'private' || !!f.private))} catch (x) {ctx.skipped.push(`${f.name}: ${x.message}`)}
  }
  const longIds = [...ids.keys()].filter(id => id.length >= 8).sort((a, b) => b.length - a.length);
  const idRe = longIds.length ? new RegExp(`(?<![A-Za-z0-9_-])(${longIds.map(s => s.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')).join('|')})(?![A-Za-z0-9_-])`, 'g') : null;
  const remap = s => {let t = String(s ?? ''); if (idRe) t = t.replace(idRe, m => ids.get(m)); return t.replace(FILE_REF, (m, f) => fileMap.has(f) ? 'files/' + fileMap.get(f) : m)};
  const remapJ = v => JSON.parse(remap(JSON.stringify(v ?? null)));
  // Keep the tightest placement across both representations of a row and through all descendants,
  // even if an older archive marked only the root. Do not reuse member ids in another workspace.
  const loc = new Map(), children = new Map(), rowOf = new Map();
  const place = (it, parent) => {
    loc.set(it.id, loc.get(it.id) || into === 'private' || !!it.private);
    if (parent) {if (!children.has(parent)) children.set(parent, []); children.get(parent).push(it.id)}
  };
  pages.forEach(p => place(p, p.parent));
  for (const d of dbs) {place(d, d.parent); for (const s of d.sources || []) for (const r of s.rows || []) {rowOf.set(r.id, d); place(r, d.id)}}
  const todo = [...loc.keys()].filter(id => loc.get(id));
  while (todo.length) for (const child of children.get(todo.pop()) || []) if (!loc.get(child)) {loc.set(child, true); todo.push(child)}
  // A parent is kept only if it came along and sits in the same place; otherwise the item goes under the import page.
  const parentFor = (it, priv) => {const p = it.parent; return p && ids.has(p) && loc.get(p) === priv && p !== it.id ? ids.get(p) : W.root(priv)};
  for (const d of dbs) {
    const priv = loc.get(d.id); const parent = parentFor(d, priv); const kept = d.parent && ids.get(d.parent) === parent;
    W.db(ids.get(d.id), priv, {title: d.title, icon: d.icon, parent, inline: kept && !!d.inline, sources: (d.sources || []).map(s => ({name: s.name || 'Main', schema: s.schema || {}, views: s.views || []}))});
    (d.sources || []).forEach((s, src) => (s.rows || []).forEach((r, i) => W.row(ids.get(r.id), loc.get(r.id), {db: ids.get(d.id), src, title: r.title, icon: r.icon, props: remapJ(r.props || {}), order: i})));
  }
  for (const p of pages) {
    const priv = loc.get(p.id); const isRow = rowOf.has(p.id);
    const parent = isRow ? ids.get(rowOf.get(p.id).id) : parentFor(p, priv);
    const extra = {}; for (const k of ['space', 'order', 'full', 'font', 'small']) if (p[k] != null) extra[k] = k === 'font' ? remap(p[k]) : p[k];
    if (extra.space && parent !== (p.parent && ids.get(p.parent))) delete extra.space;
    W.page(ids.get(p.id), priv, {title: p.title, icon: p.icon, cover: p.cover ? remap(p.cover) : null, parent, parentType: isRow ? 'database' : (p.parentType === 'database' && parent !== W.root(priv) ? 'database' : 'page'), content: remap(p.content), extra});
  }
  return {source: 'Folio export' + (manifest?.workspace ? ` of "${String(manifest.workspace).slice(0, 60)}"` : '')};
}

/* ---------------- import Markdown and CSV (Notion's export and others) ---------------- */
export function parseCsv(text) {
  const s = String(text).replace(/^\ufeff/, ''); const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {if (c === '"') {if (s[i + 1] === '"') {cell += '"'; i++} else q = false} else cell += c}
    else if (c === '"' && cell === '') q = true;
    else if (c === ',') {row.push(cell); cell = ''}
    else if (c === '\n' || c === '\r') {if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''}
    else cell += c;
  }
  if (cell !== '' || row.length) {row.push(cell); rows.push(row)}
  return rows.filter(r => r.some(x => x.trim() !== ''));
}
const NOTION_ID = /\s+[0-9a-f]{32}$/i;
const baseOf = n => n.split('/').pop().replace(/\.(md|markdown|csv|txt)$/i, '');
const plainTitle = t => String(t || '').replace(/\[([^\]]*)\]\([^)\s]*\)/g, '$1').trim();   // a title that is a link keeps its words
const nice = n => baseOf(n).replace(/_all$/, '').replace(NOTION_ID, '').trim() || 'Untitled';
function isoDate(s) {
  const t = String(s).trim(); if (!t) return null;
  if (/^\d{4}-\d\d-\d\d(T[\d:.]+Z?)?$/.test(t)) return t.length > 10 ? t.slice(0, 16) : t;
  if (!/\d{4}/.test(t) || !/[a-z]{3}|\d{1,2}\/\d{1,2}\//i.test(t)) return null;
  const ms = Date.parse(t.replace(/\s*\(.*\)$/, '')); if (Number.isNaN(ms)) return null;
  const d = new Date(ms); const pad = n => String(n).padStart(2, '0'); const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return /\d{1,2}:\d\d/.test(t) ? `${day}T${pad(d.getHours())}:${pad(d.getMinutes())}` : day;
}
export function inferSchema(header, body) {
  const schema = {[header[0] || 'Name']: {type: 'title'}}; const kinds = [];
  header.slice(1).forEach((h, i) => {
    const vals = body.map(r => (r[i + 1] ?? '').trim()).filter(Boolean); let type = 'text', options;
    const name = String(h || `Column ${i + 2}`).trim().slice(0, 100) || `Column ${i + 2}`;
    if (!vals.length) type = 'text';
    else if (vals.every(v => /^(yes|no|true|false)$/i.test(v))) type = 'checkbox';
    else if (vals.every(v => /^-?\d+(\.\d+)?%?$/.test(v.replace(/[, ](?=\d{3}\b)/g, '')))) type = 'number';
    else if (vals.every(v => v.split(/\s+→\s+/).every(isoDate))) type = 'date';
    else if (vals.every(v => /^https?:\/\/\S+$/.test(v))) type = 'url';
    else if (vals.every(v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))) type = 'email';
    else {
      const multi = vals.some(v => v.includes(', ')); const tokens = multi ? vals.flatMap(v => v.split(/,\s+/)) : vals; const distinct = [...new Set(tokens)];
      if (distinct.length <= 30 && distinct.every(t => t.length <= 60) && (distinct.length <= Math.max(3, vals.length / 2) || multi)) {type = multi ? 'multi_select' : 'select'; options = distinct.map((n, k) => ({name: n, color: PALETTE[k % PALETTE.length]}))}
    }
    let key = name, n = 2; while (schema[key]) key = `${name} (${n++})`;
    schema[key] = options ? {type, options} : {type}; kinds.push([key, type]);
  });
  const value = (type, v) => {
    v = (v ?? '').trim(); if (!v) return type === 'multi_select' ? [] : type === 'checkbox' ? false : null;
    if (type === 'checkbox') return /^(yes|true)$/i.test(v);
    if (type === 'number') {const n = Number(v.replace(/[, ](?=\d{3}\b)/g, '').replace('%', '')); return Number.isFinite(n) ? n : null}
    if (type === 'date') {const [a, b] = v.split(/\s+→\s+/).map(isoDate); return a ? (b ? {start: a, end: b} : {start: a}) : null}
    if (type === 'multi_select') return v.split(/,\s+/);
    return v.slice(0, 5000);
  };
  return {schema, toProps: r => Object.fromEntries(kinds.map(([k, t], i) => [k, value(t, r[i + 1])]))};
}
function importMarkdown(entries, ctx) {
  const W = ctx.writer, priv = ctx.into === 'private';
  let list = entries.filter(e => !/(^|\/)\./.test(e.name));
  // One wrapping folder with nothing else at the top is dropped.
  const tops = new Set(list.map(e => e.name.split('/')[0]));
  if (tops.size === 1 && list.every(e => e.name.includes('/'))) {const t = [...tops][0] + '/'; list = list.map(e => Object.defineProperty({name: e.name.slice(t.length)}, 'data', {get: () => e.data}))}
  // Notion writes a database twice ("X.csv" and "X_all.csv"): keep the complete one.
  const names = new Set(list.map(e => e.name));
  list = list.filter(e => !(/\.csv$/i.test(e.name) && names.has(e.name.replace(/\.csv$/i, '_all.csv'))));
  const docs = list.filter(e => /\.(md|markdown|txt)$/i.test(e.name)), tables = list.filter(e => /\.csv$/i.test(e.name));
  if (!docs.length && !tables.length) fail('No Markdown (.md) or CSV files were found in the archive.');
  const byName = new Map(list.map(e => [e.name, e]));
  // Every page and database is a node; a node's id can change once (a Markdown file that turns out to be a row's page).
  const node = new Map();          // archive path -> {id, kind}
  const folderOwner = new Map();   // folder path -> node it belongs to
  const stemOf = n => n.replace(/(_all)?\.(md|markdown|txt|csv)$/i, '');
  for (const e of [...tables, ...docs]) {
    const n = {id: newId(), kind: /\.csv$/i.test(e.name) ? 'db' : 'page'}; node.set(e.name, n);
    const stem = stemOf(e.name); folderOwner.set(stem, n);
    // Newer Notion exports name the sub-page folder without the id the file has ("X abc…123.md" + "X/").
    const bare = stem.replace(NOTION_ID, ''); if (bare !== stem && !folderOwner.has(bare)) folderOwner.set(bare, n);
  }
  const folderPage = new Map();   // folders without their own page get one
  const parentOf = name => {
    const dir = name.split('/').slice(0, -1).join('/'); if (!dir) return null;
    if (!folderOwner.has(dir)) {const n = {id: newId(), kind: 'page'}; folderPage.set(dir, n); folderOwner.set(dir, n)}
    return folderOwner.get(dir);
  };
  const parents = new Map([...node.keys()].map(n => [n, parentOf(n)]));
  const uploaded = new Map();
  const fileFor = from => target => {
    let t; try {t = decodeURIComponent(target.split(/[?#]/)[0])} catch {return null}
    if (!t || /^[a-z][a-z0-9+.-]*:/i.test(t)) return null;
    const first = path.posix.normalize(path.posix.join(path.posix.dirname(from), t)); if (first.startsWith('..')) return null;
    if (byName.has(first) || node.has(first)) return first;
    for (let d = path.posix.dirname(path.posix.dirname(from)); d && d !== '.' && d !== '/'; d = path.posix.dirname(d)) {const p = path.posix.normalize(path.posix.join(d, t)); if (byName.has(p)) return p}
    return byName.has(t) ? t : first;
  };
  const up = (p, e, filePriv) => {
    if (!uploaded.has(p)) {try {uploaded.set(p, W.upload(p.split('/').pop(), e.data, filePriv))} catch (x) {ctx.skipped.push(`${p}: ${x.message}`); uploaded.set(p, null)}}
    return uploaded.get(p);
  };
  const clean = s => s.replace(/[<>"]/g, '');
  const convert = (from, text, filePriv) => {
    const at = fileFor(from);
    return String(text).replace(/\r\n?/g, '\n')
      // Notion writes callouts as <aside> with the icon on the first line; Folio's callout carries it as an attribute.
      .replace(/<aside>\n?([\s\S]*?)<\/aside>/g, (m, body) => {
        let lines = body.replace(/^\n+|\n+$/g, '').split('\n'); let icon = '💡';
        const first = (lines[0] || '').match(/^(?:<img[^>]*>\s*)?(\p{Extended_Pictographic}[\uFE0F\u200D\p{Extended_Pictographic}\p{Emoji_Modifier}]*)\s*(.*)$/u);
        if (first) {icon = first[1]; lines[0] = first[2]} else if (/^<img[^>]*>\s*$/.test(lines[0] || '')) lines[0] = '';
        lines = lines.filter((l, i) => !(i === 0 && !l.trim())); while (lines.length && !lines[0].trim()) lines.shift();
        return `<callout icon="${clean(icon)}">\n${lines.map(l => l ? '\t' + l : '').join('\n')}\n</callout>`;
      })
      // A row title that is itself a link becomes "[[Title](https://…)](Row.md)": keep the title, link to the row.
      .replace(/\[\[([^\]]*)\]\((?:(?:[^()\s]|\((?:[^()\s]|\([^()\s]*\))*\))+)\)\]\(/g, '[$1](')
      // Notion cuts long names, which can leave a "(" unclosed in a link to a page: such links end at ".md)".
      .replace(/(?<!!)\[([^\]]*)\]\(([^\s)]*\([^\s]*?\.md)\)/g, (m, label, target) => {const p = fileFor(from)(target); const n = p && node.get(p); if (!n) return m; const k = n.kind === 'db' ? 'database' : 'page'; return `<mention-${k} url="https://folio.local/${n.id}">${clean(label)}</mention-${k}>`})
      .replace(/!\[([^\]]*)\]\(((?:[^()\s]|\((?:[^()\s]|\([^()\s]*\))*\))+)(?:\s+"[^"]*")?\)/g, (m, alt, target) => {
        const p = at(target); const e = p && byName.get(p); if (!e) return /^https:\/\//.test(target) ? m : alt;
        const id = up(p, e, filePriv); return id ? `\n<image source="files/${id}">${clean(alt)}</image>\n` : alt;
      })
      .replace(/\[([^\]]*)\]\(((?:[^()\s]|\((?:[^()\s]|\([^()\s]*\))*\))+)\)/g, (m, label, target) => {
        const p = at(target); if (!p) return m;
        const n = node.get(p) || node.get(p.replace(/\.csv$/i, '_all.csv'));
        if (n) {const k = n.kind === 'db' ? 'database' : 'page'; return `<mention-${k} url="https://folio.local/${n.id}">${clean(label)}</mention-${k}>`}
        const e = byName.get(p); if (!e) return label;   // a link to something not in the archive
        const id = up(p, e, filePriv); return id ? `<file source="files/${id}">${clean(label)}</file>` : label;
      });
  };
  // Databases first: their rows exist before the pages that belong to them are matched.
  const dbRows = new Map();   // db node -> Map(title -> [row ids])
  const dbCols = new Map();   // db node -> its column names, to tell Notion's repeated property lines from text
  const anyRows = new Map();  // title -> [{id, db}] across every table
  const laterDbs = [], laterRows = [];
  const rowDb = new Map();    // row id -> db node
  const relCols = [];         // {db, schema, key, from, cells: [[row props, [paths]]]}
  // Notion writes a relation cell as "Title (path/to/Row%20Title%20<id>.md), Other (…)"; paths have no spaces.
  const relItems = v => String(v || '').split(/(?<=\.md\)),\s*/).map(x => x.trim()).filter(Boolean).map(x => x.match(/^(.*?) ?\((\S+\.md)\)$/));
  for (const e of tables) {
    const n = node.get(e.name); const grid = parseCsv(e.data.toString('utf8')).slice(0, 50001);
    // A database's parent can be a row's page whose id is settled only in pass 1, so databases are written after it.
    const parent = () => parents.get(e.name)?.id || W.root(priv);
    if (!grid.length) {laterDbs.push(() => W.db(n.id, priv, {title: nice(e.name), parent: parent(), sources: [{name: 'Main', schema: {Name: {type: 'title'}}, views: [{name: 'Table', type: 'table'}]}]})); dbRows.set(n, new Map()); continue}
    const [header, ...body] = grid; const {schema, toProps: plain} = inferSchema(header, body); dbCols.set(n, new Set(header.map(h => String(h).trim())));
    // A "Files & media" column holds paths to files in the archive, relative to the table: upload them and link to them.
    // Notion writes these paths relative to the folder above the table, so each folder up to the top is tried.
    const at = x => {let t; try {t = decodeURIComponent(x)} catch {return null} if (/^[a-z][a-z0-9+.-]*:/i.test(t)) return null;
      for (let d = path.posix.dirname(e.name); ; d = path.posix.dirname(d)) {const p = path.posix.normalize(path.posix.join(d === '.' ? '' : d, t)); if (!p.startsWith('..') && byName.has(p)) return p; if (d === '.' || d === '/' || !d) return null}};
    const keys = Object.keys(schema).slice(1); const parts = v => String(v || '').split(/,\s*/).map(x => x.trim()).filter(Boolean);
    const fileCols = keys.map((k, i) => {const vals = body.map(r => r[i + 1]).filter(v => v && v.trim()); return vals.length && vals.every(v => parts(v).every(x => byName.has(at(x)))) ? i : -1}).filter(i => i >= 0);
    for (const i of fileCols) schema[keys[i]] = {type: 'files'};
    const relIdx = keys.map((k, i) => {if (fileCols.includes(i)) return -1; const vals = body.map(r => r[i + 1]).filter(v => v && v.trim()); return vals.length && vals.every(v => relItems(v).every(Boolean)) ? i : -1}).filter(i => i >= 0);
    const toProps = r => {const o = plain(r); for (const i of fileCols) o[keys[i]] = parts(r[i + 1]).map(x => {const p = at(x); const id = up(p, byName.get(p), priv); return id ? `[${p.split('/').pop().replace(/[\[\]]/g, '')}](files/${id})` : p.split('/').pop()}).join(', '); return o};
    const types = Object.entries(schema); const views = [{name: 'Table', type: 'table'}];
    const g = types.find(([, s]) => s.type === 'select' || s.type === 'status'); if (g) views.push({name: 'Board', type: 'board', groupBy: g[0]});
    if (types.some(([, s]) => s.type === 'date')) views.push({name: 'Calendar', type: 'calendar'});
    laterDbs.push(() => W.db(n.id, priv, {title: nice(e.name), parent: parent(), sources: [{name: 'Main', schema, views}]}));
    const titles = new Map();
    for (const i of relIdx) schema[keys[i]] = {type: 'text'};   // a relation once its pages are found, otherwise the titles as text
    const rels = relIdx.map(i => ({db: n, schema, key: keys[i], from: e.name, cells: []})); relCols.push(...rels);
    body.forEach((r, i) => {const id = newId(); const t = plainTitle(r[0]); const props = toProps(r); rowDb.set(id, n);
      relIdx.forEach((c, k) => {rels[k].cells.push([id, props, relItems(r[c + 1]).filter(Boolean).map(m => m[2])]); props[keys[c]] = r[c + 1] ? relItems(r[c + 1]).filter(Boolean).map(m => plainTitle(m[1])).join(', ') : null});
      laterRows.push(() => W.row(id, priv, {db: n.id, title: t, props, order: i})); if (!titles.has(t)) titles.set(t, []); titles.get(t).push(id); if (!anyRows.has(t)) anyRows.set(t, []); anyRows.get(t).push({id, db: n})});
    dbRows.set(n, titles);
  }
  const plannedParent = new Map();
  // Pass 1: read titles, and give each row's page the id of its row, so links to it resolve.
  const plan = docs.map(e => {
    const n = node.get(e.name); const parent = parents.get(e.name);
    let text = e.data.toString('utf8').replace(/^\ufeff/, ''); let title = nice(e.name);
    const h = text.match(/^\s*#\s+(.+)\n?/); if (h) {title = plainTitle(h[1]); text = text.slice(h[0].length)}
    let row = false;
    if (parent?.kind === 'db') {
      const t = dbRows.get(parent); const ids = t?.get(title) || t?.get(nice(e.name)) || (title === 'Untitled' ? t?.get('') : null);
      // A linked view's folder can hold pages whose rows live in the source table elsewhere: take the one row with that title.
      const elsewhere = !ids?.length && (anyRows.get(title) || []).filter(x => x.db !== parent && (dbRows.get(x.db)?.get(title) || []).includes(x.id));
      if (ids?.length) {n.id = ids.shift(); row = 'match'}
      else if (elsewhere && elsewhere.length === 1) {const x = elsewhere[0]; const l = dbRows.get(x.db).get(title); l.splice(l.indexOf(x.id), 1); n.id = x.id; row = 'match'; plannedParent.set(n, x.db)}
      else row = 'new';
      // Drop the property lines Notion repeats under the title ("Column: value"), never text that merely has a colon.
      if (row === 'match') {const cols = dbCols.get(plannedParent.get(n) || parent) || new Set(); const lines = text.replace(/^\n+/, '').split('\n'); let k = 0; while (k < lines.length && cols.has((lines[k].match(/^([^:\n]{1,100}):\s/) || [])[1]?.trim())) k++; if (k) text = lines.slice(k).join('\n')}
    }
    return {e, n, parent: plannedParent.get(n) || parent, title, text, row};
  });
  for (const {n, parent, row} of plan) if (row === 'new') rowDb.set(n.id, parent);
  // Relations: now that every row page has its row's id, the paths in relation cells can be turned into row ids.
  const relTo = from => x => {let t; try {t = decodeURIComponent(x)} catch {t = x}
    for (let d = path.posix.dirname(from); ; d = path.posix.dirname(d)) {const p = path.posix.normalize(path.posix.join(d === '.' ? '' : d, t)); if (!p.startsWith('..') && node.has(p) && rowDb.has(node.get(p).id)) return node.get(p).id; if (d === '.' || d === '/' || !d) return null}};
  const madeRel = [];
  for (const c of relCols) {
    const at = relTo(c.from); const ids = c.cells.map(([rid, , paths]) => [rid, paths.map(at)]); const all = ids.flatMap(([, l]) => l);
    if (!all.length || all.filter(Boolean).length < all.length * 0.8) continue;   // mostly unresolved: keep the titles as text
    const count = new Map(); for (const id of all) if (id) count.set(rowDb.get(id), (count.get(rowDb.get(id)) || 0) + 1);
    const target = [...count].sort((a, b) => b[1] - a[1])[0][0];
    madeRel.push({c, target, links: new Map(ids.map(([rid, l]) => [rid, [...new Set(l.filter(Boolean))]]))});
  }
  // Notion exports both sides of a two-way relation; pair columns whose links mirror each other.
  const mirror = (a, b) => {let n = 0, ok = 0; for (const [rid, l] of a.links) for (const t of l) {n++; if ((b.links.get(t) || []).includes(rid)) ok++} return n && ok / n >= 0.9};
  for (const a of madeRel) {
    if (!a.paired) a.c.schema[a.c.key] = {type: 'relation', target: a.target.id};
    const b = madeRel.find(b => b !== a && b.c.db === a.target && b.target === a.c.db && !b.paired && mirror(a, b) && mirror(b, a));
    if (b && !a.paired) {a.paired = b.paired = true; a.c.schema[a.c.key].twoWay = b.c.key; b.c.schema[b.c.key] = {type: 'relation', target: a.c.db.id, twoWay: a.c.key}}
  }
  for (const a of madeRel) for (const [rid, props] of a.c.cells) props[a.c.key] = a.links.get(rid);
  if (madeRel.length) W.counts.relations = (W.counts.relations || 0) + madeRel.length;
  for (const write of laterDbs) write();
  for (const write of laterRows) write();
  // Pass 2: write.
  for (const {e, n, parent, title, text, row} of plan) {
    const content = convert(e.name, text, priv).trim();
    if (row === 'new') W.row(n.id, priv, {db: parent.id, title, props: {}, order: 1e6});
    if (row) W.page(n.id, priv, {title, parent: parent.id, parentType: 'database', content});
    else W.page(n.id, priv, {title, parent: parent?.id || W.root(priv), content});
  }
  for (const [dir, n] of folderPage) {
    if (![...parents.values()].includes(n) && ![...folderPage.keys()].some(d => d.startsWith(dir + '/'))) continue;   // only assets inside: no page needed
    W.page(n.id, priv, {title: nice(dir), parent: parentOf(dir)?.id || W.root(priv), content: ''});
  }
  return {source: 'Markdown and CSV'};
}

export function importZip({store, files, user, publish, bytes, into, now = new Date(), limits}) {
  if (into !== 'shared' && into !== 'private') fail('Choose where the import goes: shared or private.');
  const entries = readZip(bytes, limits);
  for (const e of entries) if (!e.tooLarge) void e.data;   // unpack and check every file before anything is written
  const isFolio = entries.some(e => /(^|\/)folio-export\.json$/.test(e.name)) && entries.some(e => /(^|\/)data\/pages\.json$/.test(e.name));
  const writer = makeWriter({store, files, user, publish, into, title: isFolio ? 'Imported from Folio' : 'Imported', now});
  const ctx = {writer, into, skipped: []};
  const r = isFolio ? importFolio(entries, ctx) : importMarkdown(entries, ctx);
  return {...r, root: writer.root(into === 'private'), counts: writer.counts, skipped: ctx.skipped.slice(0, 50)};
}
