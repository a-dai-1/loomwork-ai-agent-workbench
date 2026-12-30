import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { chromium } from 'playwright-core';
import { createFakeGoogle } from './fake-google-upstream.mjs';

const root = process.cwd();
const assetsDir = path.join(root, 'docs', 'assets');
const dataDir = path.join(root, '.data', 'google-login-ui-smoke');
const GOOGLE_CLIENT_ID = 'google-login-smoke-client-id';
const GITHUB_CLIENT_ID = 'github-login-smoke-client-id';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

function assert(condition, message) {
  if (!condition) throw new Error(`Google login UI smoke assertion failed: ${message}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

assert(
  existsSync(path.join(root, 'dist', 'web', 'index.html')),
  'Build the web assets first with "npm run build".',
);
assert(
  existsSync(path.join(root, 'dist', 'server', 'index.js')),
  'Build the server bundle first with "npm run build".',
);

await mkdir(assetsDir, { recursive: true });
await rm(dataDir, { recursive: true, force: true });
await mkdir(dataDir, { recursive: true });

const chromePath = CHROME_CANDIDATES.find((candidate) => existsSync(candidate));
assert(
  chromePath,
  'Chrome/Chromium was not found. Set CHROME_PATH to run the Google login UI smoke test.',
);

const fake = createFakeGoogle({ clientId: GOOGLE_CLIENT_ID });
await new Promise((resolve) => fake.server.listen(0, '127.0.0.1', resolve));
const fakeAddress = fake.server.address();
const fakePort = typeof fakeAddress === 'object' && fakeAddress ? fakeAddress.port : 0;
fake.state.baseUrl = `http://127.0.0.1:${fakePort}`;

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
let appLogs = '';
const appProcess = spawn(process.execPath, ['--enable-source-maps', 'dist/server/index.js'], {
  cwd: root,
  env: {
    ...process.env,
    WORKLOOM_AUTH_MODE: 'github',
    WORKLOOM_DATA_DIR: dataDir,
    WORKLOOM_HOST: '127.0.0.1',
    WORKLOOM_PORT: String(port),
    WORKLOOM_WEB_DIST: path.join(root, 'dist', 'web'),
    WORKLOOM_COOKIE_SECURE: 'false',
    GITHUB_CLIENT_ID,
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: '',
    GOOGLE_AUTH_BASE: fake.state.baseUrl,
    GOOGLE_TOKEN_BASE: fake.state.baseUrl,
    GOOGLE_USERINFO_BASE: fake.state.baseUrl,
    GOOGLE_LOGIN_WAIT_TIMEOUT_MS: '4000',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
appProcess.stdout.on('data', (chunk) => {
  appLogs += String(chunk);
});
appProcess.stderr.on('data', (chunk) => {
  appLogs += String(chunk);
});

let browser;
const pageErrors = [];

const killAppTree = () => {
  if (!appProcess.pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(appProcess.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    appProcess.kill('SIGTERM');
  }
};

try {
  let ready = false;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      // Server is still starting.
    }
    await sleep(150);
  }
  assert(ready, `Built app server did not start.\n${appLogs}`);

  browser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--disable-gpu', '--no-first-run', '--disable-features=Translate'],
  });
  const context = await browser.newContext({
    viewport: { width: 1360, height: 860 },
    deviceScaleFactor: 1,
    locale: 'en-US',
  });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (message.text().includes('status of 401')) return;
    pageErrors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => pageErrors.push(`pageerror: ${error.message}`));

  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  const githubButton = page.getByRole('button', { name: 'Continue with GitHub' });
  const chromeButton = page.getByRole('button', { name: 'Continue with Chrome' });
  await githubButton.waitFor();
  await chromeButton.waitFor();
  assert(
    (await page.locator('.demo-profile').count()) === 0,
    'GitHub/Google mode must not render local preview profiles',
  );
  assert(
    (await page.getByText('or', { exact: true }).count()) === 1,
    'both sign-in providers must be separated by the localized divider',
  );
  await page.screenshot({ path: path.join(assetsDir, 'google-login.png') });

  const popupPromise = context.waitForEvent('page', { timeout: 10_000 }).catch(() => null);
  await chromeButton.click();
  const waitingPanel = page.locator('.device-flow');
  await waitingPanel.waitFor({ timeout: 15_000 });
  await page.getByRole('link', { name: 'Open sign-in in Chrome' }).waitFor();
  const popup = await popupPromise;
  if (popup) await popup.waitForLoadState('domcontentloaded').catch(() => undefined);

  await page.locator('.chat-welcome').waitFor({ timeout: 20_000 });
  await page.locator('.app-header__username', { hasText: 'Chrome Smoke' }).waitFor();
  assert(
    (await page.locator('.app-header__preview').count()) === 0,
    'Google sign-in must not show the preview badge',
  );

  if (popup) {
    await popup.getByText('Google 登录成功', { exact: true }).waitFor({ timeout: 10_000 });
    await popup.screenshot({ path: path.join(assetsDir, 'google-login-success.png') });
  }

  const cookies = await context.cookies();
  const session = cookies.find((cookie) => cookie.name === 'workloom_session');
  assert(session?.httpOnly === true, 'session cookie must be HttpOnly');
  assert(session?.sameSite === 'Lax', 'session cookie must be SameSite=Lax');

  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('.chat-welcome').waitFor();
  await page.locator('.app-header__username', { hasText: 'Chrome Smoke' }).waitFor();

  await page.locator('.app-header__logout').click();
  await chromeButton.waitFor();
  await githubButton.waitFor();
  const cookiesAfterLogout = await context.cookies();
  assert(
    !cookiesAfterLogout.some((cookie) => cookie.name === 'workloom_session'),
    'logout must clear the session cookie',
  );

  assert(
    fake.state.authorizationRequests === 1,
    'the login page should open one Google authorization',
  );
  assert(
    fake.state.tokenRequests === 1,
    'the server should exchange exactly one authorization code',
  );
  assert(fake.state.userinfoRequests === 1, 'the profile endpoint should be called once');
  assert(
    fake.state.lastAuthParams?.get('redirect_uri') === `${baseUrl}/api/auth/google/callback`,
    'authorization must use the local loopback callback',
  );
  assert(
    fake.state.lastAuthParams?.get('code_challenge_method') === 'S256' &&
      fake.state.lastAuthParams?.has('client_secret') === false,
    'authorization must use PKCE and must not put a client secret in the URL',
  );
  assert(
    fake.state.lastTokenForm?.get('client_id') === GOOGLE_CLIENT_ID &&
      fake.state.lastTokenForm?.get('grant_type') === 'authorization_code' &&
      Boolean(fake.state.lastTokenForm?.get('code_verifier')) &&
      fake.state.lastTokenForm?.get('redirect_uri') === `${baseUrl}/api/auth/google/callback`,
    'token exchange must include the PKCE verifier and matching redirect URI',
  );
  assert(
    fake.state.lastUserinfoAuthorization === `Bearer ${fake.token}`,
    'userinfo must use the in-memory Google access token',
  );

  const sessionsText = await readFile(path.join(dataDir, 'sessions.json'), 'utf8');
  assert(
    !sessionsText.includes(fake.token) && !sessionsText.includes('fake-google-access-token'),
    'Google access token must not be persisted',
  );
  const usersText = await readFile(path.join(dataDir, 'users.json'), 'utf8');
  assert(
    usersText.includes(`google-${fake.user.sub}`) && usersText.includes('"provider": "google"'),
    'Google sign-in must be scoped by the immutable Google subject',
  );

  // If the browser authorization page cannot be completed, the waiting panel
  // must stop on its own and explain the timeout without creating a session.
  fake.state.autoApprove = false;
  fake.state.authorizationRequests = 0;
  fake.state.tokenRequests = 0;
  fake.state.userinfoRequests = 0;
  const waitPagePromise = context.waitForEvent('page', { timeout: 10_000 }).catch(() => null);
  const timeoutChromeButton = page.getByRole('button', { name: 'Continue with Chrome' });
  await timeoutChromeButton.click();
  await page.locator('.device-flow').waitFor({ timeout: 15_000 });
  await page.getByText('Waiting up to 4 seconds', { exact: false }).waitFor();
  const waitPage = await waitPagePromise;
  if (waitPage) await waitPage.waitForLoadState('domcontentloaded').catch(() => undefined);
  await page.getByText(/Google sign-in timed out/).waitFor({ timeout: 12_000 });
  await timeoutChromeButton.waitFor();
  assert(
    await timeoutChromeButton.isEnabled(),
    'the Chrome sign-in button must become available again after a timeout',
  );
  assert(
    (await page.locator('.device-flow').count()) === 0,
    'the waiting panel must close after the authorization timeout',
  );
  assert(
    fake.state.authorizationRequests === 1,
    'the timeout attempt should open exactly one authorization page',
  );
  assert(
    fake.state.tokenRequests === 0 && fake.state.userinfoRequests === 0,
    'a timed-out authorization must not exchange tokens or read the profile',
  );
  const timeoutCookies = await context.cookies();
  assert(
    !timeoutCookies.some((cookie) => cookie.name === 'workloom_session'),
    'a timed-out authorization must not create a session',
  );
  await page.screenshot({ path: path.join(assetsDir, 'google-login-timeout.png') });
  assert(pageErrors.length === 0, `browser reported errors: ${pageErrors.join(' | ')}`);

  console.log(
    'Google/Chrome login UI smoke passed: both providers visible, system-browser authorization with PKCE, loopback callback, automatic sign-in, session persistence, logout, no token persisted, authorization-page waiting timeout handled.',
  );
} catch (error) {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  if (pageErrors.length > 0) console.error('Browser errors:', pageErrors);
  if (appLogs) console.error('App server logs:\n', appLogs.slice(-4_000));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => undefined);
  killAppTree();
  await sleep(250);
  await new Promise((resolve) => {
    fake.server.close(() => resolve());
    fake.server.closeAllConnections?.();
  });
  await rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
}
