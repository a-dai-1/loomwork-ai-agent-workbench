import { homedir } from 'node:os';
import path from 'node:path';
import type { DemoProfile } from '../shared/types';
import { readStoredGitHubClientId } from './auth/config-store';

export type AuthMode = 'github' | 'demo';

export interface GitHubOAuthConfig {
  clientId: string;
  oauthBase: string;
  apiBase: string;
}

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  authBase: string;
  tokenBase: string;
  userinfoBase: string;
  waitTimeoutMs: number;
}

export interface ServerConfig {
  host: string;
  port: number;
  nodeEnv: string;
  dataDir: string;
  webDist: string | null;
  authMode: AuthMode;
  github: GitHubOAuthConfig;
  google: GoogleOAuthConfig;
  cookieSecure: boolean;
  appOrigin: string | null;
  allowedHosts: string[];
  demoProfiles: DemoProfile[];
}

export const DEMO_PROFILES: readonly DemoProfile[] = [
  { key: 'alex', login: 'alex-preview', name: 'Alex Chen' },
  { key: 'maya', login: 'maya-preview', name: 'Maya Lin' },
];

function defaultDataDir(): string {
  return path.join(homedir(), '.workloom');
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

  const rawAuthMode = env.WORKLOOM_AUTH_MODE?.trim() || 'github';
  if (rawAuthMode !== 'github' && rawAuthMode !== 'demo') {
    throw new Error('WORKLOOM_AUTH_MODE must be "github" or "demo"');
  }
  const authMode: AuthMode = rawAuthMode;

  const rawGoogleWaitTimeout = env.GOOGLE_LOGIN_WAIT_TIMEOUT_MS?.trim();
  const googleWaitTimeoutMs = rawGoogleWaitTimeout ? Number(rawGoogleWaitTimeout) : 120_000;
  if (
    !Number.isInteger(googleWaitTimeoutMs) ||
    googleWaitTimeoutMs < 1_000 ||
    googleWaitTimeoutMs > 900_000
  ) {
    throw new Error('GOOGLE_LOGIN_WAIT_TIMEOUT_MS must be an integer between 1000 and 900000');
  }

  const rawDataDir = env.WORKLOOM_DATA_DIR?.trim();
  const dataDir = rawDataDir ? path.resolve(process.cwd(), rawDataDir) : defaultDataDir();
  const githubClientId = env.GITHUB_CLIENT_ID?.trim() || readStoredGitHubClientId(dataDir);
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
    authMode,
    github: {
      clientId: githubClientId,
      oauthBase: (env.GITHUB_OAUTH_BASE?.trim() || 'https://github.com').replace(/\/+$/, ''),
      apiBase: (env.GITHUB_API_BASE?.trim() || 'https://api.github.com').replace(/\/+$/, ''),
    },
    google: {
      clientId: env.GOOGLE_CLIENT_ID?.trim() || '',
      clientSecret: env.GOOGLE_CLIENT_SECRET?.trim() || '',
      authBase: (env.GOOGLE_AUTH_BASE?.trim() || 'https://accounts.google.com').replace(/\/+$/, ''),
      tokenBase: (env.GOOGLE_TOKEN_BASE?.trim() || 'https://oauth2.googleapis.com').replace(
        /\/+$/,
        '',
      ),
      userinfoBase: (
        env.GOOGLE_USERINFO_BASE?.trim() || 'https://openidconnect.googleapis.com'
      ).replace(/\/+$/, ''),
      waitTimeoutMs: googleWaitTimeoutMs,
    },
    cookieSecure: env.WORKLOOM_COOKIE_SECURE === 'true',
    appOrigin,
    allowedHosts: [...new Set(['localhost', '127.0.0.1', '::1', ...extraHosts])],
    demoProfiles: authMode === 'demo' ? DEMO_PROFILES.map((profile) => ({ ...profile })) : [],
  };
}
