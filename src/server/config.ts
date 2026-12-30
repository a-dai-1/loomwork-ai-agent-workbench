import { homedir } from 'node:os';
import path from 'node:path';

export interface ServerConfig {
  host: string;
  port: number;
  nodeEnv: string;
  dataDir: string;
  webDist: string | null;
  appOrigin: string | null;
  allowedHosts: string[];
}

function defaultDataDir(): string {
  return path.join(homedir(), '.workloom');
}

export function isLoopbackHost(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  defaults: { webDist?: string | null } = {},
): ServerConfig {
  const nodeEnv = env.NODE_ENV?.trim() || 'development';
  const host = env.WORKLOOM_HOST?.trim() || '127.0.0.1';
  const port = Number(env.WORKLOOM_PORT?.trim() || '8787');
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('WORKLOOM_PORT must be an integer between 1 and 65535');
  }
  if (!isLoopbackHost(host) && env.WORKLOOM_ALLOW_REMOTE !== 'true') {
    throw new Error(
      'WORKLOOM_HOST must be a loopback address (127.0.0.1, localhost, or ::1). LoomWork has no sign-in and grants full local tool access; set WORKLOOM_ALLOW_REMOTE=true only if you understand the risk.',
    );
  }

  const rawDataDir = env.WORKLOOM_DATA_DIR?.trim();
  const dataDir = rawDataDir ? path.resolve(process.cwd(), rawDataDir) : defaultDataDir();
  const webDistEnv = env.WORKLOOM_WEB_DIST?.trim();
  const webDist = webDistEnv ? path.resolve(process.cwd(), webDistEnv) : (defaults.webDist ?? null);
  const appOrigin = env.WORKLOOM_APP_ORIGIN?.trim().replace(/\/+$/, '') || null;
  if (appOrigin) {
    try {
      const parsed = new URL(appOrigin);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('unsupported protocol');
      }
    } catch {
      throw new Error('WORKLOOM_APP_ORIGIN must be an http(s) origin');
    }
  }

  const extraHosts = (env.WORKLOOM_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((hostEntry) => hostEntry.trim().toLowerCase())
    .filter(Boolean);

  return {
    host,
    port,
    nodeEnv,
    dataDir,
    webDist,
    appOrigin,
    allowedHosts: [...new Set(['localhost', '127.0.0.1', '::1', ...extraHosts])],
  };
}
