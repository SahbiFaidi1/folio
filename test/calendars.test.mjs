// Upcoming events: the calendar reader (repeating events, time zones, service answers) and the calendars
// each person connects, end to end against a real server and a stand-in calendar. All events are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtempSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../server/index.js';
import {Cal} from '../server/integrations/mycalendars.js';

const iso = t => new Date(t).toISOString();
const ICS = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:weekly
SUMMARY:Weekly sync
DTSTART;TZID=W. Europe Standard Time:20261201T090000
DTEND;TZID=W. Europe Standard Time:20261201T093000
RRULE:FREQ=WEEKLY;BYDAY=TU,TH
EXDATE;TZID=W. Europe Standard Time:20261222T090000
BEGIN:VALARM
TRIGGER:-PT10M
SUMMARY:Not an event
END:VALARM
END:VEVENT
BEGIN:VEVENT
UID:weekly
RECURRENCE-ID;TZID=W. Europe Standard Time:20261224T090000
SUMMARY:Weekly sync (moved)
DTSTART;TZID=W. Europe Standard Time:20261223T150000
DTEND;TZID=W. Europe Standard Time:20261223T153000
END:VEVENT
BEGIN:VEVENT
UID:holiday
SUMMARY:Holiday
DTSTART;VALUE=DATE:20261225
DTEND;VALUE=DATE:20261227
END:VEVENT
BEGIN:VEVENT
UID:monthly
SUMMARY:Monthly review
DTSTART:20260130T140000Z
DURATION:PT1H
RRULE:FREQ=MONTHLY;BYDAY=-1FR;COUNT=24
END:VEVENT
BEGIN:VEVENT
UID:gone
SUMMARY:Cancelled thing
STATUS:CANCELLED
DTSTART:20261221T100000Z
END:VEVENT
BEGIN:VEVENT
UID:dst
SUMMARY:Daily standup
DTSTART;TZID=America/New_York:20270310T090000
DTEND;TZID=America/New_York:20270310T091500
RRULE:FREQ=DAILY;UNTIL=20270316T235959Z
END:VEVENT
END:VCALENDAR`.replace(/\n/g, '\r\n');

test('a calendar file: repeating events, skipped and moved dates, all-day, durations, time zones', () => {
  const ev = Cal.parseICS(ICS, {from: Date.UTC(2026, 11, 20), to: Date.UTC(2027, 0, 1)});
  const at = t => ev.filter(e => e.title === t).map(e => iso(e.start));
  assert.deepEqual(at('Weekly sync'), ['2026-12-29T08:00:00.000Z', '2026-12-31T08:00:00.000Z']);   // the 22nd is skipped, the 24th moved
  assert.deepEqual(at('Weekly sync (moved)'), ['2026-12-23T14:00:00.000Z']);
  assert.deepEqual(at('Monthly review'), ['2026-12-25T14:00:00.000Z']);                            // last Friday of the month
  assert.equal(ev.find(e => e.title === 'Monthly review').end - ev.find(e => e.title === 'Monthly review').start, 36e5);
  const h = ev.find(e => e.title === 'Holiday'); assert.equal(h.allDay, true); assert.equal(Math.round((h.end - h.start) / 864e5), 2);
  assert.ok(!ev.some(e => /Cancelled|Not an event/.test(e.title)));
  // across the US daylight-saving change on 14 March 2027 the standup stays at 9:00 New York time
  const dst = Cal.parseICS(ICS, {from: Date.UTC(2027, 2, 12), to: Date.UTC(2027, 2, 17)}).filter(e => e.title === 'Daily standup').map(e => iso(e.start));
  assert.deepEqual(dst, ['2027-03-12T14:00:00.000Z', '2027-03-13T14:00:00.000Z', '2027-03-14T13:00:00.000Z', '2027-03-15T13:00:00.000Z', '2027-03-16T13:00:00.000Z']);
  assert.throws(() => Cal.parseICS('<html>not a calendar</html>'), /not a calendar file/);
});

test('answers from calendar services are read whatever they call their fields', () => {
  const google = {events: [
    {id: 'a', summary: 'Design review', start: {dateTime: '2026-12-21T10:00:00+01:00'}, end: {dateTime: '2026-12-21T11:00:00+01:00'}, location: 'Room 4', htmlLink: 'https://calendar.example.com/a'},
    {id: 'b', summary: 'Offsite', start: {date: '2026-12-22'}, end: {date: '2026-12-23'}},
    {id: 'c', summary: 'Dropped', status: 'cancelled', start: {date: '2026-12-22'}},
    {id: 'd', summary: 'Declined', start: {dateTime: '2026-12-22T10:00:00Z'}, attendees: [{self: true, responseStatus: 'declined'}]}
  ]};
  const g = Cal.fromAny(google, 'g');
  assert.deepEqual(g.map(e => e.title), ['Design review', 'Offsite']);
  assert.equal(g[0].start, Date.parse('2026-12-21T09:00:00Z')); assert.equal(g[0].where, 'Room 4'); assert.equal(g[0].url, 'https://calendar.example.com/a');
  assert.equal(g[1].allDay, true);
  const calendly = {collection: [{name: 'Intro call', start_time: '2026-12-22T09:00:00.000000Z', end_time: '2026-12-22T09:30:00.000000Z', location: {type: 'zoom', join_url: 'https://meet.example.com/j/1'}}]};
  assert.deepEqual(Cal.fromAny(calendly).map(e => [e.title, iso(e.start), e.url]), [['Intro call', '2026-12-22T09:00:00.000Z', 'https://meet.example.com/j/1']]);
  const outlook = {value: [{subject: 'Budget', start: {dateTime: '2026-12-23T08:00:00.0000000', timeZone: 'UTC'}, end: {dateTime: '2026-12-23T09:00:00.0000000', timeZone: 'UTC'}, location: {displayName: 'HQ'}, webLink: 'javascript:alert(1)'}]};
  const o = Cal.fromAny(outlook); assert.equal(o[0].title, 'Budget'); assert.equal(iso(o[0].start), '2026-12-23T08:00:00.000Z'); assert.equal(o[0].where, 'HQ'); assert.equal(o[0].url, '');
  assert.deepEqual(Cal.fromAny(JSON.stringify(google)).length, 2);
});

test('the agenda groups upcoming events by day and drops what has ended', () => {
  const now = Date.UTC(2026, 11, 21, 12);
  const ev = [{id: 1, cal: 'x', title: 'Past', start: now - 7200e3, end: now - 3600e3}, {id: 2, cal: 'x', title: 'Now', start: now - 600e3, end: now + 600e3}, {id: 3, cal: 'x', title: 'Later', start: now + 3 * 864e5, end: now + 3 * 864e5 + 1}, {id: 2, cal: 'x', title: 'Now', start: now - 600e3, end: now + 600e3}];
  const g = Cal.agenda(ev, now);
  assert.deepEqual(g.map(x => x.events.map(e => e.title)), [['Now'], ['Later']]);
  assert.equal(Cal.dayLabel(g[0].day, now), 'Today');
});

// A stand-in calendar service.
let feed = ICS;
const outside = http.createServer((req, res) => {
  if (req.url === '/me.ics') {res.writeHead(200, {'Content-Type': 'text/calendar'}); return res.end(feed)}
  res.writeHead(200, {'Content-Type': 'text/html'}); res.end('<html>login page</html>');
});
await new Promise(r => outside.listen(0, '127.0.0.1', r));
const out = 'http://127.0.0.1:' + outside.address().port;
const dir = mkdtempSync(path.join(os.tmpdir(), 'folio-cal-'));
const app = createApp({mode: 'web', dataDir: dir, seedDir: path.join(dir, 'no-seed'), env: {FOLIO_AI: 'off', FOLIO_ALLOW_PRIVATE_URLS: '1'}});
await new Promise(r => app.server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + app.server.address().port;
test.after(() => {app.server.closeAllConnections(); app.server.close(); outside.close(); rmSync(dir, {recursive: true, force: true})});
function client() {
  let cookie = '';
  return async (method, url, body) => {
    const r = await fetch(base + url, {method, headers: {'X-Folio': '1', 'Content-Type': 'application/json', ...(cookie ? {Cookie: cookie} : {})}, body: body === undefined ? undefined : JSON.stringify(body)});
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return {status: r.status, json: await r.json().catch(() => null)};
  };
}
const owner = client(), ana = client();
const pw = () => 'pw-' + Math.random().toString(36).slice(2) + '-A1';

test('each person connects their own calendars, and nobody else can see or read them', async () => {
  assert.equal((await owner('POST', '/api/signup', {email: 'o@example.test', name: 'Olive', password: pw()})).status, 200);
  const {json: inv} = await owner('POST', '/api/admin/invites', {role: 'viewer'});
  assert.equal((await ana('POST', '/api/signup', {email: 'a@example.test', name: 'Ana', password: pw(), invite: inv.code})).status, 200);

  const bad = await ana('POST', '/api/calendars', {name: 'Nope', url: out + '/login'});
  assert.equal(bad.status, 502); assert.match(bad.json.error, /not a calendar/);
  assert.equal((await ana('POST', '/api/calendars', {url: 'not an address'})).status, 400);

  const add = await ana('POST', '/api/calendars', {name: 'Work', url: out + '/me.ics'});   // even a viewer can connect their own
  assert.equal(add.status, 200); assert.equal(add.json.name, 'Work'); assert.ok(!('url' in add.json), 'the address is not sent back');
  const id = add.json.id;
  assert.deepEqual((await ana('GET', '/api/calendars')).json.calendars.map(c => c.name), ['Work']);
  assert.deepEqual((await owner('GET', '/api/calendars')).json.calendars, [], 'the owner does not see it');
  assert.equal((await owner('GET', `/api/calendars/events?id=${id}`)).status, 404, 'nor read it');
  assert.equal((await owner('DELETE', `/api/calendars?id=${id}`)).status, 200);
  assert.equal((await ana('GET', '/api/calendars')).json.calendars.length, 1, 'nor remove it');

  const from = Date.UTC(2026, 11, 20), to = Date.UTC(2027, 0, 1);
  const ev = (await ana('GET', `/api/calendars/events?id=${id}&from=${from}&to=${to}`)).json.events;
  assert.deepEqual(ev.map(e => e.title), ['Weekly sync (moved)', 'Holiday', 'Monthly review', 'Weekly sync', 'Weekly sync']);
  assert.equal((await ana('GET', `/api/calendars/events?id=${id}&from=${from}&to=${from + 200 * 864e5}`)).status, 400);
  // events are not written into the workspace
  for (const col of ['pages', 'rows', 'dbs']) assert.ok(!JSON.stringify((await ana('GET', '/api/docs?col=' + col)).json).includes('Weekly sync'));

  assert.equal((await ana('DELETE', `/api/calendars?id=${id}`)).status, 200);
  assert.deepEqual((await ana('GET', '/api/calendars')).json.calendars, []);
  assert.equal((await ana('GET', `/api/calendars/events?id=${id}`)).status, 404);
});
