// Page ACLs are server metadata, not editable document fields. Every restriction on the path
// must allow the reader. A null reader means a workspace-wide connection, never a member.
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {access} from './store.js';
import {embeddedRows} from './embedded-rows.js';

const policies = new WeakMap();
const kinds = ['pages', 'dbs', 'rows'];
const shared = new Set([...kinds, 'comments', 'library']);
const parse = (v, fallback) => {try {return typeof v === 'string' ? JSON.parse(v) : v ?? fallback} catch {return fallback}};
const fail = (status, message) => {throw Object.assign(new Error(message), {status})};
const ref = (col, d) => col === 'rows' ? d?.db : col === 'comments' ? d?.page : d?.parent;
export function sharingFor(store, seedDir) {
  if (policies.has(store)) return policies.get(store);
  const seed = {pages: new Map(), dbs: new Map(), rows: new Map()};
  for (const col of ['pages', 'dbs']) {
    const f = path.join(seedDir, 'data', col + '.json'); if (!existsSync(f)) continue;
    for (const d of JSON.parse(readFileSync(f, 'utf8'))) {
      seed[col].set(d.id, d);
      if (col === 'dbs') for (const s of d.sources || []) for (const r of s.rows || []) seed.rows.set(r.id, {...r, db: d.id});
    }
  }
  let version = -1, packedVersion = -1; const docs = new Map(), packed = new Map();
  function current(col, id) {
    if (version !== store.revision) {docs.clear(); version = store.revision}
    const key = col + '/' + id;
    if (!docs.has(key)) {
      const s = seed[col]?.get(id), o = store.get(col, id); const d = o && s ? {...s, ...o} : o || s;
      if (d) docs.set(key, d); else if (docs.size < 50000) docs.set(key, null);
      return d;
    }
    return docs.get(key);
  }
  // Older databases can hold rows inside their document rather than in the rows collection.
  function packedIn(id) {
    if (packedVersion !== store.dbRevision) {
      packed.clear(); packedVersion = store.dbRevision;
      for (const {id: db, data} of store.list('dbs')) {
        for (const {id} of embeddedRows(db,data)) {if (!packed.has(id)) packed.set(id,new Set()); packed.get(id).add(db)}
      }
    }
    return packed.get(id);
  }
  const aclQ = store.db.prepare('SELECT author,members FROM page_shares WHERE id=?');
  const anyAcl = store.db.prepare('SELECT 1 FROM page_shares LIMIT 1');
  const hasRestrictions = () => !!anyAcl.get();
  const acl = id => {const a = aclQ.get(id); return a && {author:a.author, members:JSON.parse(a.members)}};
  const privateNode = store.db.prepare("SELECT 1 FROM docs WHERE id=? AND (col GLOB 'data/users/*/lists/pages' OR col GLOB 'data/users/*/lists/rows' OR col GLOB 'data/users/*/lists/dbs' OR col IN ('ownerpages','ownerrows','ownerdbs')) LIMIT 1");
  const markerWriter = store.db.prepare('SELECT by FROM docs WHERE col=? AND id=?');
  const otherPrivate = (user,id) => store.db.prepare('SELECT col FROM docs WHERE id=?').all(id).some(({col}) => !shared.has(col) && !access(user,col).read);
  function check(user, col, id, proposed, {skipSelf = false, moving = false, ignoreMarkers = false} = {}) {
    if (!shared.has(col)) return !!user && access(user, col).read;
    if (col === 'library') return true;
    const visiting = new Set(), done = new Set();
    function node(key) {
      if (!key) return true;
      if (typeof key !== 'string' || visiting.has(key) || visiting.size >= 128) return false;
      if (done.has(key)) return true;
      const a = acl(key); if (a && !(skipSelf && key === id) && (!user || (a.author !== user.id && !a.members.includes(user.id)))) return false;
      visiting.add(key); let exists = false;
      for (const k of kinds) {
        const d = (key === id && k === col && proposed) ? {...seed[k]?.get(key), ...proposed} : current(k, key);
        if (!d) continue; exists = true;
        if (seed[k]?.get(key)?.private || (d.moved && !ignoreMarkers && !(moving && user && markerWriter.get(k,key)?.by === user.id))) return false;
        if (!node(ref(k,d))) return false;
      }
      for (const db of packedIn(key) || []) {exists = true; if (!node(db)) return false}
      if (!exists && privateNode.get(key)) {
        // Legacy moves write the shared copy first, then remove the caller's private copy.
        if (!(moving && key === id && user && kinds.includes(col) && !otherPrivate(user,id) && (store.get(`data/users/${user.id}/lists/${col}`,id) || (user.role === 'owner' && store.get('owner'+col,id))))) return false;
      }
      visiting.delete(key); done.add(key); return true;
    }
    if (col !== 'comments') return node(id);
    const seen = new Set(); let cid = id, d = proposed || current('comments',id);
    while (d) {
      if (seen.has(cid) || seen.size >= 128 || !node(d.page)) return false;
      seen.add(cid); cid = d.root; if (!cid) break; d = current('comments',cid);
    }
    return true;
  }
  const canRead = (user,col,id,data) => check(user,col,id,data);
  const restricted = (col,id,data) => !canRead(null,col,id,data);
  function setMembers(id,author,members) {
    if (members === null) store.db.prepare('DELETE FROM page_shares WHERE id=?').run(id);
    else store.db.prepare('INSERT OR REPLACE INTO page_shares (id,author,members) VALUES (?,?,?)').run(id,author,JSON.stringify(members));
  }
  // Project structured references too: an embedded child link often carries a cached title.
  // Free text written on a readable page is that page's content, not a lookup of another page.
  function project(user,col,id,data) {
    if (!canRead(user,col,id)) return null;
    if (!data || typeof data !== 'object') return data;
    const privatePrefix = !shared.has(col) && col.replace(/(?:pages|dbs|rows|comments|library)$/,'');
    const allowed = key => typeof key !== 'string' || !/^[\w-]{1,80}$/.test(key) || (privatePrefix && kinds.some(k => current(privatePrefix+k,key))) || canRead(user,'pages',key);
    function linkId(url) {
      const uuid = url.replace(/-/g,'').match(/([a-f\d]{32})(?![a-f\d])/i); if (uuid) return uuid[1].toLowerCase();
      return url.match(/#p-([\w-]+)$/)?.[1] || url.split(/[?#]/)[0].split('/').pop() || '';
    }
    function clean(v, props = false) {
      if (typeof v === 'string') {
        if (/^[\[{]/.test(v)) {const j = parse(v,null); if (j && typeof j === 'object') {const p = clean(j,props); if (p !== j) return JSON.stringify(p); return v}}
        if (props && !/\s/.test(v) && !allowed(linkId(v))) return null;
        return v.replace(/<(page|database|mention-page|mention-database)\b([^>]*?)(?:\/>|>[\s\S]*?<\/\1>)/gi, (tag,k,attrs) => {const url = attrs.match(/\burl=["']([^"']*)["']/i)?.[1]; return !url || allowed(linkId(url)) ? tag : ''})
          .replace(/\[[^\]\n]*\]\(([^)\s]+)\)/g,(link,url) => allowed(linkId(url)) ? link : '');
      }
      if (!v || typeof v !== 'object') return v;
      if (Array.isArray(v)) {
        const p = v.filter(x => !(typeof x === 'string' && !allowed(linkId(x))) && !(x?.id && !allowed(x.id))).map(x => clean(x,props));
        return p.length === v.length && p.every((x,i) => x === v[i]) ? v : p;
      }
      let result = v; for (const [k,x] of Object.entries(v)) {const y = (['target','parent','db','page'].includes(k) && typeof x === 'string' && !allowed(linkId(x))) ? null : clean(x,props || k === 'props'); if (x !== y) {if (result === v) result = {...v}; result[k] = y}}
      return result;
    }
    if (data.seedRows && col.endsWith('dbs')) {
      const rows = [...embeddedRows(id,data,false)];
      if (rows.some(r => !allowed(r.id))) data = {...data,seedRows:JSON.stringify(rows.filter(r => allowed(r.id)))};
    }
    return clean(data);
  }
  // A general edit must not detach an inherited restriction, delete a link in its ancestry,
  // or overwrite a hidden version through merge/conflict handling. ACLs only change via Share.
  function checkWrite(user,col,id,before,after) {
    if (!shared.has(col) || col === 'library') return;
    if (!check(user,col,id,null,{moving:true})) fail(403,'No access.');
    const old = current(col,id);
    if (col === 'comments' && after && !after.moved) {
      if ((old && !old.moved && old.page !== after.page) || (after.root && current('comments',after.root)?.page !== after.page)) fail(403,'Keep the comment on its original page.');
    }
    if (old && !old.moved && !check(null,col,id,null,{ignoreMarkers:true}) && (!after || after.moved || ref(col,old) !== ref(col,{...seed[col]?.get(id),...after}) || (col === 'comments' && old.root !== after.root))) {
      // Deleting a comment removes only the comment, never part of the page hierarchy.
      if (!(col === 'comments' && !after && !store.list('comments').some(x => x.data.root === id))) fail(403,'Keep this item under its sharing page.');
    }
    if (col === 'dbs' && old && after && restricted(col,id) && (old.sources !== after.sources || old.seedRows !== after.seedRows)) {
      const next = new Set([...embeddedRows(id,after)].map(r => r.id));
      for (const row of embeddedRows(id,before)) if (!next.has(row.id) && seed.rows.get(row.id)?.db !== id) fail(403,'Cannot detach a row from its sharing page.');
    }
    if (after && !after.moved && !check(user,col,id,after,{moving:true})) fail(403,'No access to the destination.');
  }
  function info(user,col,id,seedOwner) {
    if (!access(user,col).read || !canRead(user,col,id)) fail(404,'Not found.');
    const priv = !shared.has(col), d = priv ? store.get(col,id) : current(col,id) || (col === 'rows' && packedIn(id));
    if (!d || d.moved) fail(404,'Not found.');
    const a = priv ? null : acl(id), author = priv ? user.id : a?.author || (seed.pages.has(id) ? seedOwner : store.creator(col,id));
    const inherited = !priv && !check(null,col,id,null,{skipSelf:true});
    const page = col === 'pages' || col === `data/users/${user.id}/lists/pages` || col === 'ownerpages';
    const prefix = priv ? col.replace(/(pages|rows|dbs)$/,'') : '';
    const rowPage = page && (priv ? store.get(prefix+'rows',id) : current('rows',id) || packedIn(id));
    const parent = d.parent || d.db;
    const privateParent = priv && parent && kinds.some(k => store.get(prefix+k,parent));
    return {author, members:a?.members ?? null, private:priv, inherited:!!(inherited || privateParent), canManage:!!(page && !rowPage && author === user.id && user.role !== 'viewer' && !privateParent)};
  }
  // Promotion from Private never writes a public intermediate state. Migrate only items actually
  // stored with this author; another member's private collection is never traversed or copied.
  function promote(user,col,id,members,seedOwner) {
    const prefix = col.slice(0,-5), docs = [...kinds,'comments'].flatMap(k => store.list(prefix+k).filter(x => !x.data.moved).map(x => ({...x,k})));
    const children = new Map();
    const add = (p,x) => {if (!children.has(p)) children.set(p,[]); children.get(p).push(x)};
    for (const x of docs) {add(ref(x.k,x.data),x); if (x.k === 'dbs') for (const row of embeddedRows(x.id,x.data)) add(x.id,{id:row.id,k:'rows'})}
    const ids = new Set([id]), todo = [id]; while (todo.length) for (const x of children.get(todo.pop()) || []) if (x.k !== 'comments' && !ids.has(x.id)) {ids.add(x.id); todo.push(x.id)}
    const copies = docs.filter(x => x.k === 'comments' ? ids.has(x.data.page) : ids.has(x.id));
    store.tx(() => {
      for (const x of copies) {
        const target = current(x.k,x.id);
        if (x.k === 'pages' && x.id === id && target && (seed.pages.has(id) ? seedOwner : store.creator('pages',id)) !== user.id) fail(403,'Only the original page author can change sharing.');
        if (otherPrivate(user,x.id) || acl(x.id) || (target && !(target.moved && markerWriter.get(x.k,x.id)?.by === user.id))) fail(409,'A shared item already uses this id.');
      }
      setMembers(id,user.id,members);
      for (const x of copies) {
        const d = {...x.data}; if (d.space === 'Private') delete d.space;
        store.put(x.k,x.id,d,user.id); store.del(prefix+x.k,x.id);
      }
      if (copies.some(x => !canRead(user,x.k,x.id) || !restricted(x.k,x.id))) fail(409,'Cannot share these items from their current location.');
      store.db.prepare("UPDATE docs SET creator=? WHERE col='pages' AND id=?").run(user.id,id);
    });
  }
  function forgetMember(id) {
    for (const a of store.db.prepare('SELECT id,author,members FROM page_shares').all()) {
      const ids = JSON.parse(a.members); if (ids.includes(id)) setMembers(a.id,a.author,ids.filter(x => x !== id));
    }
  }
  const api = {hasRestrictions,current,packedIn,forgetMember,canRead,restricted,setMembers,project,checkWrite,info,promote,seed}; policies.set(store,api); return api;
}
