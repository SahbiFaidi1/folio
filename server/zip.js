// Minimal ZIP reading and writing with Node's zlib only (no dependency).
// Writing: stored or deflated entries, UTF-8 names. Reading: refuses anything unusual instead of guessing:
// encrypted entries, ZIP64, names that climb out of the archive, sizes that do not match, and archives that
// would expand past a limit (zip bombs).
import {crc32, deflateRawSync, inflateRawSync} from 'node:zlib';

const u16 = (b, o) => b.readUInt16LE(o), u32 = (b, o) => b.readUInt32LE(o);
// Many tools (Notion included) write UTF-8 names without setting the flag that says so.
const utf8OrLatin1 = b => {try {return new TextDecoder('utf-8', {fatal: true}).decode(b)} catch {return b.toString('latin1')}};
const fail = msg => {throw Object.assign(new Error(msg), {status: 400})};

// A name inside an archive: forward slashes, no leading slash, no "." or ".." parts, no drive letters.
export function cleanPath(name) {
  const parts = String(name).replace(/\\/g, '/').split('/').filter(p => p !== '' && p !== '.');
  if (!parts.length || parts.some(p => p === '..' || /^[a-zA-Z]:$/.test(p) || /[\u0000]/.test(p))) return null;
  return parts.join('/');
}

export function writeZip(entries) {
  const locals = [], central = []; let offset = 0;
  if (entries.length > 65000) fail('Too many files for one archive.');
  const now = new Date(); const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const e of entries) {
    const name = Buffer.from(cleanPath(e.name) || fail('Bad name in archive: ' + e.name), 'utf8');
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data), 'utf8');
    const packed = data.length > 64 ? deflateRawSync(data, {level: 6}) : null;
    const useDeflate = packed && packed.length < data.length; const body = useDeflate ? packed : data;
    const crc = crc32(data) >>> 0;
    if (offset + 30 + name.length + body.length > 0xffffffff) fail('The export is larger than 4 GB, which this format cannot hold.');
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(useDeflate ? 8 : 0, 8);
    lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(useDeflate ? 8 : 0, 10);
    ch.writeUInt16LE(time, 12); ch.writeUInt16LE(date, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, body); central.push(ch, name); offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// Returns [{name, data}] for files (folders are skipped); data is unpacked and checked when read. Limits: entries, bytes per file, bytes in total.
export function readZip(buf, {maxEntries = 20000, maxFile = 200 * 1048576, maxTotal = 1024 * 1048576} = {}) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) fail('That is not a zip file.');
  let e = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (u32(buf, i) === 0x06054b50) {e = i; break}
  if (e < 0) fail('That is not a zip file.');
  const count = u16(buf, e + 10), size = u32(buf, e + 12); let at = u32(buf, e + 16);
  if (count === 0xffff || at === 0xffffffff) fail('This zip uses the ZIP64 format, which is not supported. Split it into smaller archives.');
  if (count > maxEntries) fail(`The archive has more than ${maxEntries} files.`);
  if (at + size > e) fail('The zip file is damaged.');
  const out = []; let total = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > buf.length || u32(buf, at) !== 0x02014b50) fail('The zip file is damaged.');
    const flags = u16(buf, at + 8), method = u16(buf, at + 10), crc = u32(buf, at + 16), csize = u32(buf, at + 20), usize = u32(buf, at + 24);
    const nlen = u16(buf, at + 28), xlen = u16(buf, at + 30), clen = u16(buf, at + 32), lho = u32(buf, at + 42);
    const raw = buf.subarray(at + 46, at + 46 + nlen); const name = (flags & 0x0800) ? raw.toString('utf8') : utf8OrLatin1(raw);
    at += 46 + nlen + xlen + clen;
    if (name.endsWith('/') || name.endsWith('\\')) continue;
    if (/(^|\/)__MACOSX\//.test(name) || /(^|\/)\.DS_Store$/.test(name)) continue;
    if (flags & 0x0001) fail('Encrypted zip files are not supported.');
    const clean = cleanPath(name); if (!clean) fail('The archive contains an unsafe file name: ' + name.slice(0, 80));
    // A single file over the limit is listed but cannot be read, so one large video does not stop a whole import.
    if (usize > maxFile) {const msg = `larger than ${Math.round(maxFile / 1048576)} MB`; out.push({name: clean, size: usize, tooLarge: msg, get data() {throw Object.assign(new Error(`${clean.split("/").pop().slice(0, 80)} is ${msg}.`), {status: 413})}}); continue}
    if ((total += usize) > maxTotal) fail(`The archive expands to more than ${Math.round(maxTotal / 1048576)} MB.`);
    if (lho + 30 > buf.length || u32(buf, lho) !== 0x04034b50) fail('The zip file is damaged.');
    const start = lho + 30 + u16(buf, lho + 26) + u16(buf, lho + 28); const body = buf.subarray(start, start + csize);
    if (body.length !== csize) fail('The zip file is damaged.');
    if (method !== 0 && method !== 8) fail(`${clean.slice(0, 80)} uses a compression method that is not supported.`);
    // Unpacked when read, so a large archive is never all in memory at once. Sizes are already checked above.
    out.push({name: clean, size: usize, get data() {
      let data;
      if (method === 0) data = Buffer.from(body);
      else {try {data = inflateRawSync(body, {maxOutputLength: Math.max(usize, 1)})} catch {fail(`Could not unpack ${clean.slice(0, 80)}.`)}}
      if (data.length !== usize || (crc32(data) >>> 0) !== crc) fail(`${clean.slice(0, 80)} is damaged in the archive.`);
      return data;
    }});
  }
  return out;
}
