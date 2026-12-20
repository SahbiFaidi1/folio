#!/usr/bin/env node
// Puts a backup back. STOP THE SERVER FIRST. What is there now is moved aside, not deleted.
//   node scripts/restore.mjs <backup folder or .fbk file>      into FOLIO_DATA (default ./data)
// An encrypted backup (.fbk) needs FOLIO_BACKUP_KEY_FILE.
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {chownSync, cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync} from 'node:fs';
import path from 'node:path';
import {isSealed, openFile} from './vault.mjs';

export function restore(from, {dataDir = process.env.FOLIO_DATA || './data', keyFile = process.env.FOLIO_BACKUP_KEY_FILE || '', now = new Date()} = {}) {
  if (!from || !existsSync(from)) throw new Error('Give the path of a backup folder (it contains folio.db) or of an encrypted backup file (.fbk).');
  mkdirSync(dataDir, {recursive: true});
  const stage = path.join(dataDir, '.restore-tmp'); rmSync(stage, {recursive: true, force: true});
  try {
    if (statSync(from).isFile()) {
      if (!isSealed(from)) throw new Error('That is not an encrypted Folio backup.');
      if (!keyFile) throw new Error('This backup is encrypted: set FOLIO_BACKUP_KEY_FILE to the key file it was made with.');
      mkdirSync(path.join(stage, 'x'), {recursive: true, mode: 0o700});
      openFile(from, path.join(stage, 'b.tar'), keyFile);   // throws unless the file is exactly what was written with this key
      const r = spawnSync('tar', ['-xf', path.join(stage, 'b.tar'), '-C', path.join(stage, 'x')], {encoding: 'utf8'});
      if (r.status !== 0) throw new Error('Could not unpack the backup: ' + (r.stderr || 'tar failed'));
      from = path.join(stage, 'x');
    }
    if (!existsSync(path.join(from, 'folio.db'))) throw new Error('Give the path of a backup folder (it contains folio.db) or of an encrypted backup file (.fbk).');
    const check = new DatabaseSync(path.join(from, 'folio.db'), {readOnly: true});
    try {if (Object.values(check.prepare('PRAGMA integrity_check').get())[0] !== 'ok') throw new Error('That backup is damaged.')} finally {check.close()}
    const aside = path.join(dataDir, 'before-restore-' + now.toISOString().replace(/[:.]/g, '-').slice(0, 19) + 'Z');
    let moved = false;
    for (const n of ['folio.db', 'folio.db-wal', 'folio.db-shm', 'files', 'workspaces']) if (existsSync(path.join(dataDir, n))) {mkdirSync(aside, {recursive: true}); renameSync(path.join(dataDir, n), path.join(aside, n)); moved = true}
    cpSync(path.join(from, 'folio.db'), path.join(dataDir, 'folio.db'));
    for (const n of ['files', 'workspaces']) if (existsSync(path.join(from, n))) cpSync(path.join(from, n), path.join(dataDir, n), {recursive: true});
    // Run as an administrator (as in the container), the restored files must still belong to whoever owns the data folder.
    if (process.getuid?.() === 0) {
      const {uid, gid} = statSync(dataDir);
      const own = f => {chownSync(f, uid, gid); if (statSync(f).isDirectory()) for (const n of readdirSync(f)) own(path.join(f, n))};
      for (const n of ['folio.db', 'files', 'workspaces']) if (existsSync(path.join(dataDir, n))) own(path.join(dataDir, n));
    }
    return {aside: moved ? aside : null};
  } finally {rmSync(stage, {recursive: true, force: true})}
}

if (process.argv[1]?.endsWith('restore.mjs')) {
  try {const r = restore(process.argv[2]); console.log('Restored.' + (r.aside ? ` The previous data was moved to ${r.aside}` : ''))}
  catch (e) {console.error('Restore failed:', e.message); process.exit(1)}
}
