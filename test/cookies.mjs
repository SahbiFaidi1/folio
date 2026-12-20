// A small cookie jar for tests: keeps every cookie the server sets (session, open workspace), drops cleared ones.
export function merge(cookie, res) {
  const jar = new Map(String(cookie || '').split('; ').filter(Boolean).map(c => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)]));
  for (const sc of res.headers.getSetCookie?.() || []) {const [nv] = sc.split(';'); const i = nv.indexOf('='); const k = nv.slice(0, i), v = nv.slice(i + 1); if (v) jar.set(k, v); else jar.delete(k)}
  return [...jar].map(([k, v]) => k + '=' + v).join('; ');
}
