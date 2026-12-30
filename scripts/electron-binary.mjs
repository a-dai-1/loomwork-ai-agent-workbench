import 'dotenv/config';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

/**
 * Resolve the Electron executable for the desktop launcher and smoke tests.
 * LOOMWORK_ELECTRON_PATH (also supported in .env) lets a restricted workspace
 * point at a runtime stored elsewhere; otherwise use the npm-installed binary.
 */
export function resolveElectronBinary() {
  const override = process.env.LOOMWORK_ELECTRON_PATH?.trim();
  const resolved = path.resolve(override || require('electron'));
  if (!existsSync(resolved)) {
    throw new Error(
      `Electron executable not found: ${resolved}. Check LOOMWORK_ELECTRON_PATH or reinstall dependencies.`,
    );
  }
  return resolved;
}
