/* global window */
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { _electron as electron } from 'playwright-core';
import { resolveElectronBinary } from './electron-binary.mjs';

const root = process.cwd();
const assetsDir = path.join(root, 'docs', 'assets');
const dataDir = path.join(root, '.data', 'electron-smoke');
const userDataDir = path.join(root, '.data', 'electron-smoke-profile');
const executablePath = resolveElectronBinary();

function assert(condition, message) {
  if (!condition) throw new Error(`Electron smoke assertion failed: ${message}`);
}

assert(existsSync(executablePath), `Electron executable not found: ${executablePath}`);
assert(
  existsSync(path.join(root, 'dist', 'electron', 'main.cjs')),
  'Build the desktop bundle first with "npm run desktop:build".',
);
assert(
  existsSync(path.join(root, 'dist', 'web', 'index.html')),
  'Build the renderer first with "npm run desktop:build".',
);

await mkdir(assetsDir, { recursive: true });
await rm(dataDir, { recursive: true, force: true });
await rm(userDataDir, { recursive: true, force: true });
await mkdir(userDataDir, { recursive: true });

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.LOOMWORK_DEV_SERVER_URL;
env.WORKLOOM_DATA_DIR = dataDir;
env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

let app;
const pageErrors = [];
try {
  app = await electron.launch({
    executablePath,
    args: ['.', `--user-data-dir=${userDataDir}`, '--lang=en-US'],
    cwd: root,
    env,
    timeout: 60_000,
  });
  const page = await app.firstWindow({ timeout: 60_000 });
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    pageErrors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => pageErrors.push(`pageerror: ${error.message}`));

  await page.locator('.chat-welcome').waitFor({ timeout: 20_000 });
  const bridge = await page.evaluate(() => window.loomworkDesktop ?? null);
  assert(bridge?.isElectron === true, 'preload bridge was not exposed');
  assert(Boolean(bridge?.versions?.electron), 'Electron version missing from bridge');
  assert(
    page.url().startsWith('http://127.0.0.1:'),
    'renderer must load from the embedded service',
  );
  assert((await page.title()) === 'LoomWork', 'unexpected window title');
  const name = await app.evaluate(({ app: electronApp }) => electronApp.getName());
  assert(name === 'LoomWork', `unexpected application name: ${name}`);
  const actualUserData = await app.evaluate(({ app: electronApp }) =>
    electronApp.getPath('userData'),
  );
  assert(
    actualUserData.toLowerCase() === userDataDir.toLowerCase(),
    `Electron userData was not isolated: ${actualUserData}`,
  );
  assert(
    (await page.locator('.login-overlay, .login-card, .app-header__logout').count()) === 0,
    'the desktop app must open without sign-in controls',
  );
  assert(
    (await page
      .locator('.chat-sidebar__footer .chat-mcp-btn:not(.chat-sidebar__settings-btn)')
      .count()) === 5,
    'sidebar configuration entries',
  );
  assert(
    (await page.locator('.chat-sidebar__settings-btn').count()) === 1,
    'sidebar settings entry missing',
  );
  assert(
    (await page.locator('.chat-sidebar__footer-divider').count()) === 1,
    'sidebar settings divider missing',
  );
  assert(
    (await page.locator('.app-header .lang-switch').count()) === 0,
    'header language switch should be removed',
  );
  assert((await page.locator('#chat-model-select').count()) === 1, 'model selector missing');
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(assetsDir, 'desktop-chat.png') });

  // Capture the matching Chinese-language Electron shell for README.zh-CN.md.
  await page.locator('.chat-sidebar__settings-btn').click();
  await page.getByRole('heading', { name: 'Display & general' }).waitFor();
  await page.locator('.appearance-choice', { hasText: '简体中文' }).click();
  await page.getByRole('heading', { name: '显示与通用设置' }).waitFor();
  assert(
    (await page.locator('html').getAttribute('lang')) === 'zh-CN',
    'the Electron shell must support switching to Chinese',
  );
  await page.getByRole('button', { name: '返回对话', exact: true }).click();
  await page.locator('.chat-welcome').waitFor();
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(assetsDir, 'desktop-chat-zh.png') });

  assert(pageErrors.length === 0, `renderer reported errors: ${pageErrors.join(' | ')}`);
  console.log(
    `Electron smoke passed (Electron ${bridge.versions.electron}): embedded service, preload bridge, direct local workspace, chat shell.`,
  );
} catch (error) {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  if (pageErrors.length > 0) console.error('Renderer errors:', pageErrors);
  process.exitCode = 1;
} finally {
  if (app) await app.close().catch(() => undefined);
  await rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  await rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
}
