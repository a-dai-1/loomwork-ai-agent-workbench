import 'dotenv/config';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from './app';
import { isLoopbackHost, loadConfig } from './config';
import { errorMessage } from './utils';

async function main(): Promise<void> {
  const bundledWebDist = fileURLToPath(new URL('../web', import.meta.url));
  const config = loadConfig(process.env, {
    webDist: existsSync(bundledWebDist) ? bundledWebDist : null,
  });
  const instance = await createApp(config);

  const server = instance.app.listen(config.port, config.host, () => {
    console.info(`[loomwork] Listening on http://${config.host}:${config.port}`);
    console.info(`[loomwork] Data directory: ${config.dataDir}`);
    console.info(
      '[loomwork] Local workspace: no sign-in; opens directly into the shared local data.',
    );
    if (!isLoopbackHost(config.host)) {
      console.warn(
        '[loomwork] WARNING: the unauthenticated local service is bound beyond loopback. Anyone who can reach this address has full access to configured models, tools, and local files exposed through the built-in MCP.',
      );
    }
  });

  server.on('error', (error) => {
    console.error(`[loomwork] Server error: ${errorMessage(error)}`);
    process.exitCode = 1;
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.info(`[loomwork] ${signal} received, shutting down.`);
    instance.services.registry.abortAll();
    server.close(() => {
      void instance.close().finally(() => process.exit(0));
    });
    const forceTimer = setTimeout(() => {
      server.closeAllConnections();
    }, 3_000);
    forceTimer.unref();
    const exitTimer = setTimeout(() => {
      void instance.close().finally(() => process.exit(1));
    }, 8_000);
    exitTimer.unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error(`[loomwork] Startup failed: ${errorMessage(error)}`);
  process.exitCode = 1;
});
