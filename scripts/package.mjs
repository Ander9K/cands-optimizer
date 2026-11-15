// Builds the Windows desktop app into dist/. Pass --no-admin for a build that does not
// ask for UAC (used for smoke tests; the real build always requests administrator).
import { packager } from '@electron/packager';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const noAdmin = process.argv.includes('--no-admin');
const out = path.join(root, noAdmin ? 'dist-smoke' : 'dist');

const paths = await packager({
  dir: root,
  out,
  name: 'CandsOptimizer',
  platform: 'win32',
  arch: 'x64',
  overwrite: true,
  asar: false,
  prune: true,
  icon: path.join(root, 'build', 'icon.ico'),
  appCopyright: 'Cands',
  win32metadata: {
    ProductName: 'Cands Optimizer',
    FileDescription: 'Cands Optimizer',
    CompanyName: 'Cands',
    'requested-execution-level': noAdmin ? 'asInvoker' : 'requireAdministrator'
  },
  // Ship only what runs: the app, its icon and package.json.
  ignore: [
    /^\/(tests|docs|scripts|dist|dist-smoke|node_modules|\.git|\.superpowers|\.claude|\.ui-check)(\/|$)/,
    /^\/(start\.bat|package-lock\.json|\.gitignore|[^/]+\.exe)$/,
    /^\/build\/icon\.ico$/
  ]
});

console.log(paths.join('\n'));
