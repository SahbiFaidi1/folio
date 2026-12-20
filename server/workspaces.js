// Several workspaces on one server. Accounts are shared; content is not.
//   main            the first workspace: its pages live in the data folder itself (as before workspaces existed)
//   w_<16 chars>    every other one: its own database and uploads in <data>/workspaces/<id>/
// Each person has a role per workspace (owner, member, viewer). Someone who is not a member of a workspace
// cannot read or write anything in it, and every person's private pages stay private inside each workspace.
import {randomBytes} from 'node:crypto';
import {mkdirSync, renameSync, existsSync} from 'node:fs';
import path from 'node:path';
import {openStore} from './store.js';
import {makeFiles} from './files.js';

export const MAIN = 'main';
const ID = /^w_[A-Za-z0-9_-]{16}$/;
const ROLES = new Set(['owner', 'member', 'viewer']);
const MAX_OWNED = 50;
const err = (status, message) => Object.assign(new Error(message), {status});
const clean = n => String(n || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 60);

export function makeWorkspaces({store, files, dataDir, seedDir, env = process.env}) {
  const q = sql => store.db.prepare(sql);
  const mainName = () => clean(store.setting('name') || env.FOLIO_NAME || 'Folio') || 'Folio';
  const open = new Map([[MAIN, {id: MAIN, store, files, seedDir}]]);
  const dirOf = id => path.join(dataDir, 'workspaces', id);

  // The storage of one workspace, opened on first use. null for an id that does not exist.
  function get(id) {
    id = id || MAIN; if (open.has(id)) return open.get(id);
    if (!ID.test(id) || !q('SELECT 1 FROM workspaces WHERE id = ?').get(id)) return null;
    mkdirSync(path.join(dataDir, 'workspaces'), {recursive: true, mode: 0o700});
    const dir = dirOf(id), s = openStore(dir), f = makeFiles(s, dir, env); f.sweepOrphans();
    const w = {id, store: s, files: f, seedDir: path.join(dir, 'seed')}; open.set(id, w); return w;
  }
  // A person's role in a workspace, or null when they are not a member.
  function roleIn(user, id) {
    if (!user) return null;
    if ((id || MAIN) === MAIN) return ROLES.has(user.role) ? user.role : null;
    return q('SELECT role FROM members WHERE ws = ? AND user = ?').get(id, user.id)?.role || null;
  }
  const nameOf = id => (id || MAIN) === MAIN ? mainName() : q('SELECT name FROM workspaces WHERE id = ?').get(id)?.name || null;
  function list(user) {
    const out = []; const r = roleIn(user, MAIN); if (r) out.push({id: MAIN, name: mainName(), role: r});
    for (const w of q('SELECT w.id, w.name, m.role FROM members m JOIN workspaces w ON w.id = m.ws WHERE m.user = ? ORDER BY w.created').all(user.id)) out.push(w);
    return out;
  }
  function create(user, name) {
    name = clean(name); if (!name) throw err(400, 'Give the workspace a name.');
    if (q("SELECT COUNT(*) AS n FROM members WHERE user = ? AND role = 'owner'").get(user.id).n >= MAX_OWNED) throw err(400, `You already own ${MAX_OWNED} workspaces.`);
    const id = 'w_' + randomBytes(12).toString('base64url');
    store.tx(() => {
      q('INSERT INTO workspaces (id, name, owner, created) VALUES (?, ?, ?, ?)').run(id, name, user.id, Date.now());
      q("INSERT INTO members (ws, user, role) VALUES (?, ?, 'owner')").run(id, user.id);
    });
    get(id); return {id, name, role: 'owner'};
  }
  function rename(id, name) {
    name = clean(name); if (!name) throw err(400, 'Give the workspace a name.');
    if ((id || MAIN) === MAIN) store.setSetting('name', name); else q('UPDATE workspaces SET name = ? WHERE id = ?').run(name, id);
    return name;
  }
  // People of a workspace other than the first (the first one's are the accounts' own roles, see auth).
  const members = id => q('SELECT u.id, u.email, u.name, m.role FROM members m JOIN users u ON u.id = m.user WHERE m.ws = ? ORDER BY u.created').all(id);
  function setRole(id, userId, role) {
    if (!['member', 'viewer'].includes(role)) throw err(400, 'Bad role.');
    q("UPDATE members SET role = ? WHERE ws = ? AND user = ? AND role != 'owner'").run(role, id, userId);
  }
  const removeMember = (id, userId) => q("DELETE FROM members WHERE ws = ? AND user = ? AND role != 'owner'").run(id, userId).changes > 0;
  // An owner cannot leave (they delete the workspace instead), so a workspace always has its owner.
  function leave(user, id) {
    if ((id || MAIN) === MAIN) throw err(400, 'The first workspace cannot be left here. Its owner can remove you.');
    if (roleIn(user, id) === 'owner') throw err(400, 'You own this workspace. Delete it instead, or keep it.');
    return removeMember(id, user.id);
  }
  // Deleting a workspace takes it away from everyone. Its folder is set aside (not erased), so an administrator
  // can still bring it back from <data>/deleted-workspaces/ or from a backup.
  function remove(id) {
    if ((id || MAIN) === MAIN) throw err(400, 'The first workspace cannot be deleted.');
    const w = open.get(id); if (w) {w.store.close(); open.delete(id)}
    store.tx(() => {for (const t of ['members', 'invites']) q(`DELETE FROM ${t} WHERE ws = ?`).run(id); q('DELETE FROM workspaces WHERE id = ?').run(id)});
    if (existsSync(dirOf(id))) {
      const to = path.join(dataDir, 'deleted-workspaces'); mkdirSync(to, {recursive: true, mode: 0o700});
      renameSync(dirOf(id), path.join(to, id + '-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)));
    }
  }
  // Workspaces whose uploads someone can read, to find a file from a page they opened in another tab.
  const forUser = user => list(user).map(w => get(w.id)).filter(Boolean);
  const ids = () => q('SELECT id FROM workspaces ORDER BY created').all().map(r => r.id);
  function close() {for (const [id, w] of open) if (id !== MAIN) w.store.close(); for (const id of [...open.keys()]) if (id !== MAIN) open.delete(id)}
  return {get, roleIn, nameOf, list, create, rename, members, setRole, removeMember, leave, remove, forUser, ids, close, isId: id => id === MAIN || ID.test(String(id || ''))};
}
