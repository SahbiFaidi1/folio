// Outbound requests to addresses people type in (calendar links, webhook addresses).
// A server that fetches whatever it is told can be pointed at its own network, so every request here:
// uses https, refuses addresses on private, loopback and link-local networks (checked on the address actually
// connected to, not just the name), follows at most three redirects with the same checks, and has a size and time limit.
import https from 'node:https';
import http from 'node:http';
import dns from 'node:dns';
import net from 'node:net';

export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const s = ip.toLowerCase();
  if (s.startsWith('::ffff:')) return isPrivateAddress(s.slice(7));
  return s === '::' || s === '::1' || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe8') || s.startsWith('fe9') || s.startsWith('fea') || s.startsWith('feb') || s.startsWith('ff') || s.startsWith('64:ff9b:') || s.startsWith('2001:db8:');
}
const fail = (code, message) => Object.assign(new Error(message), {code});

export function safeRequest(target, {method = 'GET', headers = {}, body = null, maxBytes = 2097152, timeoutMs = 15000, allowPrivate = process.env.FOLIO_ALLOW_PRIVATE_URLS === '1', redirects = 3} = {}) {
  return new Promise((resolve, reject) => {
    let u; try {u = new URL(target)} catch {return reject(fail('bad_url', 'That is not a valid address.'))}
    if (u.protocol !== 'https:' && !(allowPrivate && u.protocol === 'http:')) return reject(fail('bad_url', 'The address must start with https://'));
    if (u.username || u.password) return reject(fail('bad_url', 'Addresses with a name and password in them are not accepted.'));
    const lookup = (host, opts, cb) => dns.lookup(host, opts, (err, address, family) => {
      if (err) return cb(err);
      const list = Array.isArray(address) ? address : [{address, family}];
      if (!allowPrivate && list.some(a => isPrivateAddress(a.address))) return cb(fail('private_address', 'That address points to a private network.'));
      cb(null, address, family);
    });
    if (!allowPrivate && net.isIP(u.hostname.replace(/^\[|\]$/g, '')) && isPrivateAddress(u.hostname.replace(/^\[|\]$/g, ''))) return reject(fail('private_address', 'That address points to a private network.'));
    const req = (u.protocol === 'https:' ? https : http).request(u, {method, lookup, headers: {'User-Agent': 'Folio', Accept: '*/*', ...headers, ...(body ? {'Content-Length': Buffer.byteLength(body)} : {})}}, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects <= 0 || method !== 'GET') return reject(fail('redirect', 'The address redirects too many times.'));
        return resolve(safeRequest(new URL(res.headers.location, u).href, {method, headers, maxBytes, timeoutMs, allowPrivate, redirects: redirects - 1}));
      }
      const chunks = []; let n = 0;
      res.on('data', c => {n += c.length; if (n > maxBytes) {req.destroy(fail('too_large', 'The answer is too large.'))} else chunks.push(c)});
      res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      res.on('error', reject);
    });
    req.setTimeout(timeoutMs, () => req.destroy(fail('timeout', 'The address took too long to answer.')));
    req.on('error', e => reject(e.code ? e : fail('offline', 'The address could not be reached.')));
    req.end(body || undefined);
  });
}
