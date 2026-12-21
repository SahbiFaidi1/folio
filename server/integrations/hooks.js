// Outgoing notifications: when something shared changes, tell another service.
//   slack: a Slack incoming-webhook address; posts a short line to the channel
//   json:  any address; posts a signed JSON event (for Zapier, Make, n8n or your own code)
// Only the shared collections are ever reported. Page text is not sent, only titles.
import {createHmac} from 'node:crypto';
import {safeRequest} from './net.js';

export const EVENTS = ['page', 'row', 'comment'];
const KIND = {pages: 'page', rows: 'row', comments: 'comment'};
const clip = (s, n) => {s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s};
const slackSafe = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function describe(col, id, data, who) {
  const type = KIND[col]; if (!type || !data || data.moved) return null;
  const action = data.deleted ? 'deleted' : type === 'comment' ? (data.resolved ? 'resolved' : 'added') : 'updated';
  const title = type === 'comment' ? clip(data.text, 300) : clip(data.title, 200) || 'Untitled';
  return {event: `${type}.${action}`, type, id, title, by: who || null, at: new Date().toISOString(), ...(type === 'row' ? {database: data.db || null} : {}), ...(type === 'comment' ? {page: data.page || null} : {})};
}
export function slackText(ev) {
  const who = ev.by ? `*${slackSafe(ev.by)}*` : 'Someone';
  if (ev.type === 'comment') return ev.event === 'comment.added' ? `${who} commented: ${slackSafe(ev.title)}` : `${who} ${ev.event.split('.')[1]} a comment`;
  return `${who} ${ev.event.split('.')[1]} the ${ev.type} “${slackSafe(ev.title)}”`;
}
export const sign = (secret, body) => 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');

// A delivery that fails (the service is down, a network hiccup) is tried again after 30 seconds and after 5 minutes.
// linkTo(id): the address that opens a page or row in the app (null: no links).
export function makeHooks({list, nameOf, allowed = () => true, baseUrl, linkTo = baseUrl ? id => `${baseUrl}/#p-${id}` : null, delayMs = 20000, retryMs = [30000, 300000], request = safeRequest}) {
  const timers = new Map(), retries = new Set();
  function attempt(hook, ev, n = 0) {
    if (!allowed(ev)) return;
    deliver(hook, ev).then(err => {
      if (!err) return;
      if (n >= retryMs.length) return console.error('[hook]', hook.id, 'gave up:', err);
      console.error('[hook]', hook.id, err, '(will try again)');
      const t = setTimeout(() => {retries.delete(t); if (list().some(h => h.id === hook.id)) attempt(hook, ev, n + 1)}, retryMs[n]); t.unref?.(); retries.add(t);
    });
  }
  async function deliver(hook, ev) {
    const link = linkTo && ev.type !== 'comment' ? linkTo(ev.id) : null;
    const body = hook.type === 'slack' ? JSON.stringify({text: slackText(ev) + (link ? ` <${link}|Open>` : '')}) : JSON.stringify({...ev, ...(link ? {url: link} : {})});
    const headers = {'Content-Type': 'application/json', ...(hook.type === 'json' && hook.secret ? {'X-Folio-Signature': sign(hook.secret, body)} : {})};
    try {const r = await request(hook.url, {method: 'POST', headers, body, maxBytes: 65536, timeoutMs: 8000}); return r.status >= 200 && r.status < 300 ? null : `The service answered ${r.status}.`}
    catch (e) {return e.message || 'Could not be delivered.'}
  }
  return {
    deliver,
    // Typing saves a page many times a minute; one notification per item is sent once it has been quiet.
    onChange(col, id, data, userId) {
      const ev = describe(col, id, data, nameOf(userId)); if (!ev || !allowed(ev)) return;
      for (const hook of list()) {
        if (!hook.events.includes(ev.type)) continue;
        const key = hook.id + '/' + col + '/' + id; clearTimeout(timers.get(key));
        const t = setTimeout(() => {timers.delete(key); attempt(hook, ev)}, ev.type === 'comment' ? 0 : delayMs);
        t.unref?.(); timers.set(key, t);
      }
    },
    close() {for (const t of timers.values()) clearTimeout(t); timers.clear(); for (const t of retries) clearTimeout(t); retries.clear()},
  };
}
