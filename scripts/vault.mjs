// Encrypts a backup into one file that is safe to keep on another disk or in a cloud folder.
// AES-256-GCM; the key is derived from the passphrase in a key file with scrypt. Without that key file the
// backup cannot be read by anyone, including you: keep a copy of it in your password manager.
import {createCipheriv, createDecipheriv, randomBytes, scryptSync} from 'node:crypto';
import {closeSync, fstatSync, openSync, readFileSync, readSync, writeSync} from 'node:fs';

const MAGIC = Buffer.from('FOLIOBK1'), CHUNK = 1 << 20;
const keyOf = (keyFile, salt) => {
  const pass = readFileSync(keyFile, 'utf8').trim();
  if (pass.length < 20) throw new Error('The backup key file is empty or too short.');
  return scryptSync(pass, salt, 32, {N: 1 << 15, r: 8, p: 1, maxmem: 128 << 20});
};

export function sealFile(src, dest, keyFile) {
  const salt = randomBytes(16), iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyOf(keyFile, salt), iv); c.setAAD(MAGIC);
  const i = openSync(src, 'r'), o = openSync(dest, 'wx', 0o600), buf = Buffer.alloc(CHUNK);
  try {
    writeSync(o, Buffer.concat([MAGIC, salt, iv]));
    for (let n; (n = readSync(i, buf, 0, CHUNK, null)) > 0;) writeSync(o, c.update(buf.subarray(0, n)));
    writeSync(o, c.final()); writeSync(o, c.getAuthTag());
  } finally {closeSync(i); closeSync(o)}
}

// Writes the decrypted bytes to dest and throws if the file was changed or the key is wrong.
// The caller must not use dest unless this returns.
export function openFile(src, dest, keyFile) {
  const i = openSync(src, 'r'); let o;
  try {
    const size = fstatSync(i).size, head = Buffer.alloc(36);
    if (size < 36 + 16 || readSync(i, head, 0, 36, 0) !== 36 || !head.subarray(0, 8).equals(MAGIC)) throw new Error('That is not an encrypted Folio backup.');
    const tag = Buffer.alloc(16); readSync(i, tag, 0, 16, size - 16);
    const d = createDecipheriv('aes-256-gcm', keyOf(keyFile, head.subarray(8, 24)), head.subarray(24, 36)); d.setAAD(MAGIC); d.setAuthTag(tag);
    o = openSync(dest, 'wx', 0o600); const buf = Buffer.alloc(CHUNK);
    for (let pos = 36, end = size - 16; pos < end;) {const n = readSync(i, buf, 0, Math.min(CHUNK, end - pos), pos); if (n <= 0) break; writeSync(o, d.update(buf.subarray(0, n))); pos += n}
    try {writeSync(o, d.final())} catch {throw new Error('Wrong backup key, or the backup file was changed or damaged.')}
  } finally {closeSync(i); if (o !== undefined) closeSync(o)}
}
export const isSealed = file => {try {const i = openSync(file, 'r'), b = Buffer.alloc(8); try {return readSync(i, b, 0, 8, 0) === 8 && b.equals(MAGIC)} finally {closeSync(i)}} catch {return false}};
