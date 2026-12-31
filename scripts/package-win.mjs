import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = process.cwd();
const tempDir = path.join(root, '.tmp');
mkdirSync(tempDir, { recursive: true });

const env = {
  ...process.env,
  TEMP: tempDir,
  TMP: tempDir,
  TMPDIR: tempDir,
};
delete env.ELECTRON_RUN_AS_NODE;

// Some networks cannot reach GitHub release downloads. Keep the documented
// mirrors as defaults for this local packaging command while allowing explicit
// overrides from the environment.
if (!env.ELECTRON_MIRROR) {
  env.ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/';
}
if (!env.ELECTRON_BUILDER_BINARIES_MIRROR) {
  env.ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/';
}

console.log(`[package] Temporary build files: ${tempDir}`);
console.log(`[package] Electron download mirror: ${env.ELECTRON_MIRROR}`);
console.log(`[package] electron-builder binaries mirror: ${env.ELECTRON_BUILDER_BINARIES_MIRROR}`);

function run(label, command, args) {
  console.log(`[package] ${label}`);
  const result = spawnSync(command, args, { cwd: root, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.signal) {
    console.error(`[package] ${label} stopped by ${result.signal}.`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[package] ${label} failed with exit code ${result.status ?? 'unknown'}.`);
    process.exit(result.status ?? 1);
  }
}

const npmCli = process.env.npm_execpath;
if (!npmCli) {
  console.error('[package] Run this through "npm run dist:win".');
  process.exit(1);
}

run('Building renderer and Electron bundles', process.execPath, [npmCli, 'run', 'desktop:build']);
run('Packaging Windows installer and zip', process.execPath, [
  path.join(root, 'node_modules', 'electron-builder', 'cli.js'),
  '--config',
  'electron-builder.json',
  '--win',
  '--publish',
  'never',
]);
