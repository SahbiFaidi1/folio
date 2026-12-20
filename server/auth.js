// Accounts and sessions. Passwords are stored as scrypt hashes; session tokens are stored hashed,
// so a copy of the database does not let anyone sign in. Hashing runs off the main thread, so a sign-in
// never holds up everyone else's requests.
import {randomBytes, scrypt, scryptSync, timingSafeEqual, createHash} from 'node:crypto';
import {promisify} from 'node:util';

const scryptAsync = promisify(scrypt);
export const PASSWORD_MIN = 10, PASSWORD_MAX = 200;

const DAY = 864e5;
export const INVITE_DAYS = 14;   // an unused invite code stops working after this
const sha = s => createHash('sha256').update(s).digest('hex');
const newId = () => 'u_' + randomBytes(12).toString('base64url');

export function hashPassword(pw) {
  const salt = randomBytes(16);
  return 'scrypt$' + salt.toString('hex') + '$' + scryptSync(pw, salt, 64).toString('hex');
}
export async function hashPasswordAsync(pw) {
  const salt = randomBytes(16);
  return 'scrypt$' + salt.toString('hex') + '$' + (await scryptAsync(pw, salt, 64)).toString('hex');
}
export async function checkPassword(pw, stored) {
  const [kind, salt, hash] = String(stored).split('$');
  const a = await scryptAsync(String(pw).slice(0, PASSWORD_MAX), Buffer.from(salt || '00', 'hex'), 64), b = Buffer.from(hash || '', 'hex');
  return kind === 'scrypt' && a.length === b.length && timingSafeEqual(a, b);
}
const checkNewPassword = pw => {
  pw = String(pw || '');
  if (pw.length < PASSWORD_MIN) throw new Error(`Use a password of at least ${PASSWORD_MIN} characters.`);
  if (pw.length > PASSWORD_MAX) throw new Error(`Use a password of at most ${PASSWORD_MAX} characters.`);
  return pw;
};

export function makeAuth(store, {openSignup = false} = {}) {
  const q = sql => store.db.prepare(sql);
  const pub = u => u && {id: u.id, email: u.email, name: u.name, role: u.role};
  const count = () => q('SELECT COUNT(*) AS n FROM users').get().n;
  const MAIN = 'main', wsKey = ws => ws && ws !== MAIN ? ws : null;
  const liveInvite = code => q('SELECT * FROM invites WHERE code = ? AND used_by IS NULL AND created > ?').get(String(code || '').trim(), Date.now() - INVITE_DAYS * DAY);
  // Using an invite: for the first workspace it sets the account's role there; for another one it adds a membership.
  function useInvite(inv, userId) {
    if (wsKey(inv.ws)) {
      if (!q('SELECT 1 FROM workspaces WHERE id = ?').get(inv.ws)) throw Object.assign(new Error('That workspace no longer exists.'), {status: 404});
      q('INSERT INTO members (ws, user, role) VALUES (?, ?, ?) ON CONFLICT(ws, user) DO NOTHING').run(inv.ws, userId, inv.role);
    } else q("UPDATE users SET role = ? WHERE id = ? AND role = 'none'").run(inv.role, userId);
    q('UPDATE invites SET used_by = ? WHERE code = ?').run(userId, inv.code);
    return inv.ws || MAIN;
  }

  function createUser({email, name, pass, role}) {
    const u = {id: newId(), email: String(email).trim().toLowerCase(), name: String(name).trim().slice(0, 80), pass, role, created: Date.now()};
    q('INSERT INTO users (id, email, name, pass, role, created) VALUES (?, ?, ?, ?, ?, ?)').run(u.id, u.email, u.name, u.pass, u.role, u.created);
    return pub(u);
  }
  return {
    count, pub,
    userCount: count,
    byId: id => pub(q('SELECT * FROM users WHERE id = ?').get(id)),
    // People of the first workspace. An account with role 'none' belongs only to other workspaces.
    all: () => q("SELECT id, email, name, role FROM users WHERE role != 'none' ORDER BY created").all(),
    setRole: (id, role) => q('UPDATE users SET role = ? WHERE id = ? AND role != ?').run(role, id, 'owner'),
    // The owner can never be removed or demoted. Removing anyone else also ends their sessions.
    // Someone who also belongs to other workspaces keeps the account and loses only this workspace.
    remove(id) {
      const u = q('SELECT role FROM users WHERE id = ?').get(id); if (!u || u.role === 'owner' || u.role === 'none') return false;
      if (q('SELECT 1 FROM members WHERE user = ?').get(id)) {q("UPDATE users SET role = 'none' WHERE id = ?").run(id); return 'left'}
      q('DELETE FROM sessions WHERE user = ?').run(id); q('DELETE FROM users WHERE id = ?').run(id); return 'deleted';
    },

    // The first account owns the workspace. After that an invite code is needed, unless signup is open.
    async signup({email, name, password, invite}) {
      email = String(email || '').trim().toLowerCase(); name = String(name || '').trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) throw new Error('Enter a valid email address.');
      if (!name) throw new Error('Enter your name.');
      const pass = await hashPasswordAsync(checkNewPassword(password));
      // Checked after the hashing wait, so two sign-ups at once cannot both become the owner or use one invite.
      if (q('SELECT 1 FROM users WHERE email = ?').get(email)) throw new Error('That email already has an account.');
      if (count() === 0) return createUser({email, name, pass, role: 'owner'});
      const inv = invite && liveInvite(invite);
      if (!inv && !openSignup) throw new Error('This workspace needs a valid invite code.');
      // An invite to another workspace makes an account that belongs to that workspace only.
      const u = store.tx(() => {const u = createUser({email, name, pass, role: inv ? (wsKey(inv.ws) ? 'none' : inv.role) : 'member'}); if (inv) useInvite(inv, u.id); return u});
      return {...u, ws: inv?.ws || MAIN};
    },
    // Someone who already has an account opens an invite: they join that workspace.
    join(userId, code) {
      const inv = liveInvite(code); if (!inv) throw Object.assign(new Error('That invite code is not valid any more. Ask for a new one.'), {status: 400});
      return store.tx(() => useInvite(inv, userId));
    },
    async login(email, password) {
      const u = q('SELECT * FROM users WHERE email = ?').get(String(email || '').trim().toLowerCase());
      // Hash even when the account is unknown, so timing does not reveal which emails exist.
      const ok = await checkPassword(String(password || ''), u ? u.pass : 'scrypt$00$00');
      return u && ok ? pub(u) : null;
    },
    // The Mac app runs for one person on their own machine: it gets a built-in owner and no password.
    localOwner() {
      const u = q("SELECT * FROM users WHERE role = 'owner'").get();
      return u ? pub(u) : createUser({email: 'me@local', name: 'Me', pass: hashPassword(randomBytes(24).toString('hex')), role: 'owner'});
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
    endAllSessions: userId => q('DELETE FROM sessions WHERE user = ?').run(userId),
    // A new password signs the account out everywhere; the caller then starts one new session for this device.
    async changePassword(userId, current, next) {
      const u = q('SELECT * FROM users WHERE id = ?').get(userId);
      if (!u || !(await checkPassword(String(current || ''), u.pass))) throw Object.assign(new Error('Your current password is not right.'), {status: 403});
      const pass = await hashPasswordAsync(checkNewPassword(next));
      q('UPDATE users SET pass = ? WHERE id = ?').run(pass, userId); q('DELETE FROM sessions WHERE user = ?').run(userId);
    },
    // Expired sessions and invite codes nobody used in time are deleted, so they cannot pile up or be tried later.
    sweep() {
      const now = Date.now();
      return q('DELETE FROM sessions WHERE expires < ?').run(now).changes + q('DELETE FROM invites WHERE used_by IS NULL AND created < ?').run(now - INVITE_DAYS * DAY).changes;
    },

    newInvite(role, ws = MAIN) {
      const code = randomBytes(9).toString('base64url');
      q('INSERT INTO invites (code, role, created, ws) VALUES (?, ?, ?, ?)').run(code, role === 'viewer' ? 'viewer' : 'member', Date.now(), wsKey(ws));
      return code;
    },
    invites: (ws = MAIN) => q('SELECT code, role, created FROM invites WHERE used_by IS NULL AND created > ? AND ws IS ? ORDER BY created DESC').all(Date.now() - INVITE_DAYS * DAY, wsKey(ws)).map(i => ({code: i.code, role: i.role, expires: i.created + INVITE_DAYS * DAY})),
    dropInvite: (code, ws = MAIN) => q('DELETE FROM invites WHERE code = ? AND used_by IS NULL AND ws IS ?').run(code, wsKey(ws))
  };
}
