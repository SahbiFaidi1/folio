#!/usr/bin/env node
// Runs Folio for a team from one Mac. See docs/HOST-ON-A-MAC.md.
//   node scripts/mac-host.mjs install [--name "Acme"] [--url https://…] [--port 4010] [--backups <folder>] [--seed <folder>]
//   node scripts/mac-host.mjs doctor       checks encryption, network exposure, sleep, backups
//   node scripts/mac-host.mjs connect      puts the workspace on your private network (Tailscale) with HTTPS
//   node scripts/mac-host.mjs uninstall    stops it; the workspace data stays
// The server only ever listens on this Mac itself (127.0.0.1). The team reaches it through the private network.
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = 'com.folio.server', BACKUP = 'com.folio.backup';
const run = (cmd, args, opts = {}) => {const r = spawnSync(cmd, args, {encoding: 'utf8', timeout: 15000, ...opts}); return {ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '')}};
const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function paths(home = os.homedir()) {
  const base = path.join(home, 'Library', 'Application Support', 'Folio Server');
  return {base, data: path.join(base, 'data'), backups: path.join(base, 'backups'), logs: path.join(base, 'logs'), key: path.join(base, 'backup.key'), env: path.join(base, 'settings.env'), conf: path.join(base, 'host.json'),
    agents: path.join(home, 'Library', 'LaunchAgents'), serverPlist: path.join(home, 'Library', 'LaunchAgents', SERVER + '.plist'), backupPlist: path.join(home, 'Library', 'LaunchAgents', BACKUP + '.plist')};
}
function plist(o) {
  const val = v => Array.isArray(v) ? `<array>${v.map(val).join('')}</array>` : v === true ? '<true/>' : v === false ? '<false/>' : typeof v === 'number' ? `<integer>${v}</integer>`
    : typeof v === 'object' ? `<dict>${Object.entries(v).map(([k, x]) => `<key>${xml(k)}</key>${val(x)}`).join('')}</dict>` : `<string>${xml(v)}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">${val(o)}</plist>\n`;
}
export function tailscale() {
  for (const bin of ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale']) {
    if (!existsSync(bin)) continue;
    const st = run(bin, ['status', '--json']); let j = null; try {j = JSON.parse(st.out)} catch {}
    const name = j?.Self?.DNSName ? j.Self.DNSName.replace(/\.$/, '') : '';
    return {bin, running: j?.BackendState === 'Running', name};
  }
  return null;
}

// Writes everything the host needs. Returns what it wrote; starts nothing when dryRun is set.
export function install({home = os.homedir(), node = process.execPath, name = 'Folio', url = '', port = 4010, backups = '', seed = '', keep = 30, dryRun = false} = {}) {
  const p = paths(home); if (backups) p.backups = path.resolve(backups);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('The port must be a number between 1024 and 65535.');
  if (url && !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(url)) throw new Error('The address must look like https://name.example (no path).');
  for (const d of [p.base, p.data, p.logs, p.agents]) mkdirSync(d, {recursive: true});
  mkdirSync(p.backups, {recursive: true});
  for (const d of [p.base, p.data, p.logs]) chmodSync(d, 0o700);   // only this Mac user can read the workspace
  let newKey = false;
  if (!existsSync(p.key)) {writeFileSync(p.key, randomBytes(32).toString('base64url') + '\n', {mode: 0o600, flag: 'wx'}); newKey = true}
  chmodSync(p.key, 0o600);
  if (!existsSync(p.env)) writeFileSync(p.env, '# Optional settings for the Folio server on this Mac. One per line, NAME=value. Restart after a change.\n# AI: one provider, see docs/AI.md\n# ANTHROPIC_API_KEY=\n# FOLIO_AI_BASE_URL=\n# FOLIO_AI_KEY=\n# FOLIO_MODEL=\n', {mode: 0o600});
  chmodSync(p.env, 0o600);
  const env = {PORT: String(port), HOST: '127.0.0.1', FOLIO_DATA: p.data, FOLIO_NAME: name, FOLIO_SECURE: '1', FOLIO_TRUST_PROXY: '1', ...(url ? {FOLIO_URL: url} : {}), ...(seed ? {FOLIO_SEED: path.resolve(seed)} : {})};
  // caffeinate keeps the Mac awake while the server runs (on power; a closed lid still sleeps: see the guide).
  // Settings in the plist win over settings.env, so that file can never make the server listen on the network.
  writeFileSync(p.serverPlist, plist({Label: SERVER, ProgramArguments: ['/usr/bin/caffeinate', '-ims', node, '--disable-warning=ExperimentalWarning', '--env-file-if-exists=' + p.env, path.join(REPO, 'server', 'cli.js')],
    EnvironmentVariables: env, WorkingDirectory: REPO, RunAtLoad: true, KeepAlive: true, ThrottleInterval: 10, ProcessType: 'Interactive', StandardOutPath: path.join(p.logs, 'server.log'), StandardErrorPath: path.join(p.logs, 'server.log')}), {mode: 0o600});
  writeFileSync(p.backupPlist, plist({Label: BACKUP, ProgramArguments: [node, '--disable-warning=ExperimentalWarning', path.join(REPO, 'scripts', 'backup.mjs')],
    EnvironmentVariables: {FOLIO_DATA: p.data, FOLIO_BACKUPS: p.backups, FOLIO_BACKUP_KEY_FILE: p.key, FOLIO_BACKUP_KEEP: String(keep)}, WorkingDirectory: REPO,
    StartCalendarInterval: {Hour: 3, Minute: 15}, StandardOutPath: path.join(p.logs, 'backup.log'), StandardErrorPath: path.join(p.logs, 'backup.log')}), {mode: 0o600});
  writeFileSync(p.conf, JSON.stringify({port, url, name, backups: p.backups, repo: REPO}, null, 2), {mode: 0o600});
  if (!dryRun) {
    const dom = 'gui/' + process.getuid();
    for (const [label, file] of [[SERVER, p.serverPlist], [BACKUP, p.backupPlist]]) {
      run('launchctl', ['bootout', dom + '/' + label]);
      const r = run('launchctl', ['bootstrap', dom, file]); if (!r.ok) throw new Error(`Could not start ${label}: ${r.out.trim()}`);
    }
  }
  return {...p, newKey, port, url};
}
export function uninstall({home = os.homedir(), dryRun = false} = {}) {
  const p = paths(home);
  for (const [label, file] of [[SERVER, p.serverPlist], [BACKUP, p.backupPlist]]) {if (!dryRun) run('launchctl', ['bootout', `gui/${process.getuid()}/${label}`]); rmSync(file, {force: true})}
  return p;
}

const canConnect = (host, port) => new Promise(res => {const s = net.connect({host, port, timeout: 1500}); s.once('connect', () => {s.destroy(); res(true)}); s.once('error', () => res(false)); s.once('timeout', () => {s.destroy(); res(false)})});
export async function doctor({home = os.homedir()} = {}) {
  const p = paths(home), out = []; const add = (level, what, note = '') => out.push({level, what, note});
  let conf = {}; try {conf = JSON.parse(readFileSync(p.conf, 'utf8'))} catch {}
  const port = conf.port || 4010, backups = conf.backups || p.backups;
  const [maj, min] = process.versions.node.split('.').map(Number);
  add(maj > 22 || (maj === 22 && min >= 13) ? 'ok' : 'fail', `Node ${process.versions.node}`, 'Folio needs 22.13 or newer');
  const fv = run('fdesetup', ['status']).out;
  add(/FileVault is On/.test(fv) ? 'ok' : 'fail', 'Disk encryption (FileVault)', /On/.test(fv) ? '' : 'Turn on FileVault in System Settings → Privacy & Security. Without it, anyone holding this Mac can read the workspace.');
  const fw = run('/usr/libexec/ApplicationFirewall/socketfilterfw', ['--getglobalstate']).out;
  add(/enabled/i.test(fw) ? 'ok' : 'warn', 'macOS firewall', /enabled/i.test(fw) ? '' : 'Off. Folio itself is not exposed, but turn it on in System Settings → Network → Firewall for the rest of this Mac.');
  if (!existsSync(p.serverPlist)) add('fail', 'Server installed', 'Run: node scripts/mac-host.mjs install');
  else {
    add(run('launchctl', ['print', `gui/${process.getuid()}/${SERVER}`]).ok ? 'ok' : 'fail', 'Server set to start at login', 'Run install again');
    let healthy = false; try {healthy = (await (await fetch(`http://127.0.0.1:${port}/healthz`, {signal: AbortSignal.timeout(3000)})).json()).ok === true} catch {}
    add(healthy ? 'ok' : 'fail', 'Server answers', healthy ? '' : `See ${path.join(p.logs, 'server.log')}`);
    const lan = Object.values(os.networkInterfaces()).flat().filter(a => a && !a.internal && a.family === 'IPv4' && !a.address.startsWith('100.')).map(a => a.address);
    const open = []; for (const a of lan) if (await canConnect(a, port)) open.push(a);
    add(open.length ? 'fail' : 'ok', 'Not reachable from the office or Wi-Fi network directly', open.length ? `Port ${port} answers on ${open.join(', ')}. It must only listen on this Mac.` : '');
  }
  for (const [f, what] of [[p.data, 'Workspace folder'], [p.key, 'Backup key file']]) {
    if (!existsSync(f)) {add('fail', what, 'Missing. Run install.'); continue}
    const loose = statSync(f).mode & 0o077; add(loose ? 'fail' : 'ok', `${what} readable by this Mac user only`, loose ? `Run: chmod go-rwx "${f}"` : '');
  }
  const copies = existsSync(backups) ? readdirSync(backups).filter(n => /^folio-.*\.fbk$/.test(n)).sort() : [];
  const age = copies.length ? (Date.now() - statSync(path.join(backups, copies.at(-1))).mtimeMs) / 36e5 : Infinity;
  add(age < 36 ? 'ok' : 'warn', copies.length ? `Latest encrypted backup is ${Math.round(age)} hours old (${copies.length} kept)` : 'No backup yet', age < 36 ? '' : 'One is made every night at 03:15 while this Mac is on. Make one now: node scripts/mac-host.mjs backup');
  add(backups.startsWith(p.base) ? 'warn' : 'ok', 'Backups kept somewhere other than this Mac', backups.startsWith(p.base) ? 'They are on this Mac only. Run install again with --backups <a folder on another disk or in a cloud drive>. The files are encrypted.' : backups);
  const ts = tailscale();
  if (!ts) add('warn', 'Private network (Tailscale)', 'Not installed. Until it is, only this Mac can open the workspace.');
  else if (!ts.running) add('warn', 'Private network (Tailscale)', 'Installed but not signed in.');
  else {
    const sv = run(ts.bin, ['serve', 'status', '--json']).out;
    add(sv.includes(':' + port) ? 'ok' : 'warn', `Shared with the team at https://${ts.name}`, sv.includes(':' + port) ? '' : 'Not shared yet. Run: node scripts/mac-host.mjs connect');
    if (conf.url !== 'https://' + ts.name) add('warn', 'Address used in links', `Run install again with --url https://${ts.name}`);
  }
  const power = run('pmset', ['-g', 'batt']).out;
  add(/AC Power/.test(power) ? 'ok' : 'warn', 'Plugged in', /AC Power/.test(power) ? '' : 'On battery this Mac goes to sleep and the workspace goes offline.');
  if ([path.join(home, 'Documents'), path.join(home, 'Desktop'), path.join(home, 'Downloads')].some(d => REPO.startsWith(d + path.sep))) add('warn', 'Folio folder location', `macOS may block background programs from ${path.dirname(REPO)}. Move the folder, for example to ${path.join(home, 'folio')}, and run install again.`);
  return out;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2); const opt = {};
  for (let i = 0; i < rest.length; i++) if (rest[i].startsWith('--')) opt[rest[i].slice(2)] = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true;
  if (process.platform !== 'darwin' && !opt['dry-run']) throw new Error('This command is for macOS.');
  if (cmd === 'install') {
    const ts = tailscale(); const url = typeof opt.url === 'string' ? opt.url : ts?.name ? 'https://' + ts.name : '';
    const r = install({name: typeof opt.name === 'string' ? opt.name : 'Folio', url, port: opt.port ? Number(opt.port) : 4010, backups: typeof opt.backups === 'string' ? opt.backups : '', seed: typeof opt.seed === 'string' ? opt.seed : '', home: typeof opt.home === 'string' ? opt.home : os.homedir(), dryRun: !!opt['dry-run']});
    console.log(`Folio is installed and ${opt['dry-run'] ? 'NOT started (dry run)' : 'running'} on http://127.0.0.1:${r.port} (this Mac only).`);
    console.log(`Workspace data: ${r.data}\nBackups (encrypted, nightly 03:15): ${r.backups}`);
    if (r.newKey) console.log(`\nA backup key was created at:\n  ${r.key}\nCopy its contents into your password manager now. Without it no backup can ever be opened.`);
    console.log(url ? `\nTeam address: ${url}` : '\nNext: install Tailscale, sign in, then run: node scripts/mac-host.mjs connect');
  } else if (cmd === 'connect') {
    const ts = tailscale(); if (!ts?.running) throw new Error('Install Tailscale and sign in first (see docs/HOST-ON-A-MAC.md).');
    let conf = {}; try {conf = JSON.parse(readFileSync(paths().conf, 'utf8'))} catch {}
    const r = run(ts.bin, ['serve', '--bg', String(conf.port || 4010)], {timeout: 60000}); console.log(r.out.trim());
    if (!r.ok) throw new Error('Tailscale could not share the workspace. Check that HTTPS certificates and MagicDNS are on in the Tailscale admin console.');
    console.log(`\nNow run: node scripts/mac-host.mjs install --url https://${ts.name}${conf.name ? ` --name "${conf.name}"` : ''}`);
  } else if (cmd === 'backup') {
    const p = paths(); let conf = {}; try {conf = JSON.parse(readFileSync(p.conf, 'utf8'))} catch {}
    const {backup} = await import('./backup.mjs'); const r = backup({dataDir: p.data, outDir: conf.backups || p.backups, keyFile: p.key, keep: 30});
    console.log(`Backup written: ${r.path}`);
  } else if (cmd === 'doctor') {
    const res = await doctor({home: typeof opt.home === 'string' ? opt.home : os.homedir()}); const mark = {ok: '✓', warn: '!', fail: '✗'};
    for (const r of res) console.log(`${mark[r.level]} ${r.what}${r.level !== 'ok' && r.note ? '\n    ' + r.note : ''}`);
    const f = res.filter(r => r.level === 'fail').length, w = res.filter(r => r.level === 'warn').length;
    console.log(`\n${f ? f + ' to fix' : 'Nothing to fix'}${w ? `, ${w} to look at` : ''}.`); if (f) process.exitCode = 1;
  } else if (cmd === 'uninstall') {const p = uninstall({dryRun: !!opt['dry-run']}); console.log(`Stopped. The workspace data is still in ${p.base}`)}
  else console.log('Usage: node scripts/mac-host.mjs install | doctor | connect | backup | uninstall   (see docs/HOST-ON-A-MAC.md)');
}
if (process.argv[1]?.endsWith('mac-host.mjs')) main().catch(e => {console.error(e.message); process.exit(1)});
