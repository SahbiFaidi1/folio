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
fetch('/api/me').then(r => r.json()).then(j => {if (j.user) location.href = '/'; else if (j.setup) show('signup', true)}).catch(() => {});
$('#toggle').onclick = () => show(mode === 'login' ? 'signup' : 'login');
$('#f').onsubmit = async e => {
  e.preventDefault(); $('#err').textContent = ''; $('#go').disabled = true;
  const body = {email: $('#email').value, password: $('#password').value, name: $('#name').value, invite: $('#invite').value};
  try {
    const r = await fetch(mode === 'login' ? '/api/login' : '/api/signup', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Folio': '1'}, body: JSON.stringify(body)});
    const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Could not sign in.');
    location.href = '/';
  } catch (x) {$('#err').textContent = x.message; $('#go').disabled = false}
};
}
