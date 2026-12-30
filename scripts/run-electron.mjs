import { spawn } from 'node:child_process';
import { resolveElectronBinary } from './electron-binary.mjs';

const electronBinary = resolveElectronBinary();

const env = { ...process.env };
// Some IDE terminals (including VS Code's Electron-based terminal) export
// ELECTRON_RUN_AS_NODE=1. Remove it so the Electron binary boots as a desktop
// application instead of plain Node.js.
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronBinary, process.argv.slice(2), {
  stdio: 'inherit',
  env,
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (!child.killed) child.kill(signal);
  });
}
