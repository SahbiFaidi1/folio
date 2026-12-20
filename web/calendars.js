// Calendars for "Upcoming events": one event shape for every kind of calendar.
//
// Every calendar, whatever it comes from, is turned into a list of events of this shape:
//   {id, title, start, end, allDay, where, url, cal}
// start and end are epoch milliseconds; url is only ever an https:// address.
//
// This file holds the parts every kind of calendar shares:
//   parseICS(text, range)  reads an iCalendar (.ics) file, the format every calendar app can export
//                          or publish, repeating events included
//   fromAny(payload)       reads the event lists calendar services answer with (Google, Microsoft,
//                          Calendly and most others name their fields in one of a few ways)
//   agenda(events, now)    sorts and groups events by day for display
// The app decides where events come from (see CAL_TYPES in app.js); adding a kind of calendar there
// means writing one function that returns events of the shape above.
(function (root) {
  'use strict';
  const DAY = 864e5;
  const HTTPS = /^https:\/\/[^\s"'<>]+$/i;
  const safeUrl = u => typeof u === 'string' && HTTPS.test(u.trim()) ? u.trim() : '';

  // Outlook writes Windows time zone names; the common ones are mapped to their IANA names.
  const WINDOWS_TZ = {
    'W. Europe Standard Time': 'Europe/Berlin', 'Central Europe Standard Time': 'Europe/Budapest', 'Romance Standard Time': 'Europe/Paris',
    'Central European Standard Time': 'Europe/Warsaw', 'GMT Standard Time': 'Europe/London', 'Greenwich Standard Time': 'Atlantic/Reykjavik',
    'E. Europe Standard Time': 'Europe/Chisinau', 'FLE Standard Time': 'Europe/Kiev', 'GTB Standard Time': 'Europe/Bucharest',
    'Russian Standard Time': 'Europe/Moscow', 'Turkey Standard Time': 'Europe/Istanbul', 'Israel Standard Time': 'Asia/Jerusalem',
    'Arabian Standard Time': 'Asia/Dubai', 'India Standard Time': 'Asia/Kolkata', 'China Standard Time': 'Asia/Shanghai',
    'Singapore Standard Time': 'Asia/Singapore', 'Tokyo Standard Time': 'Asia/Tokyo', 'AUS Eastern Standard Time': 'Australia/Sydney',
    'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver',
    'Pacific Standard Time': 'America/Los_Angeles', 'Atlantic Standard Time': 'America/Halifax', 'E. South America Standard Time': 'America/Sao_Paulo',
    'UTC': 'UTC', 'Coordinated Universal Time': 'UTC'
  };
  const zoneOk = tz => {try {new Intl.DateTimeFormat('en-US', {timeZone: tz}); return true} catch {return false}};
  const zoneOf = tz => {if (!tz) return null; const t = String(tz).replace(/^"|"$/g, '').replace(/^\/.*?\/(?=[A-Z])/, ''); const z = WINDOWS_TZ[t] || t; return zoneOk(z) ? z : null};
  // How far a zone is ahead of UTC at a moment, in ms.
  function offset(t, tz) {
    const p = {}; for (const x of new Intl.DateTimeFormat('en-US', {timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric'}).formatToParts(t)) p[x.type] = +x.value;
    return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - Math.floor(t / 1000) * 1000;
  }
  // A wall-clock time in a zone (or in the viewer's own zone when there is none) as epoch ms.
  function wall(c, tz) {
    if (!tz) return new Date(c.y, c.mo - 1, c.d, c.h, c.mi).getTime();
    const guess = Date.UTC(c.y, c.mo - 1, c.d, c.h, c.mi); let t = guess - offset(guess, tz); t = guess - offset(t, tz); return t;
  }

  const unesc = s => String(s ?? '').replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
  function stamp(value, params) {
    const m = String(value).trim().match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/); if (!m) return null;
    const [, y, mo, d, h, mi, , z] = m; const tzid = /TZID=([^;:]+)/i.exec(params || '')?.[1];
    const allDay = h === undefined || /VALUE=DATE(?!-)/i.test(params || '');
    return {y: +y, mo: +mo, d: +d, h: allDay ? 0 : +h, mi: allDay ? 0 : +mi, allDay, zone: allDay ? null : z ? 'UTC' : zoneOf(tzid)};
  }
  const at = s => wall(s, s.zone);
  const plusDays = (c, n) => {const x = new Date(Date.UTC(c.y, c.mo - 1, c.d + n)); return {...c, y: x.getUTCFullYear(), mo: x.getUTCMonth() + 1, d: x.getUTCDate()}};
  const plusMonths = (c, n) => {const x = new Date(Date.UTC(c.y, c.mo - 1 + n, 1)); return {...c, y: x.getUTCFullYear(), mo: x.getUTCMonth() + 1}};
  const dow = c => new Date(Date.UTC(c.y, c.mo - 1, c.d)).getUTCDay();
  const daysIn = (y, mo) => new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const DAYS = {SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6};
  function duration(v) {
    const m = String(v || '').match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/); if (!m) return 0;
    return (m[1] === '-' ? -1 : 1) * (((+m[2] || 0) * 7 + (+m[3] || 0)) * DAY + (+m[4] || 0) * 36e5 + (+m[5] || 0) * 6e4 + (+m[6] || 0) * 1e3);
  }
  const rule = s => Object.fromEntries(String(s).split(';').map(p => p.split('=')).filter(p => p[1]).map(([k, v]) => [k.toUpperCase(), v.toUpperCase()]));

  // The start of every occurrence of a repeating event, from its first start until `to` (wall-clock
  // components, so a weekly 9:00 meeting stays at 9:00 across daylight-saving changes).
  function* occurrences(start, r, to, limit) {
    const freq = r.FREQ, step = Math.max(1, +r.INTERVAL || 1), count = +r.COUNT || Infinity;
    const until = r.UNTIL ? stamp(r.UNTIL.replace(/[^0-9TZ]/g, ''), r.UNTIL.length <= 8 ? 'VALUE=DATE' : '') : null;
    const end = Math.min(to, until ? (until.allDay ? at({...until, zone: start.zone}) + DAY - 1 : at(until)) : Infinity);
    const byday = (r.BYDAY || '').split(',').filter(Boolean).map(x => {const m = x.match(/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/); return m ? {n: m[1] ? +m[1] : 0, d: DAYS[m[2]]} : null}).filter(Boolean);
    const bymd = (r.BYMONTHDAY || '').split(',').filter(Boolean).map(Number);
    let n = 0, guard = 0;
    const emit = function* (c) {const t = at(c); if (t < at(start) || t > end || n >= count) return false; n++; yield c; return true};
    if (freq === 'DAILY') {
      for (let c = start; guard++ < limit; c = plusDays(c, step)) {if (at(c) > end || n >= count) return; if (byday.length && !byday.some(b => b.d === dow(c))) continue; yield* emit(c)}
    } else if (freq === 'WEEKLY') {
      const days = byday.length ? byday.map(b => b.d).sort((a, b) => a - b) : [dow(start)];
      for (let wk = plusDays(start, -dow(start)); guard++ < limit; wk = plusDays(wk, 7 * step)) {
        if (at(wk) > end || n >= count) return;
        for (const d of days) yield* emit(plusDays(wk, d));
      }
    } else if (freq === 'MONTHLY') {
      for (let mo = {...start, d: 1}; guard++ < limit; mo = plusMonths(mo, step)) {
        if (at(mo) > end || n >= count) return; const len = daysIn(mo.y, mo.mo); let ds = [];
        if (bymd.length) ds = bymd.map(x => x < 0 ? len + 1 + x : x).filter(x => x >= 1 && x <= len);
        else if (byday.length) for (const b of byday) {
          const all = []; for (let d = 1; d <= len; d++) if (dow({...mo, d}) === b.d) all.push(d);
          if (b.n > 0 && all[b.n - 1]) ds.push(all[b.n - 1]); else if (b.n < 0 && all[all.length + b.n]) ds.push(all[all.length + b.n]); else if (!b.n) ds.push(...all);
        }
        else if (start.d <= len) ds = [start.d];
        for (const d of [...new Set(ds)].sort((a, b) => a - b)) yield* emit({...mo, d});
      }
    } else if (freq === 'YEARLY') {
      for (let c = start; guard++ < limit; c = {...c, y: c.y + step}) {if (at(c) > end || n >= count) return; if (c.d <= daysIn(c.y, c.mo)) yield* emit(c)}
    } else yield start;
  }

  // Reads the events of a calendar file that touch [from, to). Repeating events are expanded,
  // with their skipped dates and moved occurrences applied. `max` bounds the work on huge files.
  function parseICS(text, {from = Date.now() - DAY, to = Date.now() + 30 * DAY, max = 500, cal = ''} = {}) {
    const src = String(text || ''); if (!/BEGIN:VCALENDAR/i.test(src)) throw new Error('That is not a calendar file.');
    const lines = src.replace(/\r?\n[ \t]/g, '').split(/\r?\n/); const raw = []; let cur = null, depth = 0;
    for (const line of lines) {
      if (/^BEGIN:VEVENT$/i.test(line)) {cur = {ex: []}; depth = 0; continue}
      if (!cur) continue;
      if (/^BEGIN:/i.test(line)) {depth++; continue}           // a reminder (VALARM) inside the event
      if (/^END:VEVENT$/i.test(line)) {if (cur.uid && cur.start) raw.push(cur); cur = null; continue}
      if (/^END:/i.test(line)) {depth--; continue}
      if (depth > 0) continue;
      const i = line.indexOf(':'); if (i < 0) continue;
      const [name, ...ps] = line.slice(0, i).split(';'); const params = ps.join(';'); const value = line.slice(i + 1);
      switch (name.toUpperCase()) {
        case 'UID': cur.uid = value.trim().slice(0, 300); break;
        case 'SUMMARY': cur.title = unesc(value).slice(0, 300); break;
        case 'LOCATION': cur.where = unesc(value).slice(0, 300); break;
        case 'URL': cur.url = safeUrl(value); break;
        case 'DTSTART': cur.start = stamp(value, params); break;
        case 'DTEND': cur.end = stamp(value, params); break;
        case 'DURATION': cur.dur = duration(value); break;
        case 'STATUS': cur.cancelled = /CANCELLED/i.test(value); break;
        case 'RRULE': cur.rrule = rule(value); break;
        case 'EXDATE': for (const v of value.split(',')) {const s = stamp(v, params); if (s) cur.ex.push(at(s))} break;
        case 'RECURRENCE-ID': cur.rid = stamp(value, params); break;
      }
    }
    const moved = new Map();   // uid -> Map(original start -> replacement or null when cancelled)
    for (const e of raw) if (e.rid) {if (!moved.has(e.uid)) moved.set(e.uid, new Map()); moved.get(e.uid).set(at(e.rid), e.cancelled ? null : e)}
    const out = [];
    const push = (e, s, t0) => {
      const len = e.end ? at(e.end) - at(e.start) : e.dur || (e.start.allDay ? DAY : 0);
      const start = s.allDay ? new Date(s.y, s.mo - 1, s.d).getTime() : at(s); const end = s.allDay ? new Date(s.y, s.mo - 1, s.d + Math.max(1, Math.round(len / DAY))).getTime() : start + Math.max(0, len);
      if (end <= from && start < from || start >= to) return;
      out.push({id: e.uid + '@' + (t0 ?? start), title: e.title || 'Untitled', start, end, allDay: !!s.allDay, where: e.where || '', url: e.url || '', cal});
    };
    for (const e of raw) {
      if (e.rid || e.cancelled) continue;
      const mv = moved.get(e.uid);
      if (!e.rrule) {push(e, e.start); continue}
      const skip = new Set(e.ex);
      for (const c of occurrences(e.start, e.rrule, to, 5000)) {
        const t = at(c); if (skip.has(t)) continue;
        if (mv && mv.has(t)) {const r = mv.get(t); if (r) push(r, r.start, t); continue}
        push(e, c, t); if (out.length >= max * 4) break;
      }
      if (mv) for (const [t, r] of mv) if (r && !(t >= from && t < to)) push(r, r.start, t);   // moved into the window from outside it
    }
    const seen = new Set();
    return out.filter(e => !seen.has(e.id) && seen.add(e.id)).sort((a, b) => a.start - b.start).slice(0, max);
  }

  // Reads the event lists that calendar services answer with. It looks for the usual field names
  // (summary/title/name/subject, start.dateTime/start.date/start_time/startTime, location, htmlLink/url)
  // in any list of objects inside the answer, so a new calendar service usually needs no new code here.
  const pick = (o, ks) => {for (const k of ks) if (o && o[k] != null && o[k] !== '') return o[k]; return undefined};
  function when(v, tzHint) {
    if (v == null) return null;
    if (typeof v === 'object') {
      const s = pick(v, ['dateTime', 'date_time', 'datetime']); if (s) return when(s, v.timeZone || tzHint);
      const d = pick(v, ['date']); if (d) return when(String(d).slice(0, 10), tzHint);
      return null;
    }
    const s = String(v).trim();
    if (/^\d{4}-\d\d-\d\d$/.test(s)) {const [y, mo, d] = s.split('-').map(Number); return {t: new Date(y, mo - 1, d).getTime(), allDay: true}}
    if (/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(s)) {
      if (/[zZ]|[+-]\d\d:?\d\d$/.test(s)) {const t = Date.parse(s); return isNaN(t) ? null : {t, allDay: false}}
      const [y, mo, d, h, mi] = s.match(/\d+/g).map(Number); const z = zoneOf(tzHint);
      return {t: wall({y, mo, d, h, mi}, z), allDay: false};
    }
    if (/^\d{10,13}$/.test(s)) return {t: s.length === 10 ? +s * 1000 : +s, allDay: false};
    return null;
  }
  function eventOf(o, cal) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    const title = pick(o, ['summary', 'title', 'name', 'subject']); const s = when(pick(o, ['start', 'start_time', 'startTime', 'startDate', 'start_at', 'begin']));
    if (title == null || !s) return null;
    if (/cancel/i.test(String(o.status || '')) || o.isCancelled === true) return null;
    if ((o.attendees || []).some?.(a => a && a.self && a.responseStatus === 'declined')) return null;
    const e = when(pick(o, ['end', 'end_time', 'endTime', 'endDate', 'end_at', 'finish']));
    const allDay = !!(s.allDay || o.allDay || o.isAllDay || o.all_day);
    const loc = pick(o, ['location', 'place', 'venue']); const where = typeof loc === 'string' ? loc : loc && typeof loc === 'object' ? String(pick(loc, ['displayName', 'location', 'name', 'address']) || '') : '';
    const join = typeof loc === 'object' && loc ? safeUrl(loc.join_url) : '';
    const url = safeUrl(pick(o, ['htmlLink', 'webLink', 'html_url', 'url', 'link'])) || join || safeUrl(o.hangoutLink) || safeUrl(o.onlineMeeting?.joinUrl);
    return {id: String(pick(o, ['id', 'iCalUID', 'uid', 'uri']) ?? (title + s.t)).slice(0, 300), title: String(title).slice(0, 300) || 'Untitled', start: s.t, end: e ? e.t : s.t + (allDay ? DAY : 0), allDay, where: where.slice(0, 300), url, cal};
  }
  function fromAny(payload, cal = '', depth = 0) {
    if (payload == null || depth > 4) return [];
    if (typeof payload === 'string') {try {return fromAny(JSON.parse(payload), cal, depth + 1)} catch {return []}}
    if (Array.isArray(payload)) {
      const evs = payload.map(o => eventOf(o, cal)).filter(Boolean);
      return evs.length ? evs : payload.flatMap(x => typeof x === 'object' ? fromAny(x, cal, depth + 1) : []);
    }
    if (typeof payload !== 'object') return [];
    const one = eventOf(payload, cal); if (one && depth > 0) return [one];
    return Object.values(payload).flatMap(v => v && typeof v === 'object' ? fromAny(v, cal, depth + 1) : []);
  }

  // Upcoming events, soonest first, grouped by day: [{day: epoch of local midnight, events: [...]}].
  function agenda(events, now = Date.now(), days = 14, max = 50) {
    const startOfToday = new Date(new Date(now).setHours(0, 0, 0, 0)).getTime(); const until = startOfToday + days * DAY;
    const seen = new Set(); const list = events.filter(e => e && e.end > now && e.start < until && !seen.has(e.cal + '|' + e.id) && seen.add(e.cal + '|' + e.id))
      .sort((a, b) => a.start - b.start || (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0)).slice(0, max);
    const groups = new Map();
    for (const e of list) {const d = Math.max(startOfToday, new Date(new Date(e.start).setHours(0, 0, 0, 0)).getTime()); if (!groups.has(d)) groups.set(d, []); groups.get(d).push(e)}
    return [...groups].map(([day, evs]) => ({day, events: evs}));
  }
  const dayLabel = (day, now = Date.now()) => {
    const t0 = new Date(new Date(now).setHours(0, 0, 0, 0)).getTime(); const n = Math.round((day - t0) / DAY);
    return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : new Date(day).toLocaleDateString('en-US', {weekday: 'short'});
  };
  const timeLabel = e => e.allDay ? 'All day' : new Date(e.start).toLocaleTimeString('en-US', {hour: 'numeric', minute: '2-digit'}).replace(':00', '');

  root.Cal = {parseICS, fromAny, eventOf, agenda, dayLabel, timeLabel, safeUrl, zoneOf, DAY};
})(typeof window !== 'undefined' ? window : globalThis);
