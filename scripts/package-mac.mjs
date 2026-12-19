// Builds dist/Folio-darwin-<arch>/Folio.app  (npm run package:mac)
// The app is not signed or notarized: on another Mac, right-click it and choose Open the first time.
import {packager} from '@electron/packager';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const keep = ['/package.json', '/desktop', '/server', '/web', '/sample-seed', '/node_modules'];
const out = await packager({
  dir: root, out: path.join(root, 'dist'), name: 'Folio', platform: 'darwin', arch: process.arch, overwrite: true, prune: true,
  appBundleId: 'app.folio.desktop', appCategoryType: 'public.app-category.productivity',
  // Ship only what the app runs. Your own content (seed/), databases and env files never go into the bundle.
  ignore: p => p !== '' && !keep.some(k => p === k || p.startsWith(k + '/') || k.startsWith(p + '/'))
});
console.log('Built', out.join(', '));
