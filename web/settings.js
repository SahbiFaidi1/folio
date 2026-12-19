{
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
async function call(method, url, body) {
  const r = await fetch(url, {method, headers: {'Content-Type': 'application/json', 'X-Folio': '1'}, body: body === undefined ? undefined : JSON.stringify(body)});
  if (r.status === 401) {location.href = '/login.html'; throw new Error('Signed out')}
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Request failed'); return j;
}
const fail = e => {$('#err').textContent = e.message};
let me;
async function draw() {
  const j = await call('GET', '/api/me'); me = j.user; const desk = j.mode === 'desktop';
  $('#whoami').textContent = desk ? 'This Mac. Your workspace is stored on this computer.' : `${me.email} · ${me.role}`;
  $('#name').value = me.name;
  const ai = j.ai || {};
  $('#ai').innerHTML = ai.provider ? `<b>On.</b> ${esc(ai.label)} (${esc(ai.model || '')}). ${ai.credential ? `The key is held by ${esc(ai.credential)}; this page never receives it.` : 'No key is stored.'}`
    : desk ? '<b>Off.</b> Add a Claude API key below, or install and sign in to Claude Code on this Mac. Other providers are set with environment variables.' : '<b>Off.</b> The person running the server turns it on by choosing a provider: Claude, any OpenAI-compatible service, a local model, or their own engine.';
  $('#keyBox').hidden = !window.folioDesktop;
  $('#outH').hidden = $('#out').hidden = desk; $('#people').hidden = desk;
  if (desk) return;
  const {users} = await call('GET', '/api/users'); const own = me.role === 'owner';
  $('#users').innerHTML = users.map(u => `<div class="row"><span class="grow">${esc(u.name)}${u.email ? ` <span class="mut">${esc(u.email)}</span>` : ''}</span>${own && u.role !== 'owner' ? `<select data-role="${esc(u.id)}" aria-label="Role of ${esc(u.name)}"><option value="member"${u.role === 'member' ? ' selected' : ''}>Member</option><option value="viewer"${u.role === 'viewer' ? ' selected' : ''}>Viewer</option></select><button class="danger" data-rm="${esc(u.id)}" data-n="${esc(u.name)}">Remove</button>` : `<span class="mut">${esc(u.role)}</span>`}</div>`).join('');
  $('#owner').hidden = !own;
  if (own) {const {invites} = await call('GET', '/api/admin/invites'); $('#invites').innerHTML = invites.map(i => `<div class="row"><code class="grow">${esc(i.code)}</code><span class="mut">${esc(i.role)}</span><button data-drop="${esc(i.code)}">Cancel</button></div>`).join('')}
}
$('#saveName').onclick = () => call('POST', '/api/profile', {name: $('#name').value}).then(draw, fail);
$('#invite').onclick = () => call('POST', '/api/admin/invites', {role: $('#role').value}).then(draw, fail);
$('#out').onclick = () => call('POST', '/api/logout', {}).then(() => {location.href = '/login.html'}, fail);
$('#saveKey').onclick = async () => {try {await window.folioDesktop.setKey($('#key').value.trim()); $('#key').value = ''; draw()} catch (e) {fail(e)}};
$('#dropKey').onclick = async () => {try {await window.folioDesktop.setKey(''); draw()} catch (e) {fail(e)}};
document.addEventListener('change', e => {const id = e.target.dataset?.role; if (id) call('POST', '/api/admin/role', {id, role: e.target.value}).then(draw, fail)});
document.addEventListener('click', e => {
  const d = e.target.dataset || {};
  if (d.drop) call('DELETE', '/api/admin/invites?code=' + encodeURIComponent(d.drop)).then(draw, fail);
  if (d.rm && confirm(`Remove ${d.n}? They lose access; their private pages stay stored but nobody else can open them.`)) call('POST', '/api/admin/remove', {id: d.rm}).then(draw, fail);
});
draw().catch(fail);
}
