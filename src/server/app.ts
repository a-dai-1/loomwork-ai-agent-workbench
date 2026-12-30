import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { APP_NAME, APP_VERSION } from '../shared/constants';
import { RunRegistry } from './chat/run-registry';
import type { ServerConfig } from './config';
import { AppError, errorHandler, notFoundHandler } from './errors';
import { createChatRouter } from './routes/chat';
import { createConversationsRouter } from './routes/conversations';
import { createConnectorsRouter } from './routes/connectors';
import { createKnowledgeRouter } from './routes/knowledge';
import { createMcpRouter } from './routes/mcp';
import { createProvidersRouter } from './routes/providers';
import { createSkillsRouter } from './routes/skills';
import type { AppServices } from './services';
import { readJsonFile, writeJsonAtomic } from './storage/json-store';
import { metaFilePath } from './storage/paths';
import { createLocalWorkspace } from './workspace';

interface MetaFile {
  schemaVersion: number;
}

async function ensureDataDirectory(dataDir: string): Promise<void> {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const filePath = metaFilePath(dataDir);
  const meta = await readJsonFile<MetaFile | null>(filePath, () => null);
  if (meta === null) {
    await writeJsonAtomic(filePath, { schemaVersion: 1 } satisfies MetaFile);
    return;
  }
  if (meta.schemaVersion !== 1) {
    throw new Error(`Unsupported data schema version: ${String(meta.schemaVersion)}`);
  }
}

function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
  );
  next();
}

function siteGuard(config: ServerConfig) {
  const allowed = new Set(config.allowedHosts.map((host) => host.toLowerCase()));
  return (req: Request, _res: Response, next: NextFunction): void => {
    const rawHost = req.headers.host?.trim();
    if (!rawHost) {
      next(new AppError('HOST_NOT_ALLOWED', 403, 'Host is not allowed.'));
      return;
    }
    let hostname: string;
    try {
      hostname = new URL(`http://${rawHost}`).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    } catch {
      next(new AppError('HOST_NOT_ALLOWED', 403, 'Host is not allowed.'));
      return;
    }
    if (!allowed.has(hostname)) {
      next(new AppError('HOST_NOT_ALLOWED', 403, 'Host is not allowed.'));
      return;
    }
    next();
  };
}

function isStateChanging(method: string): boolean {
  return method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
}

function originGuard(config: ServerConfig) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!isStateChanging(req.method)) {
      next();
      return;
    }
    const fetchSite = req.header('sec-fetch-site');
    if (fetchSite === 'cross-site') {
      next(new AppError('CSRF_REJECTED', 403, 'Cross-site request rejected.'));
      return;
    }
    const origin = req.header('origin');
    if (!origin) {
      next();
      return;
    }
    const normalizedOrigin = origin.replace(/\/+$/, '');
    const requestOrigin = `${req.protocol}://${req.get('host')}`;
    const allowedOrigin = config.appOrigin ?? requestOrigin;
    if (normalizedOrigin !== allowedOrigin) {
      next(new AppError('CSRF_REJECTED', 403, 'Cross-origin request rejected.'));
      return;
    }
    next();
  };
}

function serveWebApp(app: Express, webDist: string): void {
  app.use(
    express.static(webDist, {
      index: false,
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }),
  );
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    if (req.path.startsWith('/api')) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(webDist, 'index.html'));
  });
}

export interface LoomWorkApp {
  app: Express;
  services: AppServices;
  close: () => Promise<void>;
}

export async function createApp(config: ServerConfig): Promise<LoomWorkApp> {
  await ensureDataDirectory(config.dataDir);
  const { workspace, migratedFrom } = await createLocalWorkspace(config.dataDir);
  if (migratedFrom) {
    console.info(
      `[loomwork] Migrated local data from legacy profile "users/${migratedFrom}" into workspace/; the original files were kept.`,
    );
  }

  const services: AppServices = {
    config,
    registry: new RunRegistry(),
    workspace,
  };

  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(siteGuard(config));

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', originGuard(config));
  app.use('/api', express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, name: APP_NAME, version: APP_VERSION });
  });
  app.use('/api/providers', createProvidersRouter(services));
  app.use('/api/mcp', createMcpRouter(services));
  app.use('/api/skills', createSkillsRouter(services));
  app.use('/api/connectors', createConnectorsRouter(services));
  app.use('/api/conversations', createConversationsRouter(services));
  app.use('/api/knowledge', createKnowledgeRouter());
  app.use('/api', createChatRouter(services));
  app.use('/api', notFoundHandler);

  if (config.webDist && existsSync(path.join(config.webDist, 'index.html'))) {
    serveWebApp(app, config.webDist);
  } else {
    app.get('/', (_req, res) => {
      res
        .type('text/plain')
        .send(
          'LoomWork API server is running. Start the web UI with "npm run dev" or build it with "npm run build".',
        );
    });
  }

  app.use(errorHandler);

  return {
    app,
    services,
    close: async () => {
      services.registry.abortAll();
      await services.workspace.close();
    },
  };
}
