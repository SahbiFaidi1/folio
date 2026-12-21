// The URL of an asset is not an access grant. Keep the original document identities and
// ask the page policy about them at read time, not about whichever page links to them now.
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {access} from './store.js';
import {sharingFor} from './sharing.js';

const docCol = /^(?:owner|data\/users\/[\w-]+\/lists\/)?(?:pages|dbs|rows)$/;
const fileId = /^[\w-]{22}$/;
const parse = v => {try {return typeof v === 'string' ? JSON.parse(v) : v} catch {return null}};
const list = a => Array.isArray(a) ? a : [];
const jsonMap = f => {try {const v = JSON.parse(readFileSync(f, 'utf8')); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}} catch (e) {if (e.code === 'ENOENT') return {}; throw e}};

// Old databases can embed rows (including dictionary-encoded row properties). A file in
// such a row belongs to the row, not to all readers of the surrounding database.
function* portions(col, id, data) {
  if (!col.endsWith('dbs')) {yield [col, id, data]; return}
  const rowCol = col.slice(0,-3) + 'rows', {sources, seedRows, ...rest} = data;
  const schema = [];
  for (const s of list(parse(sources))) {
    if (!s) continue; const {rows, ...meta} = s; schema.push(meta);
    for (const r of list(rows)) if (r?.id) yield [rowCol, r.id, r];
  }
  yield [col, id, {...rest, sources: schema}];
  const t = parse(seedRows);
  if (Array.isArray(t)) {for (const r of t) if (r?.id) yield [rowCol, r.id, r]}
  else for (const [n,v] of list(t?.rows).entries()) {
    if (!Array.isArray(v)) continue;
    const vals = t.fmt === 2 ? [String(n), v[0], null, 0, ...v.slice(1)] : v;
    const props = list(t.cols).map((k,i) => t.dicts?.[k]?.[vals[4+i]] ?? vals[4+i]);
    yield [rowCol, (t.idp || '') + vals[0], [t.titles?.[vals[1]] ?? vals[1], vals[2], props]];
  }
}
function uploads(data) {
  const ids = new Set();
  for (const m of JSON.stringify(data).matchAll(/(?:files\/|file:)([\w-]{22})(?![\w-])/g)) ids.add(m[1]);
  if (data?.kind === 'font' && fileId.test(data.file)) ids.add(data.file);
  return ids;
}

// A packed row can disappear when the containing database is rewritten. Retain its database
// as well, so a later unrelated row with a reused id cannot replace that access boundary.
function* fileOrigins(col,id,data) {
  for (const [c,k,d] of portions(col,id,data)) for (const f of uploads(d)) {
    yield [f,c,k]; if (c !== col) yield [f,col,id];
  }
}

export function makeAssets(store, seedDir) {
  const share = sharingFor(store, seedDir), db = store.db, q = s => db.prepare(s);
  const origins = new Map(); // seed asset or person key -> immutable seed document identities
  const users = jsonMap(path.join(seedDir,'data/users.json'));
  const add = (key,col,doc) => {if (!origins.has(key)) origins.set(key,new Map()); origins.get(key).set(col+'/'+doc,{col,doc})};
  const safeImage = p => /^\/img\/[\w./-]+$/.test(p) && !p.split('/').slice(1).some(s => !s || s.startsWith('.')) && !/^\/img\/pk\//i.test(p) && !/\.json$/i.test(p);
  const needsBackfill = !store.setting('file_origins_indexed');
  db.exec(`CREATE TABLE IF NOT EXISTS file_origins (file TEXT NOT NULL, col TEXT NOT NULL, doc TEXT NOT NULL,
    declared INTEGER NOT NULL DEFAULT 0, retired INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(file,col,doc,declared));
    CREATE INDEX IF NOT EXISTS origin_docs ON file_origins(col,doc)`);
  const backfill = q('INSERT OR IGNORE INTO file_origins(file,col,doc) SELECT id,?,? FROM files WHERE id=?');
  function indexSeed(col,doc,data) {
    const text = JSON.stringify(data);
    for (const m of text.matchAll(/img\/[\w./-]+/g)) if (safeImage('/'+m[0])) add('/'+m[0],col,doc);
    for (const m of text.matchAll(/[\w-]+/g)) if (Object.hasOwn(users,m[0])) add('user:'+m[0],col,doc);
  }
  function migrate(col,id,d) {for (const [f,c,k] of fileOrigins(col,id,d)) backfill.run(c,k,f)}
  store.tx(() => {
    for (const col of ['pages','dbs']) for (const [id,d] of share.seed[col]) {
      for (const part of portions(col,id,d)) indexSeed(...part);
      if (needsBackfill) migrate(col,id,d);
    }
    if (!needsBackfill) return;
    // Existing files have no indication of which page first owned them. Keep ALL their
    // original scopes (intersection), including private collections and page history.
    for (const {col,id,data} of q('SELECT col,id,data FROM docs').iterate()) migrate(col,id,JSON.parse(data));
    store.setSetting('file_origins_indexed','1');
  });
  // Also cover imports and older clients with no binding parameter. Record the first actual
  // use in the document write's transaction. Neither removal nor later pasted references
  // replace it. TEMP triggers belong to this connection, like the parser they call.
  db.function('folio_asset_refs', (col,id,text) => {
    if (!text.includes('files/') && !text.includes('file:') && !text.includes('"font"')) return '[]';
    return JSON.stringify([...fileOrigins(col,id,JSON.parse(text))]);
  });
  for (const event of ['INSERT','UPDATE']) db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS observe_files_${event} AFTER ${event} ON docs BEGIN
    INSERT OR IGNORE INTO file_origins(file,col,doc)
      SELECT f.id, value->>1, value->>2 FROM json_each(folio_asset_refs(NEW.col,NEW.id,NEW.data)) JOIN files f ON f.id = value->>0
      WHERE NOT EXISTS(SELECT 1 FROM file_origins o WHERE o.file=f.id AND o.declared=0)
      AND (f.owner=NEW.by OR NOT EXISTS(SELECT 1 FROM file_origins o WHERE o.file=f.id AND o.declared=1));
    END`);
  db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS retire_file_origin AFTER DELETE ON docs BEGIN
    UPDATE file_origins SET retired=1 WHERE col=OLD.col AND doc=OLD.id AND col IN ('pages','dbs','rows','comments','library'); END;
    CREATE TEMP TRIGGER IF NOT EXISTS remove_file_origins AFTER DELETE ON files BEGIN DELETE FROM file_origins WHERE file=OLD.id; END`);

  const anchors = q('SELECT col,doc,retired FROM file_origins WHERE file=?');
  const marker = q('SELECT by FROM docs WHERE col=? AND id=?');
  const exists = (c,k) => share.current(c,k) || (c === 'rows' && share.packedIn(k)?.size ? {} : null);
  function allowed(user,{col,doc,retired}) {
    if (retired) return false;
    // A private origin stays private even if its page is later promoted to selected or shared.
    if (/^(owner|data\/users\/)/.test(col)) return !!user && access(user,col).read;
    const d = exists(col,doc);
    if (d?.moved && user && marker.get(col,doc)?.by === user.id) {
      // A guessed private copy with the same ID is not proof of a move. Only the actual
      // writer of the server's shared marker may follow it into their private collection.
      return [`data/users/${user.id}/lists/${col}`, 'owner'+col].some(c => access(user,c).read && store.get(c,doc) && !store.get(c,doc).moved);
    }
    return !!d && !d.moved && share.canRead(user,col,doc);
  }
  const seedAllowed = (u,key,all = true) => {
    const refs = origins.get(key); if (!u || !refs) return false;
    for (const r of refs.values()) {if (allowed(u,r) !== all) return !all} return all;
  };
  function binding(user,col,doc) {
    if (col == null && doc == null) return null;
    if (!docCol.test(col) || !/^[\w-]{1,80}$/.test(doc || '')) throw Object.assign(new Error('Bad upload destination.'), {status:400});
    if (col.endsWith('pages') && !exists(col,doc)) col = col.slice(0,-5)+'rows';
    const d = exists(col,doc);
    if (!access(user,col).write || !d || d.moved || d.deleted || !share.canRead(user,col,doc)) throw Object.assign(new Error('No access to the upload destination.'), {status:403});
    return {col,doc};
  }
  return {
    binding,
    bind(file,b) {
      if (!b) return;
      const put = q('INSERT INTO file_origins(file,col,doc,declared) VALUES (?,?,?,1)'); put.run(file,b.col,b.doc);
      if (b.col === 'rows') for (const db of share.packedIn(b.doc) || []) put.run(file,'dbs',db);
    },
    fileAllowed: (user,file) => anchors.all(file).every(r => allowed(user,r)),
    mayReadSeed: (user,p) => safeImage(p) && seedAllowed(user,p),
    seedIndex(user,p) {
      if (p === '/data/users.json') return Object.fromEntries(Object.entries(users).filter(([k]) => seedAllowed(user,'user:'+k,false)));
      if (!/^\/img\/pk\/(?:index|\d+)\.json$/.test(p)) return {};
      // Never serve a whole pack: one pack routinely contains images of unrelated pages.
      const index = jsonMap(path.join(seedDir,'img/pk/index.json'));
      const bucket = p.slice(8,-5), data = bucket === 'index' ? index : jsonMap(path.join(seedDir,p.slice(1)));
      return Object.fromEntries(Object.entries(data).filter(([name]) => Object.hasOwn(index,name) && /^\d+$/.test(String(index[name])) && (bucket === 'index' || String(index[name]) === bucket) && seedAllowed(user,'/img/f/'+name)));
    },
  };
}
