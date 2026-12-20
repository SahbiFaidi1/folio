{
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
async function call(method, url, body) {
  const r = await fetch(url, {method, headers: {'Content-Type': 'application/json', 'X-Folio': '1', ...(ws && url !== '/api/me' ? {'X-Folio-Workspace': ws.id} : {})}, body: body === undefined ? undefined : JSON.stringify(body)});
  if (r.status === 401) {location.href = '/login.html'; throw new Error('Signed out')}
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Request failed'); return j;
}
const fail = e => {$('#err').textContent = e.message};
let me, ws;
const link = code => `${location.origin}/login.html?invite=${encodeURIComponent(code)}`;
async function draw() {
  const j = await call('GET', '/api/me'); me = j.user; const desk = j.mode === 'desktop'; ws = j.ws;
  if (!ws) {$('#whoami').textContent = 'You are not a member of any workspace yet. Open an invite link to join one.'; for (const id of ['#wsBox', '#people', '#integ', '#impBox', '#exp']) $(id).hidden = true; return}
  $('#whoami').textContent = desk ? `This Mac. ${ws.name} is stored on this computer.` : `${me.email} · ${me.role === 'owner' ? 'owner' : me.role === 'viewer' ? 'can view' : 'can edit'} in ${ws.name}`;
  $('#wsN').value = ws.name; $('#wsN').disabled = $('#wsSave').hidden = me.role !== 'owner';
  $('#wsLeave').hidden = ws.id === 'main' || me.role === 'owner' || desk; $('#wsDel').hidden = ws.id === 'main' || me.role !== 'owner';
  $('#wsInfo').textContent = (j.workspaces || []).length > 1 ? `You belong to ${j.workspaces.length} workspaces. Switch between them from the workspace menu at the top left.` : 'Start another workspace from the workspace menu at the top left.';
  $('#name').value = me.name;
  const ai = j.ai || {};
  $('#ai').innerHTML = ai.provider ? `<b>On.</b> ${esc(ai.label)} (${esc(ai.model || '')}). ${ai.credential ? `The key is held by ${esc(ai.credential)}; this page never receives it.` : 'No key is stored.'}`
    : desk ? '<b>Off.</b> Add a Claude API key below, or install and sign in to Claude Code on this Mac. Other providers are set with environment variables.' : '<b>Off.</b> The person running the server turns it on by choosing a provider: Claude, any OpenAI-compatible service, a local model, or their own engine.';
  $('#keyBox').hidden = !window.folioDesktop;
  $('#outH').hidden = $('#outBar').hidden = $('#pwBox').hidden = desk; $('#impBox').hidden = me.role === 'viewer'; $('#people').hidden = desk;
  if (desk) return drawInteg(true);
  const {users} = await call('GET', '/api/users'); const own = me.role === 'owner';
  $('#users').innerHTML = users.map(u => `<div class="row"><span class="grow">${esc(u.name)}${u.email ? ` <span class="mut">${esc(u.email)}</span>` : ''}</span>${own && u.role !== 'owner' ? `<select data-role="${esc(u.id)}" aria-label="Role of ${esc(u.name)}"><option value="member"${u.role === 'member' ? ' selected' : ''}>Member</option><option value="viewer"${u.role === 'viewer' ? ' selected' : ''}>Viewer</option></select><button class="danger" data-rm="${esc(u.id)}" data-n="${esc(u.name)}">Remove</button>` : `<span class="mut">${esc(u.role)}</span>`}</div>`).join('');
  $('#owner').hidden = !own;
  drawInteg(own);
  if (own) {const {invites} = await call('GET', '/api/admin/invites'); $('#invites').innerHTML = invites.map(i => `<div class="row"><code class="grow" style="overflow-wrap:anywhere">${esc(link(i.code))}</code><button data-copy="${esc(link(i.code))}">Copy</button><span class="mut">${esc(i.role)} · works until ${esc(new Date(i.expires).toLocaleDateString())}</span><button data-drop="${esc(i.code)}">Cancel</button></div>`).join('')}
}
$('#exp').onclick = async () => {
  try {
    $('#exp').disabled = true; $('#impOut').textContent = 'Preparing the export…';
    const r = await fetch('/api/export', {headers: {'X-Folio': '1', 'X-Folio-Workspace': ws.id}}); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Export failed');
    const name = (r.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'folio-export.zip';
    const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4);
    $('#impOut').textContent = `Downloaded ${name}.`;
  } catch (e) {$('#impOut').textContent = ''; fail(e)} finally {$('#exp').disabled = false}
};
$('#imp').onclick = async () => {
  const f = $('#impFile').files[0]; if (!f) return fail(new Error('Choose a zip file first.'));
  const into = $('#into').value;
  if (into === 'shared' && !confirm(`Add the contents of ${f.name} to the shared workspace? Everyone will see them, except pages that were private in the archive.`)) return;
  try {
    $('#imp').disabled = true; $('#err').textContent = ''; $('#impOut').textContent = 'Importing…';
    const r = await fetch('/api/import?into=' + into, {method: 'POST', headers: {'X-Folio': '1', 'Content-Type': 'application/zip', 'X-Folio-Workspace': ws.id}, body: f});
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Import failed');
    const c = j.counts || {}; const n = (k, w) => `${c[k] || 0} ${w}${c[k] === 1 ? '' : 's'}`;
    $('#impOut').innerHTML = `<b>Imported</b> from ${esc(j.source)}: ${n('pages', 'page')}, ${n('databases', 'database')}, ${n('rows', 'row')}, ${n('files', 'file')}${c.private ? `, ${c.private} kept private to you` : ''}. <a href="/#p-${esc(j.root)}">Open it</a>.${j.skipped?.length ? `<br>Skipped: ${j.skipped.map(esc).join('; ')}` : ''}`;
    $('#impFile').value = '';
  } catch (e) {$('#impOut').textContent = ''; fail(e)} finally {$('#imp').disabled = false}
};
$('#wsSave').onclick = () => call('POST', '/api/workspace', {name: $('#wsN').value}).then(() => {location.reload()}, fail);
$('#wsLeave').onclick = () => confirm(`Leave ${ws.name}? You lose access until someone invites you again. Your private pages there stay stored but nobody can open them.`) && call('POST', '/api/workspaces/leave', {id: ws.id}).then(() => {location.href = '/'}, fail);
$('#wsDel').onclick = () => {
  const n = prompt(`Delete ${ws.name} for everyone in it? Type its name to confirm. (The server keeps a copy aside, so an administrator can still bring it back.)`);
  if (n === null) return; if (n !== ws.name) return fail(new Error('The name did not match. Nothing was deleted.'));
  call('DELETE', '/api/workspace?confirm=' + encodeURIComponent(n)).then(() => {location.href = '/'}, fail);
};
$('#saveName').onclick = () => call('POST', '/api/profile', {name: $('#name').value}).then(draw, fail);
$('#invite').onclick = () => call('POST', '/api/admin/invites', {role: $('#role').value}).then(draw, fail);
$('#out').onclick = () => call('POST', '/api/logout', {}).then(() => {location.href = '/login.html'}, fail);
$('#outAll').onclick = () => confirm('Sign out on every device, this one included?') && call('POST', '/api/logout', {everywhere: true}).then(() => {location.href = '/login.html'}, fail);
$('#pwSave').onclick = async () => {
  try {$('#err').textContent = ''; await call('POST', '/api/password', {current: $('#pwCur').value, next: $('#pwNew').value}); $('#pwCur').value = $('#pwNew').value = ''; $('#pwOut').textContent = 'Password changed. Other devices are signed out.'}
  catch (e) {$('#pwOut').textContent = ''; fail(e)}
};
$('#saveKey').onclick = async () => {try {await window.folioDesktop.setKey($('#key').value.trim()); $('#key').value = ''; draw()} catch (e) {fail(e)}};
$('#dropKey').onclick = async () => {try {await window.folioDesktop.setKey(''); draw()} catch (e) {fail(e)}};
document.addEventListener('change', e => {const id = e.target.dataset?.role; if (id) call('POST', '/api/admin/role', {id, role: e.target.value}).then(draw, fail)});
document.addEventListener('click', e => {
  const d = e.target.dataset || {};
  if (d.copy) navigator.clipboard?.writeText(d.copy).then(() => {e.target.textContent = 'Copied'}, () => {});
  if (d.drop) call('DELETE', '/api/admin/invites?code=' + encodeURIComponent(d.drop)).then(draw, fail);
  if (d.rm && confirm(`Remove ${d.n}? They lose access; their private pages stay stored but nobody else can open them.`)) call('POST', '/api/admin/remove', {id: d.rm}).then(draw, fail);
});

/* ---------- integrations (owner) ---------- */
const KIND = {feed: 'Calendar out', ics: 'Calendar in', hook: 'Notifications', github: 'GitHub', token: 'API token'};
const HINT = {
  feed: 'You get a secret address. Add it in your calendar app under "Add calendar → From URL". Anyone who has the address can see the dated rows of that database. Calendar apps refresh on their own schedule, often every few hours.',
  ics: 'Paste the calendar\'s .ics address (in Google Calendar: Settings → the calendar → "Secret address in iCal format"). Events become rows and are refreshed every 15 minutes. A repeating event arrives as its first date only. Changes you make to those rows here are not sent back to the calendar.',
  slack: 'Paste a Slack "incoming webhook" address for the channel. A short line is posted when a shared page, row or comment changes. Page text is never sent, only titles and comments.',
  json: 'A signed JSON message is sent to your address when something shared changes. Check the X-Folio-Signature header with the secret you get.',
  github: 'You get an address and a secret to paste under the repository\'s Settings → Webhooks (content type: application/json; events: Issues and Pull requests). A "GitHub" page with a database is created. The server must be reachable from the internet.',
  token: 'A token lets a script or a tool like Zapier read shared pages and databases and add rows and pages through /api/v1. It never reaches private pages.',
};
let integ = null;
function drawForm() {
  const k = $('#ik').value; const dbs = (integ?.databases || []).filter(d => d.dated).map(d => `<option value="${esc(d.id)}">${esc(d.title)}</option>`).join('');
  const db = `<select id="idb" aria-label="Database">${dbs || '<option value="">No database with a date property yet</option>'}</select>`;
  $('#iform').innerHTML = (k === 'feed' ? db : k === 'ics' ? db + '<input id="iurl" placeholder="https://… .ics address" aria-label="Calendar address">' : k === 'slack' || k === 'json' ? '<input id="iurl" placeholder="https://…" aria-label="Address">' : k === 'token' ? '<select id="irole" aria-label="What the token may do"><option value="member">Read and add</option><option value="viewer">Read only</option></select><input id="iname" placeholder="What is it for?" aria-label="Name">' : '') + '<button id="iadd" class="pri">Connect</button>';
  $('#ihint').textContent = HINT[k];
}
async function drawInteg(own) {
  // Connections to other services belong to the first workspace for now.
  $('#integ').hidden = !own || ws?.id !== 'main'; if ($('#integ').hidden) return;
  integ = await call('GET', '/api/integrations');
  const when = t => t ? new Date(t).toLocaleString() : 'never';
  $('#conns').innerHTML = integ.connections.map(c => `<div class="row"><span class="grow"><b>${esc(c.kind === 'hook' ? (c.type === 'slack' ? 'Slack' : 'Webhook') : KIND[c.kind])}</b> ${esc(c.name || c.dbTitle || c.host || '')} <span class="mut">${esc(c.kind === 'ics' ? `${c.host} · ${c.error ? 'problem: ' + c.error : (c.count ?? 0) + ' events'} · checked ${when(c.last)}` : c.kind === 'hook' ? c.host + ' · ' + c.events.join(', ') : c.kind === 'token' ? (c.role === 'viewer' ? 'read only' : 'read and add') + ' · last used ' + when(c.lastUsed) : c.kind === 'github' ? 'into “' + c.dbTitle + '”' : '')}</span></span>${c.kind === 'ics' ? `<button data-isync="${esc(c.id)}">Sync now</button>` : ''}${c.kind === 'hook' ? `<button data-itest="${esc(c.id)}">Send a test</button>` : ''}<button class="danger" data-idrop="${esc(c.id)}">Disconnect</button></div>`).join('') || '<p class="mut">Nothing connected yet.</p>';
  drawForm();
}
$('#ik').onchange = () => {$('#isecret').hidden = true; drawForm()};
document.addEventListener('click', async e => {
  const d = e.target.dataset || {}; $('#err').textContent = '';
  try {
    if (e.target.id === 'iadd') {
      const k = $('#ik').value; const body = k === 'slack' || k === 'json' ? {kind: 'hook', type: k, url: $('#iurl').value.trim()} : {kind: k, db: $('#idb')?.value, url: $('#iurl')?.value.trim(), role: $('#irole')?.value, name: $('#iname')?.value};
      const r = await call('POST', '/api/integrations', body); const base = integ.baseUrl || location.origin; const line = (label, v) => `<div><span class="mut">${label}</span><br><code>${esc(v)}</code></div>`;
      const shown = [r.path && line(k === 'github' ? 'Payload URL' : 'Calendar address', base + r.path), r.secret && line('Secret', r.secret), r.token && line('Token', r.token)].filter(Boolean).join('');
      $('#isecret').innerHTML = shown ? `<b>Copy this now. It is not shown again.</b>${shown}` : `<b>Connected.</b>${r.total != null ? ` ${r.total} events brought in.` : ''}`; $('#isecret').hidden = false;
      await drawInteg(true);
    }
    if (d.isync) {const r = await call('POST', '/api/integrations/sync?id=' + encodeURIComponent(d.isync)); $('#isecret').innerHTML = `<b>Synced.</b> ${r.added} added, ${r.changed} changed, ${r.removed} removed.`; $('#isecret').hidden = false; await drawInteg(true)}
    if (d.itest) {await call('POST', '/api/integrations/test?id=' + encodeURIComponent(d.itest)); $('#isecret').innerHTML = '<b>Test sent.</b> The service accepted it.'; $('#isecret').hidden = false}
    if (d.idrop && confirm('Disconnect? Its address or token stops working at once.')) {await call('DELETE', '/api/integrations?id=' + encodeURIComponent(d.idrop)); await drawInteg(true)}
  } catch (x) {fail(x)}
});
draw().catch(fail);
}
