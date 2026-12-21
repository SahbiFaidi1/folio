// Uploaded files: bytes on disk under <data>/files, one record per file in the database.
// Rules: only signed-in people can fetch a file; a file uploaded as private is served to its uploader only;
// the type is decided from the file's first bytes, never from what the browser claims; only images and fonts
// are shown in place, everything else is always a download.
import {randomBytes} from 'node:crypto';
import {mkdirSync, writeFileSync, createReadStream, statSync, rmSync, readdirSync} from 'node:fs';
import path from 'node:path';
import {makeAssets} from './assets.js';

const starts = (b, sig, at = 0) => b.length >= at + sig.length && sig.every((x, i) => b[at + i] === x);
const ascii = (b, s, at = 0) => starts(b, [...s].map(c => c.charCodeAt(0)), at);
// [type, shown in place?]
export function sniff(b) {
  if (starts(b, [0x89, 0x50, 0x4e, 0x47])) return ['image/png', true];
  if (starts(b, [0xff, 0xd8, 0xff])) return ['image/jpeg', true];
  if (ascii(b, 'GIF8')) return ['image/gif', true];
  if (ascii(b, 'RIFF') && ascii(b, 'WEBP', 8)) return ['image/webp', true];
  if (ascii(b, 'ftyp', 4) && (ascii(b, 'avif', 8) || ascii(b, 'avis', 8))) return ['image/avif', true];
  if (ascii(b, 'wOF2')) return ['font/woff2', true];
  if (ascii(b, 'wOFF')) return ['font/woff', true];
  if (ascii(b, 'OTTO')) return ['font/otf', true];
  if (starts(b, [0, 1, 0, 0, 0])) return ['font/ttf', true];
  if (ascii(b, '%PDF-')) return ['application/pdf', false];
  return ['application/octet-stream', false];   // includes SVG and HTML on purpose: they can carry scripts
}

export function makeFiles(store, dataDir, env = process.env, seedDir = path.join(dataDir, 'seed')) {
  const dir = path.join(dataDir, 'files'); mkdirSync(dir, {recursive: true, mode: 0o700});
  const maxBytes = Math.max(1, Number(env.FOLIO_MAX_UPLOAD_MB) || 25) * 1048576;
  const maxTotal = Math.max(1, Number(env.FOLIO_MAX_STORAGE_MB) || 5000) * 1048576;
  store.db.exec('CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, owner TEXT NOT NULL, private INTEGER NOT NULL, created INTEGER NOT NULL)');
  const q = sql => store.db.prepare(sql);
  const cleanName = n => String(n || 'file').replace(/[\u0000-\u001f\u007f"\\/<>:|?*]/g, '').trim().slice(0, 120) || 'file';
  const assets = makeAssets(store, seedDir);
  const mayRead = (user, f) => !!user && !!f && (!f.private || f.owner === user.id) && assets.fileAllowed(user, f.id);
  return {
    maxBytes, mayRead, mayReadSeed: assets.mayReadSeed, seedIndex: assets.seedIndex,
    get: id => /^[A-Za-z0-9_-]{22}$/.test(id || '') ? q('SELECT * FROM files WHERE id = ?').get(id) : null,
    isRestricted: f => !f || !!f.private || !assets.fileAllowed(null, f.id),
    mayDelete: (user, f) => mayRead(user, f) && (f.owner === user.id || (!f.private && user.role === 'owner')),
    add(user, name, bytes, isPrivate, col, doc) {
      const binding = assets.binding(user, col, doc);
      if (binding && /^(owner|data\/users\/)/.test(binding.col)) isPrivate = true;
      if (!bytes.length) throw Object.assign(new Error('The file is empty.'), {status: 400});
      if (bytes.length > maxBytes) throw Object.assign(new Error(`The file is larger than ${maxBytes / 1048576} MB.`), {status: 413});
      if ((q('SELECT COALESCE(SUM(size), 0) AS n FROM files').get().n) + bytes.length > maxTotal) throw Object.assign(new Error('The workspace is out of file storage.'), {status: 413});
      const id = randomBytes(16).toString('base64url'); const [type, inline] = sniff(bytes);
      writeFileSync(path.join(dir, id), bytes, {mode: 0o600});
      const f = {id, name: cleanName(name), type, size: bytes.length, owner: user.id, private: isPrivate ? 1 : 0, created: Date.now()};
      const record = () => {
        q('INSERT INTO files (id, name, type, size, owner, private, created) VALUES (?, ?, ?, ?, ?, ?, ?)').run(f.id, f.name, f.type, f.size, f.owner, f.private, f.created);
        assets.bind(id, binding);
      };
      if (binding) store.tx(record); else record();
      return {id, name: f.name, type, size: f.size, inline, url: 'files/' + id};
    },
    // Files on disk without a record (left by an import that failed halfway) are deleted once they are an hour old.
    sweepOrphans() {
      const known = new Set(q('SELECT id FROM files').all().map(r => r.id)); let n = 0;
      for (const name of readdirSync(dir)) if (!known.has(name)) {try {if (Date.now() - statSync(path.join(dir, name)).mtimeMs > 36e5) {rmSync(path.join(dir, name), {force: true}); n++}} catch {}}
      return n;
    },
    remove(f) {q('DELETE FROM files WHERE id = ?').run(f.id); rmSync(path.join(dir, f.id), {force: true})},
    serve(res, f) {
      let st; try {st = statSync(path.join(dir, f.id))} catch {st = null}
      if (!st) {res.writeHead(404, {'Content-Type': 'text/plain'}); return res.end('Not found')}
      const inline = sniffInline(f.type);
      res.writeHead(200, {
        'Content-Type': f.type, 'Content-Length': st.size, 'Cache-Control': 'private, no-store',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        // A file opened directly can never run scripts or load anything.
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      });
      createReadStream(path.join(dir, f.id)).pipe(res);
    },
  };
}
const sniffInline = type => type.startsWith('image/') || type.startsWith('font/');
