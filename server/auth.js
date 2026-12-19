// Accounts and sessions. Passwords are stored as scrypt hashes; session tokens are stored hashed,
// so a copy of the database does not let anyone sign in.
import {randomBytes, scryptSync, timingSafeEqual, createHash} from 'node:crypto';

const DAY = 864e5;
const sha = s => createHash('sha256').update(s).digest('hex');
const newId = () => 'u_' + randomBytes(12).toString('base64url');

export function hashPassword(pw) {
  const salt = randomBytes(16);
  return 'scrypt$' + salt.toString('hex') + '$' + scryptSync(pw, salt, 64).toString('hex');
}
export function checkPassword(pw, stored) {
  const [kind, salt, hash] = String(stored).split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const a = scryptSync(pw, Buffer.from(salt, 'hex'), 64), b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function makeAuth(store, {openSignup = false} = {}) {
  const q = sql => store.db.prepare(sql);
  const pub = u => u && {id: u.id, email: u.email, name: u.name, role: u.role};
  const count = () => q('SELECT COUNT(*) AS n FROM users').get().n;

  function createUser({email, name, password, role}) {
    const u = {id: newId(), email: String(email).trim().toLowerCase(), name: String(name).trim(), pass: hashPassword(password), role, created: Date.now()};
    q('INSERT INTO users (id, email, name, pass, role, created) VALUES (?, ?, ?, ?, ?, ?)').run(u.id, u.email, u.name, u.pass, u.role, u.created);
    return pub(u);
  }
  return {
    count, pub,
    userCount: count,
    byId: id => pub(q('SELECT * FROM users WHERE id = ?').get(id)),
    all: () => q('SELECT id, email, name, role FROM users ORDER BY created').all(),
    setRole: (id, role) => q('UPDATE users SET role = ? WHERE id = ? AND role != ?').run(role, id, 'owner'),
    // The owner can never be removed or demoted. Removing anyone else also ends their sessions.
    remove(id) {const u = q('SELECT role FROM users WHERE id = ?').get(id); if (!u || u.role === 'owner') return false; q('DELETE FROM sessions WHERE user = ?').run(id); q('DELETE FROM users WHERE id = ?').run(id); return true},

    // The first account owns the workspace. After that an invite code is needed, unless signup is open.
    signup({email, name, password, invite}) {
      email = String(email || '').trim().toLowerCase(); name = String(name || '').trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Enter a valid email address.');
      if (!name) throw new Error('Enter your name.');
      if (String(password || '').length < 10) throw new Error('Use a password of at least 10 characters.');
      if (q('SELECT 1 FROM users WHERE email = ?').get(email)) throw new Error('That email already has an account.');
      if (count() === 0) return createUser({email, name, password, role: 'owner'});
      const inv = invite && q('SELECT * FROM invites WHERE code = ? AND used_by IS NULL').get(String(invite).trim());
      if (!inv && !openSignup) throw new Error('This workspace needs a valid invite code.');
      const u = createUser({email, name, password, role: inv ? inv.role : 'member'});
      if (inv) q('UPDATE invites SET used_by = ? WHERE code = ?').run(u.id, inv.code);
      return u;
    },
    login(email, password) {
      const u = q('SELECT * FROM users WHERE email = ?').get(String(email || '').trim().toLowerCase());
      // Hash even when the account is unknown, so timing does not reveal which emails exist.
      const ok = checkPassword(String(password || ''), u ? u.pass : 'scrypt$00$00');
      return u && ok ? pub(u) : null;
    },
    // The Mac app runs for one person on their own machine: it gets a built-in owner and no password.
    localOwner() {
      const u = q("SELECT * FROM users WHERE role = 'owner'").get();
      return u ? pub(u) : createUser({email: 'me@local', name: 'Me', password: randomBytes(24).toString('hex'), role: 'owner'});
    },
    rename: (id, name) => q('UPDATE users SET name = ? WHERE id = ?').run(String(name).trim().slice(0, 80), id),

    newSession(userId) {
      const token = randomBytes(32).toString('base64url');
      q('INSERT INTO sessions (token, user, expires) VALUES (?, ?, ?)').run(sha(token), userId, Date.now() + 30 * DAY);
      return token;
    },
    bySession(token) {
      if (!token) return null;
      const s = q('SELECT * FROM sessions WHERE token = ?').get(sha(token));
      if (!s || s.expires < Date.now()) return null;
      return pub(q('SELECT * FROM users WHERE id = ?').get(s.user));
    },
    endSession: token => token && q('DELETE FROM sessions WHERE token = ?').run(sha(token)),

    newInvite(role) {
      const code = randomBytes(9).toString('base64url');
      q('INSERT INTO invites (code, role, created) VALUES (?, ?, ?)').run(code, role === 'viewer' ? 'viewer' : 'member', Date.now());
      return code;
    },
    invites: () => q('SELECT code, role FROM invites WHERE used_by IS NULL ORDER BY created DESC').all(),
    dropInvite: code => q('DELETE FROM invites WHERE code = ? AND used_by IS NULL').run(code)
  };
}
