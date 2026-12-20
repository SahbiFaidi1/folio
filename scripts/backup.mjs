#!/usr/bin/env node
// Makes a dated copy of every workspace: each database (a consistent snapshot, safe while the server runs)
// and the uploaded files. Keeps the newest FOLIO_BACKUP_KEEP copies (default 14).
//   node scripts/backup.mjs       data from FOLIO_DATA (default ./data), copies into FOLIO_BACKUPS (default ./backups)
// With FOLIO_BACKUP_KEY_FILE set, each copy is one encrypted file (.fbk) and nothing readable leaves the data folder.
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync} from 'node:fs';
import path from 'node:path';
import {sealFile} from './vault.mjs';

const NAME = /^folio-\d{4}-[\dT-]+Z(\.fbk)?$/;
export function backup({dataDir = process.env.FOLIO_DATA || './data', outDir = process.env.FOLIO_BACKUPS || './backups', keep = Number(process.env.FOLIO_BACKUP_KEEP) || 14, keyFile = process.env.FOLIO_BACKUP_KEY_FILE || '', now = new Date()} = {}) {
  const dbFile = path.join(dataDir, 'folio.db');
  if (!existsSync(dbFile)) throw new Error(`No database at ${dbFile}`);
  mkdirSync(outDir, {recursive: true});
  const name = 'folio-' + now.toISOString().replace(/[:.]/g, '-').slice(0, 19) + 'Z';
  // Encrypted copies are put together inside the data folder, so nothing readable ever touches the backup folder.
  const stage = keyFile ? path.join(dataDir, '.backup-tmp') : outDir;
  if (keyFile) {rmSync(stage, {recursive: true, force: true}); mkdirSync(stage, {recursive: true, mode: 0o700})}
  const tmp = path.join(stage, name + '.partial');
  rmSync(tmp, {recursive: true, force: true}); mkdirSync(tmp);
  let dest, bytes, files = 0;
  // One workspace: its database snapshot (checked to open and be whole before it counts) and its uploads.
  const copy = (from, to) => {
    mkdirSync(to, {recursive: true});
    const db = new DatabaseSync(path.join(from, 'folio.db'));
    try {db.exec('PRAGMA busy_timeout = 10000'); db.prepare('VACUUM INTO ?').run(path.join(to, 'folio.db'))} finally {db.close()}
    const check = new DatabaseSync(path.join(to, 'folio.db'), {readOnly: true});
    try {if (Object.values(check.prepare('PRAGMA integrity_check').get())[0] !== 'ok') throw new Error('The copied database failed its check.')} finally {check.close()}
    if (existsSync(path.join(from, 'files'))) {cpSync(path.join(from, 'files'), path.join(to, 'files'), {recursive: true}); files += readdirSync(path.join(to, 'files')).length}
  };
  try {
    copy(dataDir, tmp);
    const more = path.join(dataDir, 'workspaces');
    if (existsSync(more)) for (const id of readdirSync(more)) if (/^w_[A-Za-z0-9_-]{16}$/.test(id) && existsSync(path.join(more, id, 'folio.db'))) copy(path.join(more, id), path.join(tmp, 'workspaces', id));
    if (keyFile) {
      const tar = path.join(stage, name + '.tar');
      const r = spawnSync('tar', ['-cf', tar, '-C', tmp, '.'], {encoding: 'utf8'});
      if (r.status !== 0) throw new Error('Could not pack the backup: ' + (r.stderr || r.error?.message || 'tar failed'));
      dest = path.join(outDir, name + '.fbk'); rmSync(dest + '.partial', {force: true});
      sealFile(tar, dest + '.partial', keyFile); renameSync(dest + '.partial', dest);
    } else {dest = path.join(outDir, name); renameSync(tmp, dest)}   // a name without ".partial" is always complete
    bytes = statSync(keyFile ? dest : path.join(dest, 'folio.db')).size;
  } finally {if (keyFile) rmSync(stage, {recursive: true, force: true}); else rmSync(tmp, {recursive: true, force: true})}
  const all = readdirSync(outDir).filter(n => NAME.test(n)).sort();
  for (const old of all.slice(0, Math.max(0, all.length - Math.max(1, keep)))) rmSync(path.join(outDir, old), {recursive: true, force: true});
  return {path: dest, bytes, files, encrypted: !!keyFile};
}

if (process.argv[1]?.endsWith('backup.mjs')) {
  try {const r = backup(); console.log(`${new Date().toISOString()} Backup written: ${r.path} (${Math.round(r.bytes / 1024)} KB, ${r.files} uploaded files${r.encrypted ? ', encrypted' : ''})`)}
  catch (e) {console.error(`${new Date().toISOString()} Backup failed:`, e.message); process.exit(1)}
}
