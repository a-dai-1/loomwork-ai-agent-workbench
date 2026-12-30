import 'dotenv/config';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from './app';
import { loadConfig } from './config';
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
    console.info(`[loomwork] Auth mode: ${config.authMode}`);
    if (config.authMode === 'demo') {
      console.warn(
        '[loomwork] WARNING: preview/demo authentication is enabled. Use it for local evaluation only and never expose it to untrusted networks.',
      );
    } else if (!config.github.clientId && !config.google.clientId) {
      console.warn(
        '[loomwork] No sign-in provider is configured. Set GITHUB_CLIENT_ID for GitHub Device Flow and/or GOOGLE_CLIENT_ID for Chrome/Google sign-in, configure GitHub sign-in from the login page, or use "npm run dev:demo" for local evaluation.',
      );
    }
    if (!['127.0.0.1', 'localhost', '::1'].includes(config.host)) {
      console.warn(
        '[loomwork] WARNING: the server is bound beyond loopback. Use HTTPS, secure cookies, and an explicit origin allowlist.',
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
