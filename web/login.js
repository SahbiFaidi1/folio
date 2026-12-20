{
const $ = s => document.querySelector(s);
let mode = 'login';
function show(m, first) {
  mode = m; const up = m === 'signup';
  $('#h').textContent = first ? 'Set up your workspace' : up ? 'Create your account' : 'Sign in';
  $('#sub').textContent = first ? 'The first account owns the workspace and invites everyone else.' : up ? 'Use the invite code your workspace owner gave you.' : "to your team's workspace";
  $('#nameRow').hidden = !up; $('#inviteRow').hidden = !up || first; $('#name').required = up;
  $('#password').autocomplete = up ? 'new-password' : 'current-password';
  $('#go').textContent = first ? 'Create workspace' : up ? 'Create account' : 'Sign in';
  $('#toggle').textContent = up ? 'Already have an account? Sign in' : 'Have an invite code? Create your account';
  $('#swap').hidden = !!first; $('#err').textContent = '';
}
// An invite link (login.html?invite=…): someone new creates an account with it; someone signed in joins at once.
const invite = new URLSearchParams(location.search).get('invite') || '';
const H = {'Content-Type': 'application/json', 'X-Folio': '1'};
async function join() {
  const r = await fetch('/api/workspaces/join', {method: 'POST', headers: H, body: JSON.stringify({code: invite})});
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Could not join.');
}
fetch('/api/me').then(r => r.json()).then(async j => {
  if (j.user) {
    if (!invite) {location.href = '/'; return}
    try {await join(); location.href = '/'} catch (x) {show('login'); $('#err').textContent = x.message + ' You are signed in; '; const a = document.createElement('a'); a.href = '/'; a.textContent = 'go to your workspace'; $('#err').append(a)}
    return;
  }
  if (j.setup) show('signup', true); else if (invite) {show('signup'); $('#invite').value = invite; $('#toggle').textContent = 'Already have an account? Sign in to join'}
}).catch(() => {});
$('#toggle').onclick = () => show(mode === 'login' ? 'signup' : 'login');
$('#f').onsubmit = async e => {
  e.preventDefault(); $('#err').textContent = ''; $('#go').disabled = true;
  const body = {email: $('#email').value, password: $('#password').value, name: $('#name').value, invite: $('#invite').value};
  try {
    const r = await fetch(mode === 'login' ? '/api/login' : '/api/signup', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Folio': '1'}, body: JSON.stringify(body)});
    const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Could not sign in.');
    if (mode === 'login' && invite) await join();   // signed in with an existing account: join the invited workspace
    location.href = '/';
  } catch (x) {$('#err').textContent = x.message; $('#go').disabled = false}
};
}
