// Folio server: static web app, accounts, document storage with live updates, uploads, integrations, and the AI proxy.
// Node's standard library only (plus the Claude SDK in ai/providers/anthropic.js).
import http from 'node:http';
import {createReadStream, existsSync, statSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {timingSafeEqual} from 'node:crypto';
import {openStore, access} from './store.js';
import {sharingFor} from './sharing.js';
import {makeAuth} from './auth.js';
import {makeLimits} from './limits.js';
import {makeAI} from './ai/index.js';
import {makeFiles} from './files.js';
import {makeIntegrations, routeKey} from './integrations/index.js';
import {makeMyCalendars} from './integrations/mycalendars.js';
import {safeRequest} from './integrations/net.js';
import {exportZip, importZip} from './exchange.js';
import {combine} from './merge.js';
import {makeWorkspaces, MAIN} from './workspaces.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2'};
const PUBLIC = new Set(['/login.html', '/login.js', '/ui.css', '/favicon.svg']);
const MAX_BODY = 8 * 1024 * 1024;
const MAX_STREAMS_PER_PERSON = 12, MAX_STREAMS = 2000;   // open live-update connections (tabs), so nobody can exhaust the server
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' https:; frame-src https:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

class HttpError extends Error {constructor(status, message) {super(message); this.status = status}}
const same = (a, b) => {const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y)};

export function createApp(opts = {}) {
  const mode = opts.mode === 'desktop' ? 'desktop' : 'web';
  const dataDir = opts.dataDir || process.env.FOLIO_DATA || path.join(ROOT, 'data');
  const webDir = path.join(ROOT, 'web');
  // Workspace content to start from: your own in seed/ (never committed), else the small sample.
  const seedDir = opts.seedDir || process.env.FOLIO_SEED || (existsSync(path.join(ROOT, 'seed/data/pages.json')) ? path.join(ROOT, 'seed') : path.join(ROOT, 'sample-seed'));
  const env = opts.env || process.env;
  const secure = opts.secure ?? env.FOLIO_SECURE === '1';
  const trustProxy = env.FOLIO_TRUST_PROXY === '1';
  const store = openStore(dataDir);
  const auth = makeAuth(store, {openSignup: process.env.FOLIO_OPEN_SIGNUP === '1'});
  const ai = makeAI({mode, getApiKey: opts.getApiKey, env: opts.env, providers: opts.aiProviders});
  const localToken = mode === 'desktop' ? opts.localToken : null;
  if (mode === 'desktop' && !localToken) throw new Error('desktop mode needs a localToken');

  const streams = new Set();   // open live-update connections: {res, user}
  const limits = makeLimits();
  auth.sweep(); const sweeper = setInterval(() => auth.sweep(), 36e5); sweeper.unref?.();  // sign-in attempts, AI requests, uploads, exports... per address or person

  const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => {const i = c.indexOf('='); return i < 0 ? ['', ''] : [c.slice(0, i).trim(), decodeURIComponent(c.slice(i + 1).trim())]}));
  // Behind our own HTTPS front, the address it saw is the last one it added; earlier entries can be made up by the caller.
  const ipOf = req => (trustProxy && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress || '';
  const isHttps = req => secure || (trustProxy && req.headers['x-forwarded-proto'] === 'https');
  const sessionCookie = (req, token, maxAge) => `folio_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`;

  function userOf(req) {
    const c = cookies(req);
    if (mode === 'desktop') return c.folio_local && same(c.folio_local, localToken) ? auth.localOwner() : null;
    return auth.bySession(c.folio_session);
  }
  const limited = (kind, key, max, windowMs) => limits.hit(kind + ':' + key, max, windowMs);
  const send = (res, status, body, headers = {}) => {const s = JSON.stringify(body); res.writeHead(status, {'Content-Type': MIME['.json'], 'Cache-Control': 'no-store', ...headers}); res.end(s)};
  async function readRaw(req, max) {
    let n = 0; const chunks = [];
    for await (const c of req) {n += c.length; if (n > max) throw new HttpError(413, 'Too large.'); chunks.push(c)}
    return Buffer.concat(chunks);
  }
  async function readJson(req) {
    let n = 0; const chunks = [];
    for await (const c of req) {n += c.length; if (n > MAX_BODY) throw new HttpError(413, 'Too large.'); chunks.push(c)}
    try {return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')} catch {throw new HttpError(400, 'Bad JSON.')}
  }
  // Requests that change something must come from our own pages: a custom header (which other sites
  // cannot send without permission) and, when the browser states it, a matching origin.
  function guardWrite(req) {
    if (req.headers['x-folio'] !== '1') throw new HttpError(403, 'Refused.');
    const o = req.headers.origin; if (o) {let h = ''; try {h = new URL(o).host} catch {} if (h !== req.headers.host) throw new HttpError(403, 'Refused.')}
  }
  // Tells everyone who has the workspace open (and may read that collection) about a change.
  function publish(col, id, data, ws = MAIN) {
    const w = spaces.get(ws), policy = sharingFor(w.store,w.seedDir);
    for (const s of streams) if (s.ws === ws && access(s.user,col).read && policy.canRead(s.user,col,id)) {
      s.res.write(`data: ${JSON.stringify({col,id,data:policy.project(s.user,col,id,data)})}\n\n`);
    }
  }
  // Never include an id, title or audience in an invalidation sent to previously unauthorized tabs.
  const sharingVersions = new Map();
  function invalidate(ws,notify = () => true) {sharingVersions.set(ws,(sharingVersions.get(ws) || 0) + 1); for (const s of streams) if (s.ws === ws && notify(s.user)) s.res.write('data: {"col":"sharing"}\n\n')}
  const files = makeFiles(store, dataDir, opts.env, seedDir); files.sweepOrphans();
  const spaces = makeWorkspaces({store, files, dataDir, seedDir, env});
  // Which workspace a request is for: the tab names it (header, or ?ws= for live updates), else the last one opened.
  const wsWanted = (req, url) => {const w = req.headers['x-folio-workspace'] || url.searchParams.get('ws') || cookies(req).folio_ws || MAIN; return spaces.isId(w) ? w : MAIN};
  // Not secret (only which workspace was open last), so the page may read it to keep each workspace's settings apart.
  const wsCookie = (req, id) => `folio_ws=${id}; Path=/; SameSite=Lax; Max-Age=31536000${isHttps(req) ? '; Secure' : ''}`;
  // The workspace and the person's role in it. Not a member: refused, unless `fallback` (then their first workspace).
  // A request that does not name a workspace (only the remembered one) also falls back: that person may have left it.
  function workspaceFor(req, url, user, fallback) {
    let id = wsWanted(req, url), role = spaces.roleIn(user, id);
    if (!role && (fallback || !(req.headers['x-folio-workspace'] || url.searchParams.get('ws')))) {const first = spaces.list(user)[0]; if (first) {id = first.id; role = first.role}}
    const w = role && spaces.get(id);
    if (!w) throw new HttpError(403, fallback ? 'You are not a member of any workspace yet. Open an invite link to join one.' : 'You are not a member of this workspace.');
    return {w, user: {...user, role}};
  }
  // Connections to other services, one set per workspace, each kept in that workspace's own database.
  // integration_routes (in the first workspace's database) says which workspace a feed, GitHub address or API token
  // belongs to; one made before workspaces existed has no entry and belongs to the first workspace.
  store.db.exec('CREATE TABLE IF NOT EXISTS integration_routes (id TEXT PRIMARY KEY, ws TEXT NOT NULL)');
  const routeQ = {add: store.db.prepare('INSERT OR IGNORE INTO integration_routes (id, ws) VALUES (?, ?)'), drop: store.db.prepare('DELETE FROM integration_routes WHERE id = ?'),
    get: store.db.prepare('SELECT ws FROM integration_routes WHERE id = ?'), dropWs: store.db.prepare('DELETE FROM integration_routes WHERE ws = ?')};
  const integLimits = makeLimits(), integ = new Map();
  const appUrl = String(env.FOLIO_URL || '').replace(/\/+$/, '') || null;
  function integrationsFor(wsId) {
    if (integ.has(wsId)) return integ.get(wsId);
    const w = spaces.get(wsId); if (!w) return null;
    const i = makeIntegrations({store: w.store, seedDir: w.seedDir, publish: (col, id, data) => publish(col, id, data, wsId), nameOf: id => auth.byId(id)?.name || null, env: opts.env, request: opts.request,
      limits: integLimits, routes: {add: id => routeQ.add.run(id, wsId), drop: id => routeQ.drop.run(id)},
      // Links in notifications open the right workspace.
      link: appUrl && (id => `${appUrl}/${wsId === MAIN ? '' : '?ws=' + wsId}#p-${id}`)});
    integ.set(wsId, i); return i;
  }
  const integrations = integrationsFor(MAIN);
  // Calendars brought in from outside are read on a timer, so start the workspaces that have connections.
  for (const {ws} of store.db.prepare('SELECT DISTINCT ws FROM integration_routes').all()) if (ws !== MAIN) integrationsFor(ws);
  const myCalendars = makeMyCalendars({store, request: (t, o = {}) => (opts.request || safeRequest)(t, {allowPrivate: env.FOLIO_ALLOW_PRIVATE_URLS === '1', ...o})});

  // When someone's role changes or they are removed, their open connections must not keep the old rights.
  function kick(userId, ws) {for (const s of [...streams]) if (s.user.id === userId && (!ws || s.ws === ws)) {s.res.end(); streams.delete(s)}}

  function serveFile(res, file, cache) {
    let st; try {st = statSync(file)} catch {st = null}
    if (!st || !st.isFile()) {res.writeHead(404, {'Content-Type': 'text/plain'}); return res.end('Not found')}
    res.writeHead(200, {'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': cache});
    createReadStream(file).pipe(res);
  }
  // Shared comments: the author's name is set here, not taken from the browser. Only the author (or the owner) may
  // change or delete a comment; anyone who can comment may resolve it, and an editor may move it along with its page.
  function checkComment(store, user, id, data) {
    const cur = store.get('comments', id); const others = cur && !cur.moved && cur.by !== user.id && user.role !== 'owner';
    if (data === null) {if (others && !(cur.deleted && user.role !== 'viewer')) throw new HttpError(403, 'Only its author can delete a comment.'); return}
    if (!cur || cur.moved) return {...data, by: user.role === 'owner' && data.by ? data.by : user.id, name: user.role === 'owner' && data.name ? data.name : user.name};
    if (!others) return {...data, by: cur.by ?? data.by ?? null, name: cur.name ?? data.name};
    if (data.moved === true && user.role !== 'viewer') return {moved: true, deleted: true, at: Date.now()};
    const rest = o => JSON.stringify(Object.keys(o).filter(k => k !== 'resolved').sort().map(k => [k, o[k]]));
    if (rest(cur) !== rest(data)) throw new HttpError(403, 'Only its author can change a comment.');
    return {...cur, resolved: !!data.resolved};
  }
  const inside = (dir, rel) => {const f = path.resolve(dir, '.' + path.posix.normalize('/' + rel)); return f === dir || f.startsWith(dir + path.sep) ? f : null};

  async function api(req, res, url, user) {
    const p = url.pathname, m = req.method;
    if (m !== 'GET') guardWrite(req);

    if (p === '/api/me' && m === 'GET') {
      if (!user) return send(res, 200, {user: null, mode, setup: mode === 'web' && auth.count() === 0});
      // The workspace this tab opens: the one asked for if the person belongs to it, else their first one.
      let cur = null; try {cur = workspaceFor(req, url, user, true)} catch {}
      const body = {user: cur ? cur.user : {...user, role: null}, mode, name: cur ? spaces.nameOf(cur.w.id) : 'Folio', ws: cur ? {id: cur.w.id, name: spaces.nameOf(cur.w.id), role: cur.user.role, sharingVersion:sharingVersions.get(cur.w.id) || 0} : null, workspaces: spaces.list(user), ai: ai.status()};
      return send(res, 200, body, cur ? {'Set-Cookie': wsCookie(req, cur.w.id)} : {});
    }
    if (p === '/api/signup' && m === 'POST') {
      if (mode !== 'web') throw new HttpError(404, 'Not found.');
      if (limited('signin', ipOf(req), 10, 6e5)) throw new HttpError(429, 'Too many attempts. Wait a few minutes.');
      let u; try {u = await auth.signup(await readJson(req))} catch (e) {throw e.status ? e : new HttpError(400, e.message)}
      return send(res, 200, {user: u}, {'Set-Cookie': [sessionCookie(req, auth.newSession(u.id), 2592000), wsCookie(req, u.ws || MAIN)]});
    }
    if (p === '/api/login' && m === 'POST') {
      if (mode !== 'web') throw new HttpError(404, 'Not found.');
      if (limited('signin', ipOf(req), 10, 6e5)) throw new HttpError(429, 'Too many attempts. Wait a few minutes.');
      // Also per account, so guesses spread over many addresses still stop: 10 wrong passwords lock it for 15 minutes.
      const b = await readJson(req); const acct = 'acct:' + String(b.email || '').trim().toLowerCase().slice(0, 254);
      if (limits.full(acct, 10)) throw new HttpError(429, 'Too many wrong passwords for this account. Wait 15 minutes.');
      const u = await auth.login(b.email, b.password);
      if (!u) {limits.hit(acct, 10, 9e5); throw new HttpError(401, 'Wrong email or password.')}
      return send(res, 200, {user: u}, {'Set-Cookie': sessionCookie(req, auth.newSession(u.id), 2592000)});
    }
    if (p === '/api/logout' && m === 'POST') {
      const b = await readJson(req);
      if (b.everywhere && user && mode === 'web') auth.endAllSessions(user.id); else auth.endSession(cookies(req).folio_session);
      return send(res, 200, {ok: true}, {'Set-Cookie': sessionCookie(req, '', 0)});
    }

    if (!user) throw new HttpError(401, 'Sign in first.');

    if (p === '/api/password' && m === 'POST') {
      if (mode !== 'web') throw new HttpError(404, 'Not found.');
      if (limited('signin', 'pw:' + user.id, 10, 9e5)) throw new HttpError(429, 'Too many attempts. Wait 15 minutes.');
      const b = await readJson(req);
      try {await auth.changePassword(user.id, b.current, b.next)} catch (e) {throw e.status ? e : new HttpError(400, e.message)}
      return send(res, 200, {ok: true}, {'Set-Cookie': sessionCookie(req, auth.newSession(user.id), 2592000)});
    }
    if (p === '/api/profile' && m === 'POST') {const b = await readJson(req); if (!String(b.name || '').trim()) throw new HttpError(400, 'Enter a name.'); auth.rename(user.id, b.name); return send(res, 200, {ok: true})}

    // Workspaces: list, start a new one, open one, join one with an invite, leave one.
    if (p === '/api/workspaces' && m === 'GET') return send(res, 200, {workspaces: spaces.list(user)});
    if (p === '/api/workspaces' && m === 'POST') {
      if (limited('ws', user.id, 20, 36e5)) throw new HttpError(429, 'Too many new workspaces. Wait an hour.');
      const w = spaces.create(user, (await readJson(req)).name); return send(res, 200, {workspace: w}, {'Set-Cookie': wsCookie(req, w.id)});
    }
    if (p === '/api/workspaces/open' && m === 'POST') {
      const id = String((await readJson(req)).id || ''); if (!spaces.roleIn(user, id)) throw new HttpError(403, 'You are not a member of this workspace.');
      return send(res, 200, {ok: true}, {'Set-Cookie': wsCookie(req, id)});
    }
    if (p === '/api/workspaces/join' && m === 'POST') {
      if (mode !== 'web') throw new HttpError(404, 'Not found.');
      if (limited('signin', 'join:' + user.id, 20, 6e5)) throw new HttpError(429, 'Too many attempts. Wait a few minutes.');
      const id = auth.join(user.id, (await readJson(req)).code); return send(res, 200, {id, name: spaces.nameOf(id)}, {'Set-Cookie': wsCookie(req, id)});
    }
    if (p === '/api/workspaces/leave' && m === 'POST') {const id = String((await readJson(req)).id || ''); spaces.leave(user, id); const w = spaces.get(id); sharingFor(w.store,w.seedDir).forgetMember(user.id); kick(user.id, id); return send(res, 200, {ok: true})}

    // Everything below is about one workspace, with the person's role in that workspace.
    const cur = workspaceFor(req, url, user, false); user = cur.user;
    const W = cur.w, store = W.store, files = W.files, wsSeed = W.seedDir;
    const pub = (col, id, data) => publish(col, id, data, W.id);
    const refreshRole = () => {const role = spaces.roleIn(auth.byId(user.id),W.id); if (!role) throw new HttpError(403,'No access.'); user = {...user,role}};

    if (p === '/api/users' && m === 'GET') {
      const all = W.id === MAIN ? auth.all() : spaces.members(W.id);
      return send(res, 200, {users: all.map(u => user.role === 'owner' ? u : {id: u.id, name: u.name, role: u.role})});
    }
    if (p === '/api/workspace' && m === 'POST') {   // rename (owner)
      if (user.role !== 'owner') throw new HttpError(403, 'Only the workspace owner can do this.');
      return send(res, 200, {name: spaces.rename(W.id, (await readJson(req)).name)});
    }
    if (p === '/api/workspace' && m === 'DELETE') {
      if (user.role !== 'owner') throw new HttpError(403, 'Only the workspace owner can do this.');
      if (url.searchParams.get('confirm') !== spaces.nameOf(W.id)) throw new HttpError(400, 'Type the workspace name to confirm.');
      for (const s of [...streams]) if (s.ws === W.id) {s.res.end(); streams.delete(s)}
      integ.get(W.id)?.close(); integ.delete(W.id); routeQ.dropWs.run(W.id); spaces.remove(W.id); return send(res, 200, {ok: true}, {'Set-Cookie': wsCookie(req, MAIN)});
    }

    const sharing = sharingFor(store,wsSeed);
    if (p === '/api/sharing' && (m === 'GET' || m === 'PUT')) {
      const b = m === 'PUT' ? await readJson(req) : null;
      const id = url.searchParams.get('id'), col = url.searchParams.get('col') || 'pages';
      if (m === 'PUT') refreshRole();
      if (!/^(?:owner|data\/users\/[\w-]+\/lists\/)?(?:pages|dbs|rows)$/.test(col) || !id || !/^[\w-]{1,80}$/.test(id)) throw new HttpError(400,'Bad page address.');
      const people = W.id === MAIN ? auth.all() : spaces.members(W.id);
      const seedOwner = people.find(x => x.role === 'owner')?.id;
      const info = sharing.info(user,col,id,seedOwner);
      if (m === 'GET') return send(res,200,info);
      if (!info.canManage) throw new HttpError(403,'Only the page author can change sharing.');
      const members = b?.members, validIds = new Set(people.map(p => p.id));
      if (members !== null && (!Array.isArray(members) || members.some(id => !validIds.has(id)))) throw new HttpError(400,'Choose members of this workspace.');
      const ids = members && [...new Set(members.filter(id => id !== user.id))];
      if (info.private) {
        if (!ids) throw new HttpError(400,'Choose who to share this private page with.');
        sharing.promote(user,col,id,ids,seedOwner);
      } else sharing.setMembers(id,user.id,ids);
      invalidate(W.id); return send(res,200,sharing.info(user,'pages',id,seedOwner));
    }
    if (p === '/api/docs' && m === 'GET') {
      const col = url.searchParams.get('col'); if (!access(user, col).read) throw new HttpError(403, 'No access.');
      return send(res, 200, {docs: store.list(col).flatMap(({id,data}) => {const d = sharing.project(user,col,id,data); return d ? [{id,data:d}] : []})});
    }
    if (p === '/api/docs' && (m === 'PUT' || m === 'DELETE')) {
      const b = m === 'PUT' ? await readJson(req) : {col: url.searchParams.get('col'), id: url.searchParams.get('id')};
      refreshRole();
      if (!access(user, b.col).write) throw new HttpError(403, 'You only have view access.');
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(b.id || '')) throw new HttpError(400, 'Bad id.');
      const cur = store.get(b.col,b.id);
      // Check the stored version before a conflict, merge or comment error could disclose it.
      sharing.checkWrite(user,b.col,b.id,cur,m === 'DELETE' ? null : cur || b.data);
      if (b.col === 'comments') {const d = checkComment(store, user, b.id, m === 'DELETE' ? null : b.data && typeof b.data === 'object' && !Array.isArray(b.data) ? b.data : {}); if (d) b.data = d}
      // Do not let hard delete + recreation transfer management of a page and its children.
      if (m === 'DELETE' && b.col === 'pages' && cur && store.creator('pages',b.id) !== user.id) throw new HttpError(403,'Only the creator can permanently remove this page.');
      if (m === 'DELETE') {pub(b.col,b.id,null); store.del(b.col,b.id); if (cur && ['pages','dbs','rows'].includes(b.col) && sharing.hasRestrictions()) invalidate(W.id); return send(res,200,{ok:true})}
      if (!b.data || typeof b.data !== 'object' || Array.isArray(b.data)) throw new HttpError(400, 'Bad document.');
      const original = sharing.current(b.col,b.id);
      const visible = original && sharing.project(user,b.col,b.id,original);
      // A save that names the version it builds on is refused when someone saved a newer one meanwhile.
      if (b.expect != null && b.base == null && !Array.isArray(b.fields)) {if (cur && !cur.moved && (cur.updatedAt || 0) !== Number(b.expect)) return send(res, 409, {error: 'Someone saved this first.', code: 'conflict', doc: visible})}
      // Saves that say what they changed (and, for page text, what they started from) are merged with whatever
      // others saved meanwhile, so people working at the same time never overwrite each other.
      if (b.base != null && typeof b.base !== 'string') throw new HttpError(400, 'Bad base.');
      const {doc, merged, clash} = combine(cur, b.data, {base: b.base, fields: Array.isArray(b.fields) ? b.fields.slice(0, 200) : undefined, props: Array.isArray(b.props) ? b.props.slice(0, 500) : undefined});
      // _rev counts saves of this document on the server, so browsers can tell which version is newer
      // (their clocks may disagree). Reading, merging and storing happen without a pause in between.
      const saved = {...doc, _rev: (cur && !cur.moved ? Number(cur._rev) || 0 : 0) + 1};
      if (visible && visible !== original) for (const k of Object.keys(original)) {
        if (!(k in saved) && !cur) continue; // an absent seed field is inherited, not erased
        if (visible[k] === original[k] || saved[k] === original[k]) continue;
        if (JSON.stringify(saved[k]) === JSON.stringify(visible[k])) saved[k] = original[k];
        else throw new HttpError(403,'This field contains a restricted reference.');
      }
      sharing.checkWrite(user,b.col,b.id,cur,saved);
      const structural = ['pages','dbs','rows'].includes(b.col) && ((original && ['moved','parent','db','page','root','seedRows'].some(k => (original[k] ?? null) !== (saved[k] ?? null))) || (!original && sharing.restricted(b.col,b.id,saved)));
      store.put(b.col,b.id,saved,user.id);
      pub(b.col,b.id,saved);
      // Moving or deleting only changes who can see what where some page is restricted; elsewhere, no tab needs to reload.
      if (structural && sharing.hasRestrictions()) invalidate(W.id,u => original || !sharing.canRead(u,b.col,b.id));
      integrationsFor(W.id)?.onChange(b.col,b.id,saved,user.id);
      return send(res,200,{ok:true,rev:saved._rev,...(merged ? {merged:true,clash,doc:sharing.project(user,b.col,b.id,saved)} : {})});
    }
    if (p === '/api/events' && m === 'GET') {
      let mine = 0; for (const x of streams) if (x.user.id === user.id) mine++;
      if (mine >= MAX_STREAMS_PER_PERSON || streams.size >= MAX_STREAMS) throw new HttpError(429, 'Too many open tabs. Close some and reload.');
      res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no'});
      res.write('retry: 2000\n\n');
      if (url.searchParams.has('sharing') && url.searchParams.get('sharing') !== String(sharingVersions.get(W.id) || 0)) res.write('data: {"col":"sharing"}\n\n');
      const s = {res, user, ws: W.id}; streams.add(s);
      const beat = setInterval(() => res.write(': keep-alive\n\n'), 25000);
      req.on('close', () => {clearInterval(beat); streams.delete(s)});
      return;
    }
    // Calendars this person connected for their own Upcoming events. Nobody else can see or read them.
    if (p === '/api/calendars' && m === 'GET') return send(res, 200, {calendars: myCalendars.list(user), kinds: myCalendars.kinds()});
    if (p === '/api/calendars' && m === 'POST') {if (limited('cal', user.id, 120, 6e5)) throw new HttpError(429, 'Too many calendar requests. Wait a few minutes.'); return send(res, 200, await myCalendars.add(user, await readJson(req)))}
    if (p === '/api/calendars' && m === 'DELETE') return send(res, 200, myCalendars.remove(user, url.searchParams.get('id')));
    if (p === '/api/calendars/events' && m === 'GET') {
      if (limited('cal', user.id, 120, 6e5)) throw new HttpError(429, 'Too many calendar requests. Wait a few minutes.');
      return send(res, 200, {events: await myCalendars.events(user, url.searchParams.get('id'), url.searchParams.get('from'), url.searchParams.get('to'))});
    }
    if (p === '/api/ai' && m === 'POST') {
      if (limited('ai', user.id, 40, 3e5)) throw new HttpError(429, 'Too many AI requests. Wait a few minutes.');
      const body = await readJson(req);
      res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no'});
      const ac = new AbortController(); res.on('close', () => {if (!res.writableEnded) ac.abort()});
      await ai.run(body, (event, data) => {if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)}, ac.signal);
      return res.end();
    }

    // Uploads. The body is the file itself; a file marked private is served to its uploader only.
    if (p === '/api/files' && m === 'POST') {
      if (user.role === 'viewer') throw new HttpError(403, 'You only have view access.');
      if (limited('upload', user.id, 120, 6e5)) throw new HttpError(429, 'Too many uploads. Wait a few minutes.');
      if (Number(req.headers['content-length']) > files.maxBytes) throw new HttpError(413, `The file is larger than ${files.maxBytes / 1048576} MB.`);
      const bytes = await readRaw(req, files.maxBytes); refreshRole();
      if (user.role === 'viewer') throw new HttpError(403,'You only have view access.');
      return send(res, 200, files.add(user, url.searchParams.get('name'), bytes, url.searchParams.get('private') === '1', url.searchParams.get('col'), url.searchParams.get('doc')));
    }
    if (p === '/api/files' && m === 'DELETE') {
      const f = files.get(url.searchParams.get('id')); if (!files.mayDelete(user, f)) throw new HttpError(404, 'Not found.');
      files.remove(f); return send(res, 200, {ok: true});
    }
    // Export: everything this person may read (never anyone else's private pages). Import: a zip, added as new pages.
    if (p === '/api/export' && m === 'GET') {
      if (limited('move', user.id, 20, 6e5)) throw new HttpError(429, 'Too many exports. Wait a few minutes.');
      const {zip} = exportZip({store, files, dataDir: W.id === MAIN ? dataDir : path.dirname(W.seedDir), seedDir: wsSeed, user, name: spaces.nameOf(W.id)});
      res.writeHead(200, {'Content-Type': 'application/zip', 'Content-Length': zip.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `attachment; filename="folio-export-${new Date().toISOString().slice(0, 10)}.zip"`});
      return res.end(zip);
    }
    if (p === '/api/import' && m === 'POST') {
      if (user.role === 'viewer') throw new HttpError(403, 'You only have view access.');
      if (limited('move', user.id, 20, 6e5)) throw new HttpError(429, 'Too many imports. Wait a few minutes.');
      const max = Math.max(1, Number(process.env.FOLIO_MAX_IMPORT_MB) || 1024) * 1048576;
      if (Number(req.headers['content-length']) > max) throw new HttpError(413, `The archive is larger than ${max / 1048576} MB.`);
      const bytes = await readRaw(req, max); refreshRole();
      if (user.role === 'viewer') throw new HttpError(403,'You only have view access.');
      // All or nothing: if the archive fails halfway, nothing of it is kept, and others are only told about what was kept.
      const later = []; const out = store.tx(() => importZip({store, files, user, publish: (...a) => later.push(a), bytes, into: url.searchParams.get('into'), limits: {maxTotal: max * 5, maxFile: Math.max(files.maxBytes, 50 * 1048576)}}));
      for (const a of later) pub(...a);
      return send(res, 200, out);
    }
    // Connections to other services: the owner's to manage.
    if (p.startsWith('/api/integrations')) {
      if (user.role !== 'owner') throw new HttpError(403, 'Only the workspace owner can do this.');
      const out = await integrationsFor(W.id).admin(req, url, user, readJson); if (out) return send(res, 200, out);
    }

    // Owner only from here: people and invitations.
    if (p.startsWith('/api/admin/')) {
      if (user.role !== 'owner' || mode !== 'web') throw new HttpError(403, 'Only the workspace owner can do this.');
      if (p === '/api/admin/invites' && m === 'GET') return send(res, 200, {invites: auth.invites(W.id)});
      if (p === '/api/admin/invites' && m === 'POST') {const b = await readJson(req); return send(res, 200, {code: auth.newInvite(b.role, W.id)})}
      if (p === '/api/admin/invites' && m === 'DELETE') {auth.dropInvite(url.searchParams.get('code'), W.id); return send(res, 200, {ok: true})}
      if (p === '/api/admin/role' && m === 'POST') {
        const b = await readJson(req); if (!['member', 'viewer'].includes(b.role)) throw new HttpError(400, 'Bad role.');
        if (W.id === MAIN) auth.setRole(b.id, b.role); else spaces.setRole(W.id, b.id, b.role);
        kick(b.id, W.id); return send(res, 200, {ok: true});
      }
      if (p === '/api/admin/remove' && m === 'POST') {
        const b = await readJson(req); const r = W.id === MAIN ? auth.remove(b.id) : spaces.removeMember(W.id, b.id);
        if (!r) throw new HttpError(400, 'That person cannot be removed.');
        sharing.forgetMember(b.id); kick(b.id, r === 'deleted' ? undefined : W.id); if (r === 'deleted') myCalendars.forget(b.id); return send(res, 200, {ok: true});
      }
    }
    throw new HttpError(404, 'Not found.');
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'same-origin'); res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin'); res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    try {
      const url = new URL(req.url, 'http://x'); let p; try {p = decodeURIComponent(url.pathname)} catch {throw new HttpError(400, 'Bad address.')}
      if (/[\\\0]/.test(p) || p.split('/').some((v,i) => v === '..' || v === '.' || (!v && i > 0 && p !== '/'))) throw new HttpError(404,'Not found.');
      // The desktop app answers only requests addressed to this machine (blocks DNS-rebinding tricks).
      if (mode === 'desktop' && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) throw new HttpError(403, 'Refused.');
      // For monitoring: says only whether the server and its database answer.
      if (p === '/healthz') {try {store.setting('health'); return send(res, 200, {ok: true})} catch {return send(res, 503, {ok: false})}}
      // Addresses other services call (calendar feeds, GitHub, the token API) carry their own secret.
      if (p.startsWith('/cal/') || p.startsWith('/hooks/') || p.startsWith('/api/v1/')) {
        const key = routeKey(req, url); const owner = integrationsFor((key && routeQ.get.get(key)?.ws) || MAIN);
        if (owner && await owner.outside(req, res, url, ipOf(req), readRaw)) return;
        throw new HttpError(404, 'Not found.');
      }
      const user = userOf(req);
      if (p.startsWith('/api/')) return await api(req, res, url, user);
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Not allowed.');
      if (PUBLIC.has(p)) return serveFile(res, path.join(webDir, p), 'no-cache');
      // Everything else, including workspace content and images, needs a signed-in person.
      if (!user) {
        if (p === '/' || p.endsWith('.html')) {res.writeHead(302, {Location: '/login.html'}); return res.end()}
        throw new HttpError(401, 'Sign in first.');
      }
      if (p.startsWith('/files/')) {
        // Looked up in the workspace this browser has open, then in the person's other workspaces
        // (a page open in another tab may show a file from there). File ids cannot be guessed.
        const id = p.slice(7);
        for (const w of spaces.forUser(user)) {
          const f = w.files.get(id); if (f) {if (!w.files.mayRead({...user,role:spaces.roleIn(user,w.id)},f)) break; return w.files.serve(res,f)}
        }
        throw new HttpError(404, 'Not found.');
      }
      if (p.startsWith('/data/') || p.startsWith('/img/')) {
        const {w,user:reader} = workspaceFor(req,url,user,false), policy = sharingFor(w.store,w.seedDir);
        if (p === '/data/pages.json' || p === '/data/dbs.json') {
          const col = p === '/data/pages.json' ? 'pages' : 'dbs';
          return send(res,200,[...policy.seed[col].values()].map(d => policy.project(reader,col,d.id,d)).filter(Boolean));
        }
        if (p === '/data/users.json' || /^\/img\/pk\/(?:index|\d+)\.json$/.test(p)) return send(res,200,w.files.seedIndex(reader,p));
        if (p.startsWith('/img/') && w.files.mayReadSeed(reader,p)) {res.setHeader('Content-Security-Policy',"sandbox; default-src 'none'"); return serveFile(res,inside(w.seedDir,p.slice(1)),'private, no-store')}
        throw new HttpError(404,'Not found.');
      }
      const f = inside(webDir, p === '/' ? 'index.html' : p.slice(1));
      if (!f) throw new HttpError(404, 'Not found.');
      return serveFile(res, f, 'no-cache');
    } catch (e) {
      if (!e.status) console.error('[server]', e);
      if (res.headersSent) return res.end();
      send(res, e.status || 500, {error: e.status ? e.message : 'Something went wrong.'});
    }
  });
  // A caller that sends its headers very slowly must not hold a connection open for long.
  server.headersTimeout = 20000; server.keepAliveTimeout = 65000;
  // Stops taking requests, ends live connections, lets running requests finish (up to waitMs), then closes the database.
  function shutdown(waitMs = 8000) {
    return new Promise(resolve => {
      const t = setTimeout(() => server.closeAllConnections(), waitMs); t.unref?.();
      server.close(() => {clearTimeout(t); resolve()});
      for (const s of streams) s.res.end(); streams.clear(); server.closeIdleConnections();
    });
  }
  server.on('close', () => {clearInterval(sweeper); limits.close(); for (const i of integ.values()) i.close(); integLimits.close(); for (const s of streams) s.res.end(); spaces.close(); store.close()});
  return {server, store, auth, ai, files, integrations, spaces, shutdown};
}
