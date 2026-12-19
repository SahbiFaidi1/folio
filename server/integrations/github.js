// GitHub, incoming: issues and pull requests of a repository appear as rows of a database and stay up to date.
// GitHub calls an address here whenever something changes; each call is checked against a shared secret.
import {createHmac, createHash, timingSafeEqual} from 'node:crypto';

const o = (...names) => names.map(n => {const [name, color] = n.split(':'); return {name, color: color || 'gray'}});
export const GITHUB_DB = {
  title: 'GitHub', icon: '🐙',
  schema: {Title: {type: 'title'}, State: {type: 'status', options: o('Open:green', 'Draft:gray', 'Merged:purple', 'Closed:red')}, Type: {type: 'select', options: o('Issue:blue', 'Pull request:orange')},
    Repository: {type: 'text'}, Number: {type: 'number'}, Author: {type: 'text'}, Labels: {type: 'multi_select', options: []}, Link: {type: 'url'}, Updated: {type: 'date'}},
  views: [{name: 'Open', type: 'table'}, {name: 'By state', type: 'board', groupBy: 'State'}, {name: 'By type', type: 'board', groupBy: 'Type'}, {name: 'Activity', type: 'calendar'}],
};
export function verify(secret, raw, header) {
  const want = Buffer.from('sha256=' + createHmac('sha256', secret).update(raw).digest('hex')); const got = Buffer.from(String(header || ''));
  return want.length === got.length && timingSafeEqual(want, got);
}
// Turns one GitHub call into a row, or null when the call is about something else.
export function toRow(event, payload) {
  const item = event === 'issues' ? payload.issue : event === 'pull_request' ? payload.pull_request : null;
  if (!item || !payload.repository?.full_name || !Number.isInteger(item.number)) return null;
  if (event === 'issues' && item.pull_request) return null;
  const pr = event === 'pull_request';
  const state = pr ? (item.merged ? 'Merged' : item.state === 'closed' ? 'Closed' : item.draft ? 'Draft' : 'Open') : item.state === 'closed' ? 'Closed' : 'Open';
  const link = String(item.html_url || ''); const repo = String(payload.repository.full_name).slice(0, 140);
  return {
    key: `${repo}#${pr ? 'pr' : 'issue'}#${item.number}`, title: String(item.title || '').slice(0, 300), deleted: payload.action === 'deleted',
    props: {State: state, Type: pr ? 'Pull request' : 'Issue', Repository: repo, Number: item.number, Author: String(item.user?.login || '').slice(0, 60),
      Labels: (item.labels || []).map(l => String(l?.name || '').slice(0, 50)).filter(Boolean).slice(0, 20), Link: /^https:\/\/github\.com\//.test(link) ? link : '', Updated: {start: String(item.updated_at || new Date().toISOString()).slice(0, 10)}},
  };
}
export const rowId = (connId, key) => 'gh' + createHash('sha256').update(connId + '\n' + key).digest('hex').slice(0, 30);
