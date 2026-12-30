import 'dotenv/config';
import path from 'node:path';
import type { Server } from 'node:http';
import { app, BrowserWindow, Menu, session, shell } from 'electron';
import { createApp, type LoomWorkApp } from '../server/app';
import { loadConfig } from '../server/config';
import { isAllowedRendererPermission } from './security-policy';

let mainWindow: BrowserWindow | null = null;
let localInstance: LoomWorkApp | null = null;
let localServer: Server | null = null;
let closings = false;
let lastAppUrl = '';

function isExternalHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function openExternal(value: string): void {
  if (isExternalHttpUrl(value)) void shell.openExternal(value);
}

function configureRendererPermissions(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    callback(isAllowedRendererPermission(permission, details.requestingUrl, lastAppUrl));
  });
  ses.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    return isAllowedRendererPermission(permission, requestingOrigin, lastAppUrl);
  });
}

/**
 * Start the embedded local API/renderer service. In development Electron loads
 * the Vite dev server instead, while Vite proxies /api to the separately
 * running local API process.
 */
async function resolveAppUrl(): Promise<string> {
  const devUrl = process.env.LOOMWORK_DEV_SERVER_URL?.trim();
  if (devUrl) return devUrl;

  const rendererDir =
    process.env.LOOMWORK_RENDERER_DIST?.trim() || path.join(app.getAppPath(), 'dist', 'web');
  const dataDir = process.env.WORKLOOM_DATA_DIR?.trim() || app.getPath('userData');
  const config = loadConfig({
    ...process.env,
    WORKLOOM_HOST: '127.0.0.1',
    WORKLOOM_PORT: '8787',
    WORKLOOM_WEB_DIST: rendererDir,
    WORKLOOM_DATA_DIR: dataDir,
  });

  localInstance = await createApp({
    ...config,
    host: '127.0.0.1',
    port: 0,
    webDist: rendererDir,
    appOrigin: null,
  });
  const server = await new Promise<Server>((resolve, reject) => {
    const listener = localInstance!.app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  localServer = server;
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('The embedded LoomWork service failed to bind a local port.');
  }
  return `http://127.0.0.1:${address.port}`;
}

async function createMainWindow(appUrl: string): Promise<void> {
  lastAppUrl = appUrl;
  const isDev = Boolean(process.env.LOOMWORK_DEV_SERVER_URL?.trim());
  const window = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 980,
    minHeight: 660,
    show: false,
    backgroundColor: '#12121e',
    title: 'LoomWork',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  mainWindow = window;

  window.once('ready-to-show', () => window.show());
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    try {
      const current = new URL(window.webContents.getURL());
      const next = new URL(url);
      if (next.origin !== current.origin) {
        event.preventDefault();
        openExternal(url);
      }
    } catch {
      event.preventDefault();
    }
  });
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });
  if (isDev) window.webContents.once('did-finish-load', () => window.show());
  if (process.env.LOOMWORK_OPEN_DEVTOOLS === '1') {
    window.webContents.openDevTools({ mode: 'detach' });
  }
  await window.loadURL(appUrl);
  if (!window.isVisible()) window.show();
}

async function closeLocalService(): Promise<void> {
  const instance = localInstance;
  const server = localServer;
  localInstance = null;
  localServer = null;
  if (!instance && !server) return;
  instance?.services.registry.abortAll();
  await instance?.close().catch(() => undefined);
  if (server) {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app
    .whenReady()
    .then(async () => {
      Menu.setApplicationMenu(null);
      const appUrl = await resolveAppUrl();
      configureRendererPermissions();
      await createMainWindow(appUrl);

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          const target = lastAppUrl || appUrl;
          void createMainWindow(target);
        }
      });
    })
    .catch((error: unknown) => {
      console.error('[desktop] Failed to start:', error instanceof Error ? error.message : error);
      app.exit(1);
    });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', (event) => {
    if (closings || (!localInstance && !localServer)) return;
    event.preventDefault();
    closings = true;
    void closeLocalService().finally(() => app.quit());
  });
}
