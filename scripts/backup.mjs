#!/usr/bin/env node
// Makes a dated copy of the whole workspace: the database (a consistent snapshot, safe while the server runs)
// and the uploaded files. Keeps the newest FOLIO_BACKUP_KEEP copies (default 14).
//   node scripts/backup.mjs            data from FOLIO_DATA (default ./data), copies into FOLIO_BACKUPS (default ./backups)
import {DatabaseSync} from 'node:sqlite';
import {cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync} from 'node:fs';
import path from 'node:path';

export function backup({dataDir = process.env.FOLIO_DATA || './data', outDir = process.env.FOLIO_BACKUPS || './backups', keep = Number(process.env.FOLIO_BACKUP_KEEP) || 14, now = new Date()} = {}) {
  const dbFile = path.join(dataDir, 'folio.db');
  if (!existsSync(dbFile)) throw new Error(`No database at ${dbFile}`);
  mkdirSync(outDir, {recursive: true});
  const name = 'folio-' + now.toISOString().replace(/[:.]/g, '-').slice(0, 19) + 'Z';
  const tmp = path.join(outDir, name + '.partial'), dest = path.join(outDir, name);
  rmSync(tmp, {recursive: true, force: true}); mkdirSync(tmp);
  const db = new DatabaseSync(dbFile);
  try {db.exec('PRAGMA busy_timeout = 10000'); db.prepare('VACUUM INTO ?').run(path.join(tmp, 'folio.db'))} finally {db.close()}
  // Check the copy opens and is whole before it counts as a backup.
  const check = new DatabaseSync(path.join(tmp, 'folio.db'), {readOnly: true});
  try {const r = check.prepare('PRAGMA integrity_check').get(); if (Object.values(r)[0] !== 'ok') throw new Error('The copied database failed its check.')} finally {check.close()}
  if (existsSync(path.join(dataDir, 'files'))) cpSync(path.join(dataDir, 'files'), path.join(tmp, 'files'), {recursive: true});
  renameSync(tmp, dest);   // a backup folder without ".partial" is always complete
  const all = readdirSync(outDir).filter(n => /^folio-\d{4}-.*Z$/.test(n)).sort();
  for (const old of all.slice(0, Math.max(0, all.length - Math.max(1, keep)))) rmSync(path.join(outDir, old), {recursive: true, force: true});
  const files = existsSync(path.join(dest, 'files')) ? readdirSync(path.join(dest, 'files')).length : 0;
  return {path: dest, bytes: statSync(path.join(dest, 'folio.db')).size, files};
}

if (process.argv[1]?.endsWith('backup.mjs')) {
  try {const r = backup(); console.log(`Backup written: ${r.path} (database ${Math.round(r.bytes / 1024)} KB, ${r.files} uploaded files)`)}
  catch (e) {console.error('Backup failed:', e.message); process.exit(1)}
}
