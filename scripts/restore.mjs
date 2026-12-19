#!/usr/bin/env node
// Puts a backup back. STOP THE SERVER FIRST. What is there now is moved aside, not deleted.
//   node scripts/restore.mjs <backup folder>      into FOLIO_DATA (default ./data)
import {DatabaseSync} from 'node:sqlite';
import {chownSync, cpSync, existsSync, mkdirSync, readdirSync, renameSync, statSync} from 'node:fs';
import path from 'node:path';

export function restore(from, {dataDir = process.env.FOLIO_DATA || './data', now = new Date()} = {}) {
  if (!from || !existsSync(path.join(from, 'folio.db'))) throw new Error('Give the path of a backup folder (it contains folio.db).');
  const check = new DatabaseSync(path.join(from, 'folio.db'), {readOnly: true});
  try {if (Object.values(check.prepare('PRAGMA integrity_check').get())[0] !== 'ok') throw new Error('That backup is damaged.')} finally {check.close()}
  mkdirSync(dataDir, {recursive: true});
  const aside = path.join(dataDir, 'before-restore-' + now.toISOString().replace(/[:.]/g, '-').slice(0, 19) + 'Z');
  let moved = false;
  for (const n of ['folio.db', 'folio.db-wal', 'folio.db-shm', 'files']) if (existsSync(path.join(dataDir, n))) {mkdirSync(aside, {recursive: true}); renameSync(path.join(dataDir, n), path.join(aside, n)); moved = true}
  cpSync(path.join(from, 'folio.db'), path.join(dataDir, 'folio.db'));
  if (existsSync(path.join(from, 'files'))) cpSync(path.join(from, 'files'), path.join(dataDir, 'files'), {recursive: true});
  // Run as an administrator (as in the container), the restored files must still belong to whoever owns the data folder.
  if (process.getuid?.() === 0) {
    const {uid, gid} = statSync(dataDir);
    const own = f => {chownSync(f, uid, gid); if (statSync(f).isDirectory()) for (const n of readdirSync(f)) own(path.join(f, n))};
    for (const n of ['folio.db', 'files']) if (existsSync(path.join(dataDir, n))) own(path.join(dataDir, n));
  }
  return {aside: moved ? aside : null};
}

if (process.argv[1]?.endsWith('restore.mjs')) {
  try {const r = restore(process.argv[2]); console.log('Restored.' + (r.aside ? ` The previous data was moved to ${r.aside}` : ''))}
  catch (e) {console.error('Restore failed:', e.message); process.exit(1)}
}
