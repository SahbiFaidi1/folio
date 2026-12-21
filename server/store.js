// Storage: one SQLite file (node:sqlite, no native dependencies).
// Documents live in collections addressed by a path, exactly as the web client asks for them:
//   pages | rows | dbs | comments | library          shared with every member (library: saved templates and fonts)
//   data/users/<userId>/lists/<collection>            private to that one person
//   owner<collection>                                 private to the workspace owner
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync, chmodSync, existsSync} from 'node:fs';
import path from 'node:path';

const COLS = new Set(['pages', 'rows', 'dbs', 'comments', 'library']);

export function openStore(dataDir) {
  // The data folder and database are readable by the account running Folio only, not by other people on the machine.
  mkdirSync(dataDir, {recursive: true, mode: 0o700});
  const file = path.join(dataDir, 'folio.db'); const own = f => {try {if (existsSync(f)) chmodSync(f, 0o600)} catch {}};
  try {chmodSync(dataDir, 0o700)} catch {}
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, pass TEXT NOT NULL, role TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS invites (code TEXT PRIMARY KEY, role TEXT NOT NULL, created INTEGER NOT NULL, used_by TEXT);
    CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS docs (col TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL, by TEXT, PRIMARY KEY (col, id));
    CREATE INDEX IF NOT EXISTS docs_by_id ON docs(id);
    -- More workspaces besides the first (each keeps its pages in its own folder), and who belongs to which.
    CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS members (ws TEXT NOT NULL, user TEXT NOT NULL, role TEXT NOT NULL, PRIMARY KEY (ws, user));
  `);
  // Invite codes name the workspace they let someone into (none: the first workspace). Added to older databases here.
  if (!db.prepare('PRAGMA table_info(invites)').all().some(c => c.name === 'ws')) db.exec('ALTER TABLE invites ADD COLUMN ws TEXT');
  // `by` is the last editor, not proof of authorship. Never backfill creator from it.
  if (!db.prepare('PRAGMA table_info(docs)').all().some(c => c.name === 'creator')) db.exec('ALTER TABLE docs ADD COLUMN creator TEXT');
  db.exec('CREATE TABLE IF NOT EXISTS page_shares (id TEXT PRIMARY KEY, author TEXT NOT NULL, members TEXT NOT NULL)');
  for (const f of [file, file + '-wal', file + '-shm']) own(f);
  const q = sql => db.prepare(sql);
  let revision = 0, dbRevision = 0;
  const changed = col => {revision++; if (col === 'dbs') dbRevision++};
  return {
    db, get revision() {return revision}, get dbRevision() {return dbRevision},
    close: () => {try {db.close()} catch {}},   // closing twice is harmless
    // Runs fn as one transaction: all of its writes are kept, or none if it throws.
    tx(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {const r = fn(); db.exec('COMMIT'); return r} catch (e) {try {db.exec('ROLLBACK')} catch {} changed('dbs'); throw e}
    },
    setting: (k, dflt = null) => q('SELECT v FROM settings WHERE k = ?').get(k)?.v ?? dflt,
    setSetting: (k, v) => q('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, String(v)),
    get: (col, id) => {const r = q('SELECT data FROM docs WHERE col = ? AND id = ?').get(col, id); return r ? JSON.parse(r.data) : null},
    // Imported items someone moved out of the shared space (they leave a marker with no content behind).
    movedIds: col => new Set(q("SELECT id FROM docs WHERE col = ? AND json_extract(data, '$.moved') = 1").all(col).map(r => r.id)),
    list: col => q('SELECT id, data FROM docs WHERE col = ?').all(col).map(r => ({id: r.id, data: JSON.parse(r.data)})),
    creator: (col, id) => q('SELECT creator FROM docs WHERE col = ? AND id = ?').get(col, id)?.creator || null,
    put(col, id, data, by) {const r = q('INSERT INTO docs (col, id, data, updated, by, creator) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(col, id) DO UPDATE SET data = excluded.data, updated = excluded.updated, by = excluded.by').run(col, id, JSON.stringify(data), Date.now(), by, by); changed(col); return r},
    del(col, id) {const r = q('DELETE FROM docs WHERE col = ? AND id = ?').run(col, id); changed(col); return r}
  };
}

// What a person may do with a collection path. Returns {read, write}; an unknown path grants nothing.
export function access(user, col) {
  const none = {read: false, write: false};
  if (!user || typeof col !== 'string') return none;
  let m = col.match(/^data\/users\/([A-Za-z0-9_-]+)\/lists\/([a-z]+)$/);
  if (m) return COLS.has(m[2]) && m[1] === user.id ? {read: true, write: true} : none;
  m = col.match(/^owner([a-z]+)$/);
  if (m) return COLS.has(m[1]) && user.role === 'owner' ? {read: true, write: true} : none;
  if (!COLS.has(col)) return none;
  // Viewers read everything shared; they may comment but not edit pages, rows or databases.
  return {read: true, write: user.role !== 'viewer' || col === 'comments'};
}
