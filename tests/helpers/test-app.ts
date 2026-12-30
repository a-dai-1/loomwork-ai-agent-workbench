import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { createApp, type LoomWorkApp } from '../../src/server/app';
import type { ServerConfig } from '../../src/server/config';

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
    webDist?: string | null;
    dataDir?: string;
    cleanup?: boolean;
  } = {},
): Promise<TestHarness> {
  const dataDir = options.dataDir ?? (await mkdtemp(path.join(tmpdir(), 'loomwork-test-')));
  const shouldCleanup = options.cleanup ?? !options.dataDir;
  const config: ServerConfig = {
    host: '127.0.0.1',
    port: 0,
    nodeEnv: 'test',
    dataDir,
    webDist: options.webDist ?? null,
    appOrigin: null,
    allowedHosts: ['localhost', '127.0.0.1', '::1'],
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
      if (shouldCleanup) await rm(dataDir, { recursive: true, force: true });
    },
  };
}
