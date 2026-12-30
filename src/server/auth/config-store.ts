import { readFileSync } from 'node:fs';
import { isValidGitHubClientId, normalizeGitHubClientId } from '../../shared/auth-config';
import { writeJsonAtomic } from '../storage/json-store';
import { authConfigFilePath } from '../storage/paths';

const AUTH_CONFIG_SCHEMA_VERSION = 1;

function warnInvalidConfig(reason: string): void {
  console.warn(`[auth] Ignoring invalid auth-config.json: ${reason}`);
}

function parseStoredClientId(value: unknown): string {
  if (typeof value !== 'object' || value === null) {
    warnInvalidConfig('unexpected format');
    return '';
  }
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== AUTH_CONFIG_SCHEMA_VERSION) {
    warnInvalidConfig('unsupported schema version');
    return '';
  }
  const github = record.github;
  if (github === undefined) return '';
  if (typeof github !== 'object' || github === null) {
    warnInvalidConfig('invalid github section');
    return '';
  }
  const clientId = (github as Record<string, unknown>).clientId;
  if (typeof clientId !== 'string') {
    warnInvalidConfig('missing github.clientId');
    return '';
  }
  const normalized = normalizeGitHubClientId(clientId);
  if (!isValidGitHubClientId(normalized)) {
    warnInvalidConfig('invalid github.clientId');
    return '';
  }
  return normalized;
}

/**
 * Read the page-configured GitHub Client ID. Missing or invalid files are
 * treated as "not configured" so the app still starts and the login page can
 * offer the setup form again.
 */
export function readStoredGitHubClientId(dataDir: string): string {
  let raw: string;
  try {
    raw = readFileSync(authConfigFilePath(dataDir), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    warnInvalidConfig('file could not be read');
    return '';
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    warnInvalidConfig('not valid JSON');
    return '';
  }
  return parseStoredClientId(parsed);
}

export async function saveStoredGitHubClientId(dataDir: string, clientId: string): Promise<void> {
  const normalized = normalizeGitHubClientId(clientId);
  if (!isValidGitHubClientId(normalized)) {
    throw new Error('Invalid GitHub Client ID');
  }
  await writeJsonAtomic(authConfigFilePath(dataDir), {
    schemaVersion: AUTH_CONFIG_SCHEMA_VERSION,
    github: { clientId: normalized },
  });
}
