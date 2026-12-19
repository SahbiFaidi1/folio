// Calendars, both directions, in the format every calendar app understands (iCalendar, ".ics"):
//   out: a database's dated rows as a subscribable feed (Google Calendar, Apple Calendar, Outlook)
//   in:  events from any calendar's .ics link become rows of a database, refreshed on a timer
import {createHash} from 'node:crypto';

const pad = n => String(n).padStart(2, '0');
const esc = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
const unesc = s => String(s ?? '').replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
// Lines are limited to 75 bytes; longer ones continue on the next line after a space.
const fold = line => {const out = []; let cur = ''; let n = 0; for (const ch of line) {const b = Buffer.byteLength(ch); if (n + b > 73) {out.push(cur); cur = ' '; n = 1} cur += ch; n += b} out.push(cur); return out.join('\r\n')};
const compact = v => String(v).replace(/[-:]/g, '').slice(0, 15);
const nextDay = d => {const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10)};
const prevDay = d => {const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10)};
export const dateProp = schema => Object.entries(schema || {}).find(([, p]) => p.type === 'date')?.[0] || null;

export function toICS(name, rows, prop, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Folio//Workspace//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' + esc(name)];
  for (const r of rows) {
    const v = r.props?.[prop]; const start = v && String(typeof v === 'object' ? v.start || '' : v); const end = v && typeof v === 'object' && v.end ? String(v.end) : '';
    if (!start || !/^\d{4}-\d\d-\d\d/.test(start)) continue;
    lines.push('BEGIN:VEVENT', `UID:${r.id}@folio`, 'DTSTAMP:' + stamp, 'SUMMARY:' + esc(r.title || 'Untitled'));
    if (start.length <= 10) lines.push('DTSTART;VALUE=DATE:' + compact(start), 'DTEND;VALUE=DATE:' + compact(nextDay((end || start).slice(0, 10))));
    else {lines.push('DTSTART:' + compact(start.padEnd(19, ':00'))); if (end.length > 10) lines.push('DTEND:' + compact(end.padEnd(19, ':00')))}
    const extra = Object.entries(r.props || {}).filter(([k, x]) => k !== prop && (typeof x === 'string' || typeof x === 'number') && String(x)).map(([k, x]) => `${k}: ${x}`).slice(0, 8).join('\n');
    if (extra) lines.push('DESCRIPTION:' + esc(extra));
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

function localTime(utc, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).formatToParts(utc).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
function when(value, params, tz) {
  const m = String(value).trim().match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/); if (!m) return null;
  const [, y, mo, d, h, mi, , z] = m;
  if (h === undefined || /VALUE=DATE(?!-)/i.test(params)) return {date: `${y}-${mo}-${d}`, allDay: true};
  if (z) {try {return {date: localTime(new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi)), tz), allDay: false}} catch {}}
  return {date: `${y}-${mo}-${d}T${h}:${mi}`, allDay: false};   // already wall-clock time in the event's own zone
}
// Reads events out of a calendar file. A repeating event is read as its first occurrence only.
export function parseICS(text, tz = Intl.DateTimeFormat().resolvedOptions().timeZone, max = 2000) {
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error('That address did not return a calendar.');
  const lines = String(text).replace(/\r?\n[ \t]/g, '').split(/\r?\n/); const events = []; let cur = null;
  for (const line of lines) {
    if (/^BEGIN:VEVENT$/i.test(line)) {cur = {}; continue}
    if (/^END:VEVENT$/i.test(line)) {
      if (cur?.uid && cur.start) {
        let end = cur.end?.date || '';
        if (cur.start.allDay && end) end = prevDay(end);
        if (end && end <= cur.start.date) end = '';
        events.push({uid: cur.uid, title: cur.title || 'Untitled', start: cur.start.date, end, where: cur.where || '', cancelled: !!cur.cancelled, repeats: !!cur.repeats});
        if (events.length >= max) break;
      }
      cur = null; continue;
    }
    if (!cur) continue;
    const i = line.indexOf(':'); if (i < 0) continue;
    const [name, ...ps] = line.slice(0, i).split(';'); const params = ps.join(';'); const value = line.slice(i + 1);
    switch (name.toUpperCase()) {
      case 'UID': cur.uid = value.trim().slice(0, 300); break;
      case 'SUMMARY': cur.title = unesc(value).slice(0, 300); break;
      case 'LOCATION': cur.where = unesc(value).slice(0, 300); break;
      case 'DTSTART': cur.start = when(value, params, tz); break;
      case 'DTEND': cur.end = when(value, params, tz); break;
      case 'STATUS': cur.cancelled = /CANCELLED/i.test(value); break;
      case 'RRULE': cur.repeats = true; break;
      case 'RECURRENCE-ID': cur.uid = null; break;   // a changed single occurrence of a repeating event: skipped
    }
  }
  return events;
}

const sha = s => createHash('sha256').update(s).digest('hex');
// Brings one subscribed calendar up to date. Returns counts. Rows are matched by the event's own id, so a
// second run changes nothing unless the calendar changed.
export function applyEvents(ws, imp, events, by = 'integration:calendar') {
  const db = ws.database(imp.db); if (!db) throw new Error('The database no longer exists.');
  const schema = db.sources[0]?.schema || {}; const prop = dateProp(schema); if (!prop) throw new Error('The database has no date property.');
  const whereProp = Object.entries(schema).find(([k, p]) => p.type === 'text' && /^(where|location|place)$/i.test(k))?.[0];
  const mine = new Map(ws.rows(imp.db, 0).filter(r => r.ext?.ics === imp.id).map(r => [r.ext.uid, r]));
  let added = 0, changed = 0, removed = 0; const seen = new Set();
  for (const e of events) {
    if (e.cancelled) continue; seen.add(e.uid);
    const h = sha(JSON.stringify([e.title, e.start, e.end, e.where])).slice(0, 16); const old = mine.get(e.uid);
    if (old && old.ext.h === h) continue;
    const props = {...(old?.props || {}), [prop]: e.end ? {start: e.start, end: e.end} : {start: e.start}, ...(whereProp && e.where ? {[whereProp]: e.where} : {})};
    ws.putRow(old?.id || 'ics' + sha(imp.id + '\n' + e.uid).slice(0, 29), {db: imp.db, src: 0, title: e.title, props, ext: {ics: imp.id, uid: e.uid, h}}, by);
    old ? changed++ : added++;
  }
  for (const [uid, r] of mine) if (!seen.has(uid)) {ws.putRow(r.id, {db: imp.db, src: 0, title: r.title, props: r.props, deleted: true, ext: r.ext}, by); removed++}
  return {added, changed, removed, total: seen.size};
}
