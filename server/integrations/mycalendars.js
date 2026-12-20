// Calendars each person connects for their own "Upcoming events" on Home.
//
// Unlike the workspace integrations (owner-managed, written into shared databases), these belong to one
// person: only they can list, read or remove them, and their events are fetched on request and kept in
// memory for a few minutes, never written into the workspace.
//
// Every kind of calendar is one entry of KINDS:
//   name      what the settings screen calls it
//   check(b)  turns what the person typed into the stored settings, or throws a message for them
//   events(settings, {from, to}, {request})  returns events in the shape of web/calendars.js:
//             {id, title, start, end, allDay, where, url}   (start/end in epoch ms, url https only)
// To support another kind of calendar (CalDAV with a password, Google or Microsoft with a sign-in),
// add an entry here; the app shows it without other changes.
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import vm from 'node:vm';

// The same calendar reader the app uses, so a calendar is read the same way everywhere.
const Cal = (() => {
  const ctx = {Intl, Date, Math, JSON, String, Number, Object, Array, Set, Map, RegExp, Error, isNaN, parseInt};
  ctx.globalThis = ctx; vm.runInNewContext(readFileSync(new URL('../../web/calendars.js', import.meta.url), 'utf8'), ctx);
  const plain = f => (...a) => JSON.parse(JSON.stringify(f(...a)));   // plain objects of this realm
  return {...ctx.Cal, parseICS: plain(ctx.Cal.parseICS), fromAny: plain(ctx.Cal.fromAny), agenda: plain(ctx.Cal.agenda)};
})();
export {Cal};

const err = (status, message) => Object.assign(new Error(message), {status});
const hostOf = u => {try {return new URL(u).host} catch {return ''}};

export const KINDS = {
  ics: {
    name: 'Calendar address (.ics link)',
    check(b) {
      let u; try {u = new URL(String(b.url || '').trim().replace(/^webcal:/i, 'https:'))} catch {throw err(400, 'Enter the calendar\'s address. It usually ends in .ics.')}
      return {url: u.href};
    },
    async events(cfg, range, {request}) {
      const r = await request(cfg.url, {maxBytes: 5242880, headers: {Accept: 'text/calendar, */*'}});
      if (r.status !== 200) throw err(502, `The calendar address answered ${r.status}.`);
      try {return Cal.parseICS(r.body.toString('utf8'), {...range, max: 400})} catch (e) {throw err(502, e.message)}
    }
  }
};

export function makeMyCalendars({store, request, max = 20, cacheMs = 5 * 60000}) {
  store.db.exec('CREATE TABLE IF NOT EXISTS my_calendars (id TEXT PRIMARY KEY, user TEXT NOT NULL, kind TEXT NOT NULL, name TEXT, config TEXT NOT NULL, created INTEGER NOT NULL)');
  const q = sql => store.db.prepare(sql);
  const mine = user => q('SELECT * FROM my_calendars WHERE user = ? ORDER BY created').all(user.id).map(r => ({...r, config: JSON.parse(r.config)}));
  const one = (user, id) => {const r = q('SELECT * FROM my_calendars WHERE id = ? AND user = ?').get(String(id || ''), user.id); return r ? {...r, config: JSON.parse(r.config)} : null};
  const cache = new Map();   // id -> {at, from, to, events} or {at, error}
  const view = c => ({id: c.id, kind: c.kind, name: c.name, host: hostOf(c.config.url), created: c.created});

  async function read(c, range) {
    const hit = cache.get(c.id);
    if (hit && Date.now() - hit.at < cacheMs && hit.from <= range.from && hit.to >= range.to) return hit.events;
    const wide = {from: Math.min(range.from, Date.now() - 864e5), to: Math.max(range.to, Date.now() + 31 * 864e5)};
    const events = (await KINDS[c.kind].events(c.config, wide, {request})).map(e => ({...e, url: Cal.safeUrl(e.url)}));
    cache.set(c.id, {at: Date.now(), ...wide, events}); if (cache.size > 500) cache.delete(cache.keys().next().value);
    return events;
  }

  return {
    kinds: () => Object.entries(KINDS).map(([id, k]) => ({id, name: k.name})),
    list: user => mine(user).map(view),
    async add(user, b) {
      const kind = KINDS[b.kind || 'ics'] ? (b.kind || 'ics') : null; if (!kind) throw err(400, 'Unknown kind of calendar.');
      if (mine(user).length >= max) throw err(400, `You can connect up to ${max} calendars.`);
      const config = KINDS[kind].check(b); const name = String(b.name || '').trim().slice(0, 60) || hostOf(config.url) || 'Calendar';
      const c = {id: 'c' + randomBytes(9).toString('base64url'), user: user.id, kind, name, config, created: Date.now()};
      await read(c, {from: Date.now(), to: Date.now() + 864e5});   // refuse an address that does not answer with a calendar
      q('INSERT INTO my_calendars (id, user, kind, name, config, created) VALUES (?, ?, ?, ?, ?, ?)').run(c.id, c.user, c.kind, c.name, JSON.stringify(c.config), c.created);
      return view(c);
    },
    remove(user, id) {const c = one(user, id); if (c) {q('DELETE FROM my_calendars WHERE id = ?').run(c.id); cache.delete(c.id)} return {ok: true}},
    async events(user, id, from, to) {
      const c = one(user, id); if (!c) throw err(404, 'No such calendar.');
      const f = Number(from) || Date.now() - 864e5, t = Number(to) || Date.now() + 15 * 864e5;
      if (t < f || t - f > 92 * 864e5) throw err(400, 'Ask for at most three months at a time.');
      return (await read(c, {from: f, to: t})).filter(e => e.end > f && e.start < t);
    },
    forget: userId => {for (const c of q('SELECT id FROM my_calendars WHERE user = ?').all(userId)) cache.delete(c.id); q('DELETE FROM my_calendars WHERE user = ?').run(userId)}
  };
}
