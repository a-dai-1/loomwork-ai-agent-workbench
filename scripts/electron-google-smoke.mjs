import { existsSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { _electron as electron } from 'playwright-core';
import { resolveElectronBinary } from './electron-binary.mjs';
import { createFakeGoogle } from './fake-google-upstream.mjs';

const root = process.cwd();
const assetsDir = path.join(root, 'docs', 'assets');
const dataDir = path.join(root, '.data', 'electron-google-smoke');
const executablePath = resolveElectronBinary();
const GOOGLE_CLIENT_ID = 'google-electron-smoke-client-id';
const GITHUB_CLIENT_ID = 'github-electron-smoke-client-id';

function assert(condition, message) {
  if (!condition) throw new Error(`Google Electron smoke assertion failed: ${message}`);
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

const fake = createFakeGoogle({ clientId: GOOGLE_CLIENT_ID });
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
env.GITHUB_CLIENT_ID = GITHUB_CLIENT_ID;
env.GOOGLE_CLIENT_ID = GOOGLE_CLIENT_ID;
env.GOOGLE_CLIENT_SECRET = '';
env.GOOGLE_AUTH_BASE = fake.state.baseUrl;
env.GOOGLE_TOKEN_BASE = fake.state.baseUrl;
env.GOOGLE_USERINFO_BASE = fake.state.baseUrl;
env.WORKLOOM_COOKIE_SECURE = 'false';
env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';
env.LOOMWORK_SMOKE_TEST = '1';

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

  await app.evaluate(() => {
    globalThis.__loomworkOpenedUrls = [];
    globalThis.__loomworkSetChromeOpener((url) => {
      globalThis.__loomworkOpenedUrls.push(url);
    });
  });

  const chromeButton = page.getByRole('button', {
    name: /Continue with Chrome|使用 Chrome 登录/,
  });
  await chromeButton.waitFor({ timeout: 20_000 });
  const githubButton = page.getByRole('button', {
    name: /Continue with GitHub|使用 GitHub 继续/,
  });
  await githubButton.waitFor();
  assert(
    page.url().startsWith('http://127.0.0.1:'),
    'renderer must load from the embedded service',
  );
  assert(
    (await page.locator('.demo-profile').count()) === 0,
    'GitHub/Google mode must not show preview profiles in the desktop app',
  );
  await page.screenshot({ path: path.join(assetsDir, 'desktop-google-login.png') });

  await chromeButton.click();
  await page.locator('.device-flow').waitFor({ timeout: 15_000 });
  let openedUrls = [];
  for (let attempt = 0; attempt < 40; attempt += 1) {
    openedUrls = await app.evaluate(() => globalThis.__loomworkOpenedUrls ?? []);
    if (openedUrls.length > 0) break;
    await sleep(100);
  }
  assert(
    openedUrls.length === 1,
    'clicking Chrome sign-in must hand exactly one authorization URL to the system browser',
  );
  const authUrl = openedUrls[0];
  assert(
    authUrl.startsWith(`${fake.state.baseUrl}/o/oauth2/v2/auth?`) &&
      authUrl.includes('code_challenge_method=S256'),
    'the system browser must receive the Google PKCE authorization URL',
  );
  assert(app.windows().length === 1, 'Chrome sign-in must not create a second Electron window');
  assert(
    page.url().startsWith('http://127.0.0.1:'),
    'the LoomWork window must not navigate to the Google authorization page',
  );

  // Simulate system Chrome following Google's redirect to the loopback callback.
  const callbackUrlResponse = await fetch(authUrl, { redirect: 'manual' });
  assert(callbackUrlResponse.status === 302, 'fake Google must redirect to the loopback callback');
  const callbackUrl = callbackUrlResponse.headers.get('location') ?? '';
  assert(
    callbackUrl.startsWith('http://127.0.0.1:'),
    'Google must redirect back to the local callback',
  );
  const callbackResponse = await fetch(callbackUrl);
  assert(callbackResponse.status === 200, 'the loopback callback must render the success page');
  assert(
    (await callbackResponse.text()).includes('Google 登录成功'),
    'the callback page must confirm successful sign-in',
  );

  await page.locator('.chat-welcome').waitFor({ timeout: 20_000 });
  await page.locator('.app-header__username', { hasText: 'Chrome Smoke' }).waitFor();
  assert(
    (await page.locator('.app-header__preview').count()) === 0,
    'Google sign-in must not show the preview badge',
  );
  assert(app.windows().length === 1, 'automatic sign-in must stay in the single desktop window');

  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('.chat-welcome').waitFor();
  await page.locator('.app-header__username', { hasText: 'Chrome Smoke' }).waitFor();
  assert(app.windows().length === 1, 'reload must stay in the single desktop window');

  assert(fake.state.authorizationRequests === 1, 'the desktop should authorize exactly once');
  assert(fake.state.tokenRequests === 1, 'the embedded service should exchange one code');
  assert(fake.state.userinfoRequests === 1, 'the profile endpoint should be called once');
  assert(
    fake.state.lastAuthParams?.get('client_id') === GOOGLE_CLIENT_ID &&
      fake.state.lastAuthParams?.get('code_challenge_method') === 'S256',
    'desktop authorization must use the configured client and PKCE',
  );
  assert(
    fake.state.lastTokenForm?.get('client_id') === GOOGLE_CLIENT_ID &&
      Boolean(fake.state.lastTokenForm?.get('code_verifier')),
    'desktop token exchange must include the PKCE verifier',
  );
  assert(
    fake.state.lastUserinfoAuthorization === `Bearer ${fake.token}`,
    'desktop userinfo must use the in-memory access token',
  );
  const sessionsText = await readFile(path.join(dataDir, 'sessions.json'), 'utf8');
  assert(
    !sessionsText.includes(fake.token) && !sessionsText.includes('fake-google-access-token'),
    'Google access token must never be persisted',
  );
  const usersText = await readFile(path.join(dataDir, 'users.json'), 'utf8');
  assert(
    usersText.includes(`google-${fake.user.sub}`) && usersText.includes('"provider": "google"'),
    'desktop sign-in must scope data by the Google subject',
  );
  assert(pageErrors.length === 0, `renderer reported errors: ${pageErrors.join(' | ')}`);

  const electronVersion = await app.evaluate(() => process.versions.electron);
  console.log(
    `Google/Chrome Electron smoke passed (Electron ${electronVersion}): both providers visible, authorization URL handed to system browser, loopback PKCE callback, automatic sign-in in the single window, reload persistence, no token persisted.`,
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
