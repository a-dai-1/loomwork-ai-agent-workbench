import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { _electron as electron } from 'playwright-core';
import { resolveElectronBinary } from './electron-binary.mjs';
import { createFakeGitHub } from './fake-github-upstream.mjs';

const root = process.cwd();
const assetsDir = path.join(root, 'docs', 'assets');
const dataDir = path.join(root, '.data', 'electron-github-smoke');
const executablePath = resolveElectronBinary();
const CLIENT_ID = 'github-electron-smoke-client-id';
const PENDING_POLLS = 2;

function assert(condition, message) {
  if (!condition) throw new Error(`GitHub Electron smoke assertion failed: ${message}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

const fake = createFakeGitHub({ clientId: CLIENT_ID, pendingPolls: PENDING_POLLS });
await new Promise((resolve) => fake.server.listen(0, '127.0.0.1', resolve));
const fakeAddress = fake.server.address();
const fakePort = typeof fakeAddress === 'object' && fakeAddress ? fakeAddress.port : 0;
fake.state.baseUrl = `http://127.0.0.1:${fakePort}`;

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.LOOMWORK_DEV_SERVER_URL;
delete env.LOOMWORK_OPEN_DEVTOOLS;
env.WORKLOOM_AUTH_MODE = 'github';
env.WORKLOOM_DATA_DIR = dataDir;
env.GITHUB_CLIENT_ID = CLIENT_ID;
env.GITHUB_OAUTH_BASE = fake.state.baseUrl;
env.GITHUB_API_BASE = fake.state.baseUrl;
env.GOOGLE_CLIENT_ID = '';
env.GOOGLE_CLIENT_SECRET = '';
env.WORKLOOM_COOKIE_SECURE = 'false';
env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

let app;
const pageErrors = [];
let page;
try {
  app = await electron.launch({
    executablePath,
    args: ['.'],
    cwd: root,
    env,
    timeout: 60_000,
  });
  page = await app.firstWindow({ timeout: 60_000 });
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (message.text().includes('status of 401')) return;
    pageErrors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => pageErrors.push(`pageerror: ${error.message}`));

  // Replace the real OS browser launch with an in-memory recorder. The app's
  // own window-open handler still has to hand the verification URL to it.
  await app.evaluate(({ shell }) => {
    globalThis.__loomworkOpenedUrls = [];
    shell.openExternal = async (url) => {
      globalThis.__loomworkOpenedUrls.push(url);
    };
  });

  // The desktop window follows the OS locale, so match both shipped languages.
  const githubButton = page.getByRole('button', {
    name: /Continue with GitHub|使用 GitHub 继续/,
  });
  await githubButton.waitFor({ timeout: 20_000 });
  const unconfiguredChrome = page.getByRole('button', {
    name: /Continue with Chrome|使用 Chrome 登录/,
  });
  await unconfiguredChrome.waitFor();
  assert(
    await unconfiguredChrome.isDisabled(),
    'Chrome sign-in must remain visible but disabled when Google is not configured',
  );
  await page.getByText(/GOOGLE_CLIENT_ID/).waitFor();
  assert(
    page.url().startsWith('http://127.0.0.1:'),
    'renderer must load from the embedded service',
  );
  assert(
    (await page.locator('.demo-profile').count()) === 0,
    'GitHub mode must not show preview profiles in the desktop app',
  );

  await githubButton.click();
  await page.locator('.device-flow').waitFor({ timeout: 15_000 });
  await page.getByText(fake.userCode, { exact: true }).waitFor();
  const verificationLink = page.getByRole('link', { name: /Open GitHub|打开 GitHub/ });
  const verificationUrl = await verificationLink.getAttribute('href');
  assert(
    verificationUrl === `${fake.state.baseUrl}/login/device`,
    'desktop verification link must use the upstream URL',
  );
  await page.screenshot({ path: path.join(assetsDir, 'desktop-github-login-device.png') });

  await verificationLink.click();
  let openedUrls = [];
  for (let attempt = 0; attempt < 30; attempt += 1) {
    openedUrls = await app.evaluate(() => globalThis.__loomworkOpenedUrls ?? []);
    if (openedUrls.includes(verificationUrl)) break;
    await sleep(100);
  }
  assert(
    openedUrls.length === 1 && openedUrls[0] === verificationUrl,
    'clicking the verification link must hand exactly that URL to the system browser',
  );
  assert(
    app.windows().length === 1,
    'the verification link must not open a second Electron window',
  );
  assert(page.url().startsWith('http://127.0.0.1:'), 'the chat window must not navigate to GitHub');

  await page.locator('.chat-welcome').waitFor({ timeout: 20_000 });
  await page.locator('.app-header__username', { hasText: 'Octo Smoke' }).waitFor();
  assert(
    (await page.locator('.app-header__preview').count()) === 0,
    'real GitHub sign-in must not show the preview badge',
  );

  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('.chat-welcome').waitFor();
  await page.locator('.app-header__username', { hasText: 'Octo Smoke' }).waitFor();
  assert(app.windows().length === 1, 'reload must stay in the single desktop window');

  assert(fake.state.deviceStarts === 1, 'the desktop login should start exactly one Device Flow');
  assert(
    fake.state.tokenPolls === PENDING_POLLS + 1,
    `expected ${PENDING_POLLS + 1} token polls, got ${fake.state.tokenPolls}`,
  );
  assert(fake.state.userRequests === 1, 'the profile endpoint should be called once');
  assert(
    fake.state.tokenForm?.get('client_id') === CLIENT_ID,
    'the desktop app must poll with the configured public Client ID',
  );
  assert(pageErrors.length === 0, `renderer reported errors: ${pageErrors.join(' | ')}`);

  const electronVersion = await app.evaluate(() => process.versions.electron);
  console.log(
    `GitHub Electron smoke passed (Electron ${electronVersion}): embedded service, Device Flow code, system-browser verification link, single window, automatic sign-in, reload persistence.`,
  );
} catch (error) {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  if (pageErrors.length > 0) console.error('Renderer errors:', pageErrors);
  process.exitCode = 1;
} finally {
  if (app) await app.close().catch(() => undefined);
  await new Promise((resolve) => {
    fake.server.close(() => resolve());
    fake.server.closeAllConnections?.();
  });
  await rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
}
