// Folio for Mac. Runs the same server inside the app, bound to this machine only, and shows it in a window.
// Your pages live in a database file in the app's own data folder; nothing leaves the Mac except AI requests.
// Set FOLIO_SERVER=https://your-team-server to use the app as a window onto a shared online workspace instead.
import {app, BrowserWindow, Menu, shell, ipcMain, safeStorage, session, dialog} from 'electron';
import {randomBytes} from 'node:crypto';
import {existsSync, readFileSync, writeFileSync, rmSync, mkdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const remote = process.env.FOLIO_SERVER || '';
let origin = '', win = null;

// The Claude API key is encrypted with a key held in the Mac keychain and is only ever decrypted in this process.
const keyFile = () => path.join(app.getPath('userData'), 'claude-key.bin');
function readKey() {
  try {return existsSync(keyFile()) && safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(readFileSync(keyFile())) : null} catch {return null}
}
function writeKey(k) {
  if (!k) {rmSync(keyFile(), {force: true}); return}
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(k)) throw new Error('That does not look like a Claude API key.');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('The keychain is not available, so the key was not saved.');
  writeFileSync(keyFile(), safeStorage.encryptString(k), {mode: 0o600});
}

async function startLocal() {
  const {createApp} = await import('../server/index.js');
  const token = randomBytes(32).toString('base64url');
  const dataDir = path.join(app.getPath('userData'), 'workspace'); mkdirSync(dataDir, {recursive: true});
  const seed = path.join(app.getPath('userData'), 'seed');
  const {server} = createApp({mode: 'desktop', localToken: token, dataDir, getApiKey: readKey, ...(existsSync(path.join(seed, 'data/pages.json')) ? {seedDir: seed} : {})});
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  origin = 'http://127.0.0.1:' + server.address().port;
  // Only this window carries the token, so no other program or browser on the Mac can open the workspace.
  await session.defaultSession.cookies.set({url: origin, name: 'folio_local', value: token, httpOnly: true, sameSite: 'strict'});
  app.on('before-quit', () => server.close());
}

function open() {
  win = new BrowserWindow({
    width: 1320, height: 860, minWidth: 720, minHeight: 480, title: 'Folio', titleBarStyle: 'hiddenInset', backgroundColor: '#191919',
    webPreferences: {preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false}
  });
  win.loadURL(origin + '/');
  // Links to other sites open in the normal browser; the app window never leaves the workspace.
  const outside = url => {try {return new URL(url).origin !== origin} catch {return true}};
  win.webContents.setWindowOpenHandler(({url}) => {if (/^https?:/.test(url)) shell.openExternal(url); return {action: 'deny'}});
  win.webContents.on('will-navigate', (e, url) => {if (outside(url)) {e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url)}});
  win.on('closed', () => {win = null});
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ipcMain.handle('set-key', (e, k) => {if (remote || new URL(e.senderFrame.url).origin !== origin) throw new Error('Not allowed.'); writeKey(String(k || '').trim()); return true});
  try {if (remote) origin = new URL(remote).origin; else await startLocal()}
  catch (e) {dialog.showErrorBox('Folio could not start', String(e?.message || e)); return app.quit()}
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {role: 'appMenu'}, {role: 'editMenu'},
    {label: 'View', submenu: [{role: 'reload'}, {role: 'togglefullscreen'}, {type: 'separator'}, {role: 'resetZoom'}, {role: 'zoomIn'}, {role: 'zoomOut'}]},
    {label: 'Workspace', submenu: [{label: 'Home', accelerator: 'Cmd+Shift+H', click: () => win?.loadURL(origin + '/')}, {label: 'Settings…', accelerator: 'Cmd+,', click: () => win?.loadURL(origin + '/settings.html')}]},
    {role: 'windowMenu'}
  ]));
  open();
  app.on('activate', () => {if (!win) open()});
});
app.on('window-all-closed', () => {if (process.platform !== 'darwin') app.quit()});
