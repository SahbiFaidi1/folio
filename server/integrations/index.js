// Integrations: how the workspace talks to other services. One record per connection, managed by the owner.
//   feed    calendar out   GET  /cal/<secret>.ics
//   ics     calendar in    a calendar link read on a timer
//   hook    notify out     Slack or signed JSON on changes
//   github  GitHub in      POST /hooks/github/<id>
//   token   API            Authorization: Bearer <token> on /api/v1/...
// Everything here works on the shared part of one workspace only. Secrets are shown once, when created.
// The server makes one of these per workspace; `routes` records which workspace a feed, GitHub address or token
// belongs to, so a call from outside (which carries only its secret) reaches the right one.
import {randomBytes, createHash} from 'node:crypto';
import {makeWorkspace, newDocId} from './workspace.js';
import {safeRequest} from './net.js';
import {toICS, parseICS, applyEvents, dateProp} from './calendar.js';
import {makeHooks, describe, EVENTS} from './hooks.js';
import {GITHUB_DB, verify, toRow, rowId} from './github.js';
import {makeLimits} from '../limits.js';

const sha = s => createHash('sha256').update(s).digest('hex');
const secret = (n = 24) => randomBytes(n).toString('base64url');
const err = (status, message) => Object.assign(new Error(message), {status});
const KINDS = ['feed', 'ics', 'hook', 'github', 'token'];

// The record a call from outside names, read from its address or token (null: not such a call).
export function routeKey(req, url) {
  const p = url.pathname; let k = p.match(/^\/cal\/([A-Za-z0-9_-]{20,60})\.ics$/); if (k) return sha(k[1]).slice(0, 24);
  k = p.match(/^\/hooks\/github\/([A-Za-z0-9_-]{8,40})$/); if (k) return k[1];
  const bearer = p.startsWith('/api/v1/') && String(req.headers.authorization || '').match(/^Bearer (folio_[A-Za-z0-9_-]{20,80})$/)?.[1];
  return bearer ? sha(bearer).slice(0, 24) : null;
}

export function makeIntegrations({store, seedDir, publish, nameOf, env = process.env, request: rawRequest = safeRequest, link, limits: sharedLimits, routes}) {
  const request = (target, o = {}) => rawRequest(target, {allowPrivate: env.FOLIO_ALLOW_PRIVATE_URLS === '1', ...o});
  store.db.exec('CREATE TABLE IF NOT EXISTS integrations (id TEXT PRIMARY KEY, kind TEXT NOT NULL, config TEXT NOT NULL, created INTEGER NOT NULL, by TEXT)');
  const q = sql => store.db.prepare(sql);
  const ws = makeWorkspace(store, seedDir, publish);
  const baseUrl = String(env.FOLIO_URL || '').replace(/\/+$/, '') || null;
  const tz = env.FOLIO_TZ || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const all = kind => q('SELECT * FROM integrations WHERE kind = ? ORDER BY created').all(kind).map(r => ({id: r.id, kind: r.kind, created: r.created, ...JSON.parse(r.config)}));
  const one = (id, kind) => {const r = q('SELECT * FROM integrations WHERE id = ? AND kind = ?').get(id, kind); return r ? {id: r.id, kind: r.kind, created: r.created, ...JSON.parse(r.config)} : null};
  const save = (id, kind, config, by) => {q('INSERT INTO integrations (id, kind, config, created, by) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET config = excluded.config').run(id, kind, JSON.stringify(config), Date.now(), by || null); routes?.add(id)};
  const drop = id => {q('DELETE FROM integrations WHERE id = ?').run(id); routes?.drop(id)};
  const patch = (c, extra) => {const {id, kind, created, ...config} = {...c, ...extra}; save(id, kind, config)};
  // Never dispatch a queued payload whose current, public projection no longer matches.
  function eventVisible(ev) {
    const col = {page:'pages', row:'rows', comment:'comments'}[ev.type];
    const now = describe(col,ev.id,ws.project(col,ev.id,store.get(col,ev.id)),ev.by);
    return !!now && ['event','title','page','database'].every(k => now[k] === ev[k]);
  }
  const hooks = makeHooks({list: () => all('hook'), nameOf, allowed: eventVisible, linkTo: link || (baseUrl ? id => `${baseUrl}/#p-${id}` : null), delayMs: Number(env.FOLIO_HOOK_DELAY_MS) || 20000, request});
  // Limits are shared by every workspace's connections, so more workspaces do not mean more tries for a caller.
  const limits = sharedLimits || makeLimits(); const limited = (key, max, windowMs) => limits.hit(key, max, windowMs);
  const needDb = id => {const d = ws.database(String(id || '')); if (!d) throw err(400, 'Choose a database.'); return d};

  async function syncCalendar(imp) {
    try {
      if (!ws.database(imp.db)) throw err(404,'Database unavailable.');
      const r = await request(imp.url, {maxBytes: 3145728});
      if (!ws.database(imp.db)) throw err(404,'Database unavailable.');
      if (r.status !== 200) throw new Error(`The calendar address answered ${r.status}.`);
      const res = applyEvents(ws, imp, parseICS(r.body.toString('utf8'), tz));
      patch(imp, {last: Date.now(), error: null, count: res.total}); return res;
    } catch (e) {patch(imp, {last: Date.now(), error: String(e.message || e).slice(0, 200)}); throw err(502, e.message || 'The calendar could not be read.')}
  }
  const everyMs = Math.max(1, Number(env.FOLIO_CALENDAR_SYNC_MIN) || 15) * 60000;
  const timer = setInterval(() => {for (const imp of all('ics')) syncCalendar(imp).catch(() => {})}, everyMs); timer.unref?.();

  // What the settings screen may know about a connection: never its secret.
  const view = c => ({id: c.id, kind: c.kind, created: c.created, name: c.name || null, db: c.db && ws.database(c.db) ? c.db : null, dbTitle: c.db ? ws.database(c.db)?.title || '(unavailable)' : null,
    ...(c.kind === 'ics' ? {host: (() => {try {return new URL(c.url).host} catch {return ''}})(), last: c.last || null, error: c.error || null, count: c.count ?? null} : {}),
    ...(c.kind === 'hook' ? {type: c.type, host: (() => {try {return new URL(c.url).host} catch {return ''}})(), events: c.events} : {}),
    ...(c.kind === 'token' ? {role: c.role, lastUsed: c.lastUsed || null} : {})});

  async function create(b, user) {
    const kind = String(b.kind || ''); const id = secret(9); const name = String(b.name || '').trim().slice(0, 60) || null;
    if (kind === 'feed') {
      const d = needDb(b.db); if (!dateProp(d.sources[0]?.schema)) throw err(400, 'That database has no date property.');
      const token = secret(); save(sha(token).slice(0, 24), 'feed', {db: d.id, name}, user.id); return {path: `/cal/${token}.ics`};
    }
    if (kind === 'ics') {
      const d = needDb(b.db); if (!dateProp(d.sources[0]?.schema)) throw err(400, 'That database has no date property.');
      let u; try {u = new URL(String(b.url || '').replace(/^webcal:/i, 'https:'))} catch {throw err(400, 'Enter the calendar\'s .ics address.')}
      const imp = {id, kind: 'ics', db: d.id, url: u.href, name}; save(id, 'ics', {db: d.id, url: u.href, name}, user.id);
      try {return {id, ...(await syncCalendar(imp))}} catch (e) {drop(id); throw e}
    }
    if (kind === 'hook') {
      const type = b.type === 'slack' ? 'slack' : 'json'; let u; try {u = new URL(String(b.url || ''))} catch {throw err(400, 'Enter the address to notify.')}
      if (u.protocol !== 'https:' && env.FOLIO_ALLOW_PRIVATE_URLS !== '1') throw err(400, 'The address must start with https://');
      const events = (Array.isArray(b.events) ? b.events : EVENTS).filter(e => EVENTS.includes(e)); if (!events.length) throw err(400, 'Choose at least one kind of change.');
      const s = type === 'json' ? secret() : null; save(id, 'hook', {type, url: u.href, events, secret: s, name}, user.id);
      return {id, ...(s ? {secret: s} : {})};
    }
    if (kind === 'github') {
      const page = newDocId(), db = newDocId(); const s = secret();
      ws.putDb(db, {...GITHUB_DB, parent: page}, user.id);
      ws.putPage(page, {title: name || 'GitHub', icon: '🐙', content: `Issues and pull requests arrive here from GitHub.\n\n<database url="collection://${db}" inline="false">GitHub</database>`}, user.id);
      save(id, 'github', {db, page, secret: s, name}, user.id); return {id, path: `/hooks/github/${id}`, secret: s};
    }
    if (kind === 'token') {
      const role = b.role === 'viewer' ? 'viewer' : 'member'; const token = 'folio_' + secret(30);
      save(sha(token).slice(0, 24), 'token', {role, name}, user.id); return {token};
    }
    throw err(400, 'Unknown kind of connection.');
  }

  // /api/integrations...: owner only (checked by the caller).
  async function admin(req, url, user, readJson) {
    const p = url.pathname, m = req.method;
    if (p === '/api/integrations' && m === 'GET') return {connections: KINDS.flatMap(k => all(k)).map(view), databases: ws.databases().map(d => ({id: d.id, title: d.title || 'Untitled', dated: !!dateProp(d.sources[0]?.schema)})), baseUrl};
    if (p === '/api/integrations' && m === 'POST') return create(await readJson(req), user);
    if (p === '/api/integrations' && m === 'DELETE') {const id = String(url.searchParams.get('id') || ''); if (q('SELECT 1 FROM integrations WHERE id = ?').get(id)) drop(id); return {ok: true}}
    if (p === '/api/integrations/sync' && m === 'POST') {const imp = one(String(url.searchParams.get('id') || ''), 'ics'); if (!imp) throw err(404, 'Not found.'); return syncCalendar(imp)}
    if (p === '/api/integrations/test' && m === 'POST') {
      const h = one(String(url.searchParams.get('id') || ''), 'hook'); if (!h) throw err(404, 'Not found.');
      const e = await hooks.deliver(h, {event: 'test', type: 'page', id: 'test', title: 'Test from Folio', by: user.name, at: new Date().toISOString()});
      if (e) throw err(502, e); return {ok: true};
    }
    return null;
  }

  // Addresses other services call. They carry their own secret instead of a signed-in person.
  async function outside(req, res, url, ip, readRaw) {
    const p = url.pathname, m = req.method;
    let k = p.match(/^\/cal\/([A-Za-z0-9_-]{20,60})\.ics$/);
    if (k && (m === 'GET' || m === 'HEAD')) {
      if (limited('cal/' + ip, 120, 6e5)) throw err(429, 'Too many requests.');
      const feed = one(sha(k[1]).slice(0, 24), 'feed'); const d = feed && ws.database(feed.db); if (!d) throw err(404, 'Not found.');
      const body = toICS(feed.name || d.title || 'Folio', ws.rows(d.id, 0), dateProp(d.sources[0]?.schema));
      res.writeHead(200, {'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, no-store', 'Content-Length': Buffer.byteLength(body)}); res.end(m === 'HEAD' ? undefined : body); return true;
    }
    k = p.match(/^\/hooks\/github\/([A-Za-z0-9_-]{8,40})$/);
    if (k && m === 'POST') {
      if (limited('gh/' + ip, 600, 6e5)) throw err(429, 'Too many requests.');
      const conn = one(k[1], 'github'); const raw = await readRaw(req, 1048576);
      if (!conn || !verify(conn.secret, raw, req.headers['x-hub-signature-256'])) throw err(401, 'Bad signature.');
      let payload; try {payload = JSON.parse(raw.toString('utf8'))} catch {throw err(400, 'Bad JSON.')}
      const r = toRow(String(req.headers['x-github-event'] || ''), payload);
      if (r && ws.database(conn.db)) ws.putRow(rowId(conn.id, r.key), {db: conn.db, src: 0, title: r.title, props: r.props, deleted: r.deleted}, 'integration:github');
      res.writeHead(200, {'Content-Type': 'application/json'}); res.end(JSON.stringify({ok: true, stored: !!r})); return true;
    }
    if (p.startsWith('/api/v1/')) {
      const bearer = String(req.headers.authorization || '').match(/^Bearer (folio_[A-Za-z0-9_-]{20,80})$/)?.[1];
      const tok = bearer && one(sha(bearer).slice(0, 24), 'token'); if (!tok) throw err(401, 'A valid API token is needed.');
      if (limited('tok/' + tok.id, 120, 6e4)) throw err(429, 'Too many requests. Wait a minute.');
      if (!tok.lastUsed || Date.now() - tok.lastUsed > 6e4) patch(tok, {lastUsed: Date.now()});
      const out = await api(req, url, tok, readRaw);
      res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}); res.end(JSON.stringify(out)); return true;
    }
    return false;
  }

  // The API: shared pages, databases and rows. A viewer token can only read.
  async function api(req, url, tok, readRaw) {
    const seg = url.pathname.slice('/api/v1/'.length).split('/').filter(Boolean); const m = req.method; const by = 'integration:api';
    const body = async () => {if (tok.role !== 'member') throw err(403, 'This token can only read.'); try {const j = JSON.parse((await readRaw(req, 1048576)).toString('utf8') || '{}'); if (!j || typeof j !== 'object' || Array.isArray(j)) throw 0; return j} catch (e) {throw e.status ? e : err(400, 'Bad JSON.')}};
    const cleanProps = (schema, props) => {
      if (props == null) return {}; if (typeof props !== 'object' || Array.isArray(props)) throw err(400, 'props must be an object.');
      const title = Object.entries(schema).find(([, s]) => s.type === 'title')?.[0];
      for (const k of Object.keys(props)) if (!schema[k] || k === title) throw err(400, `Unknown property: ${k}`);
      if (JSON.stringify(props).length > 20000) throw err(400, 'props is too large.'); return props;
    };
    if (seg[0] === 'databases' && seg.length === 1 && m === 'GET') return {databases: ws.databases().map(d => ({id: d.id, title: d.title}))};
    if (seg[0] === 'databases' && seg[1]) {
      const d = ws.database(seg[1]); if (!d) throw err(404, 'No such database.'); const schema = d.sources[0]?.schema || {};
      if (seg.length === 2 && m === 'GET') return {id: d.id, title: d.title, properties: Object.fromEntries(Object.entries(schema).map(([k, s]) => [k, {type: s.type, ...(s.options ? {options: s.options.map(o => o.name)} : {})}])), views: (d.sources[0]?.views || []).map(v => ({name: v.name, type: v.type}))};
      if (seg[2] === 'rows' && seg.length === 3 && m === 'GET') return {rows: ws.rows(d.id, 0).map(r => ({id: r.id, title: r.title, props: r.props}))};
      if (seg[2] === 'rows' && seg.length === 3 && m === 'POST') {const b = await body(); const id = newDocId(); ws.putRow(id, {db: d.id, src: 0, title: b.title, props: cleanProps(schema, b.props)}, by); return {id}}
    }
    if (seg[0] === 'rows' && seg[1] && seg.length === 2 && (m === 'PATCH' || m === 'DELETE')) {
      const r = /^[A-Za-z0-9_-]{1,80}$/.test(seg[1]) ? ws.row(seg[1]) : null; const d = r && ws.database(r.db); if (!r || !d) throw err(404, 'No such row. Only rows created or edited in this workspace can be changed.');
      const b = m === 'DELETE' ? (tok.role === 'member' ? {deleted: true} : await body()) : await body();
      ws.putRow(r.id, {db: r.db, src: r.src, title: b.title ?? r.title, props: {...r.props, ...cleanProps(d.sources[r.src]?.schema || {}, b.props)}, deleted: b.deleted ?? r.deleted, ext: r.ext}, by); return {id: r.id};
    }
    if (seg[0] === 'pages' && seg.length === 1 && m === 'GET') return {pages: ws.pages().map(p => ({id: p.id, title: p.title, parent: p.parent}))};
    if (seg[0] === 'pages' && seg.length === 2 && m === 'GET') {const p = ws.pages().find(x => x.id === seg[1]); if (!p) throw err(404, 'No such page.'); return p}
    if (seg[0] === 'pages' && seg.length === 1 && m === 'POST') {
      const b = await body(); if (String(b.content || '').length > 500000) throw err(400, 'content is too large.');
      if (b.parent && !ws.pages().some(x => x.id === b.parent)) throw err(400, 'No such parent page.');
      const id = newDocId(); ws.putPage(id, {title: b.title, content: b.content, icon: typeof b.icon === 'string' ? b.icon.slice(0, 8) : null, parent: b.parent}, by); return {id};
    }
    throw err(404, 'Not found.');
  }

  return {admin, outside, onChange: (col,id,data,by) => {if (['pages','rows','comments'].includes(col)) hooks.onChange(col,id,ws.project(col,id,data),by)}, syncCalendar, workspace: ws, ids: () => q('SELECT id FROM integrations').all().map(r => r.id), close() {clearInterval(timer); if (!sharedLimits) limits.close(); hooks.close()}};
}
