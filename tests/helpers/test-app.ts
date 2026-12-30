import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { createApp, type LoomWorkApp } from '../../src/server/app';
import {
  DEMO_PROFILES,
  type AuthMode,
  type GitHubOAuthConfig,
  type GoogleOAuthConfig,
  type ServerConfig,
} from '../../src/server/config';

export interface TestHarness {
  instance: LoomWorkApp;
  config: ServerConfig;
  baseUrl: string;
  dataDir: string;
  server: Server;
  close: () => Promise<void>;
}

export async function createTestHarness(
  options: {
    authMode?: AuthMode;
    github?: Partial<GitHubOAuthConfig>;
    google?: Partial<GoogleOAuthConfig>;
    webDist?: string | null;
  } = {},
): Promise<TestHarness> {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'loomwork-test-'));
  const authMode = options.authMode ?? 'demo';
  const config: ServerConfig = {
    host: '127.0.0.1',
    port: 0,
    nodeEnv: 'test',
    dataDir,
    webDist: options.webDist ?? null,
    authMode,
    github: {
      clientId: options.github?.clientId ?? 'test-client-id',
      oauthBase: options.github?.oauthBase ?? 'http://127.0.0.1:9',
      apiBase: options.github?.apiBase ?? 'http://127.0.0.1:9',
    },
    google: {
      clientId: options.google?.clientId ?? '',
      clientSecret: options.google?.clientSecret ?? '',
      authBase: options.google?.authBase ?? 'http://127.0.0.1:9',
      tokenBase: options.google?.tokenBase ?? 'http://127.0.0.1:9',
      userinfoBase: options.google?.userinfoBase ?? 'http://127.0.0.1:9',
      waitTimeoutMs: options.google?.waitTimeoutMs ?? 120_000,
    },
    cookieSecure: false,
    appOrigin: null,
    allowedHosts: ['localhost', '127.0.0.1', '::1'],
    demoProfiles: authMode === 'demo' ? DEMO_PROFILES.map((profile) => ({ ...profile })) : [],
  };
  const instance = await createApp(config);
  const server = instance.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server failed to listen');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    instance,
    config,
    baseUrl,
    dataDir,
    server,
    close: async () => {
      instance.services.registry.abortAll();
      await instance.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}
