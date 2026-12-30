import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { chromium } from 'playwright-core';
import { createFakeGitHub } from './fake-github-upstream.mjs';

const root = process.cwd();
const assetsDir = path.join(root, 'docs', 'assets');
const dataDir = path.join(root, '.data', 'github-login-ui-smoke');
const CLIENT_ID = 'github-login-smoke-client-id';
const PENDING_POLLS = 2;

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
  if (!condition) throw new Error(`GitHub login UI smoke assertion failed: ${message}`);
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
  'Chrome/Chromium was not found. Set CHROME_PATH to run the GitHub login UI smoke test.',
);

const fake = createFakeGitHub({ clientId: CLIENT_ID, pendingPolls: PENDING_POLLS });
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
    GITHUB_CLIENT_ID: '',
    GITHUB_OAUTH_BASE: fake.state.baseUrl,
    GITHUB_API_BASE: fake.state.baseUrl,
    GOOGLE_CLIENT_ID: '',
    GOOGLE_CLIENT_SECRET: '',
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

  // A fresh GitHub-mode install starts with the setup form, never demo profiles.
  await page.getByRole('heading', { name: 'GitHub sign-in is not configured' }).waitFor();
  assert(
    (await page.locator('.demo-profile').count()) === 0,
    'GitHub mode must not render local preview profiles',
  );
  await page.screenshot({ path: path.join(assetsDir, 'github-setup.png') });

  const githubClientInput = page.getByLabel('GitHub Client ID');
  await page.getByRole('button', { name: 'Save and enable GitHub sign-in' }).click();
  await page.getByText(/Enter a valid GitHub Client ID/).waitFor();
  assert(
    (await githubClientInput.getAttribute('aria-invalid')) === 'true',
    'invalid setup submits must mark the Client ID field',
  );
  await githubClientInput.fill(CLIENT_ID);
  await page.getByRole('button', { name: 'Save and enable GitHub sign-in' }).click();

  // After saving, the real Device Flow entry replaces the setup form.
  const githubButton = page.getByRole('button', { name: 'Continue with GitHub' });
  await githubButton.waitFor();
  const savedAuthConfig = JSON.parse(
    await readFile(path.join(dataDir, 'auth-config.json'), 'utf8'),
  );
  assert(
    savedAuthConfig.schemaVersion === 1 && savedAuthConfig.github?.clientId === CLIENT_ID,
    'saving the login page form must persist the Client ID to auth-config.json',
  );
  assert(
    (await page.getByText('GitHub sign-in is not configured').count()) === 0,
    'GitHub mode should recognize the page-configured Client ID',
  );
  const unconfiguredChrome = page.getByRole('button', { name: 'Continue with Chrome' });
  await unconfiguredChrome.waitFor();
  assert(
    await unconfiguredChrome.isDisabled(),
    'Chrome sign-in must remain visible but disabled when Google is not configured',
  );
  await page.getByText(/Desktop app/).waitFor();
  await page.getByText(/GOOGLE_CLIENT_ID/).waitFor();
  assert(
    (await page.getByRole('link', { name: 'Open Google Cloud Console' }).count()) === 1,
    'the Chrome setup hint must link to Google Cloud Console',
  );
  await page.screenshot({ path: path.join(assetsDir, 'login-chrome-unconfigured.png') });

  await githubButton.click();
  const deviceFlow = page.locator('.device-flow');
  await deviceFlow.waitFor({ timeout: 15_000 });
  await page.getByText(fake.userCode, { exact: true }).waitFor();
  const verificationLink = page.getByRole('link', { name: 'Open GitHub' });
  assert(
    (await verificationLink.getAttribute('href')) === `${fake.state.baseUrl}/login/device`,
    'verification link must use the URL returned by the upstream',
  );
  assert(
    (await verificationLink.getAttribute('target')) === '_blank',
    'verification link must open outside the embedded page',
  );
  await page.screenshot({ path: path.join(assetsDir, 'github-login-device.png') });

  // Pending polls must be followed by automatic sign-in without a reload.
  await page.locator('.chat-welcome').waitFor({ timeout: 20_000 });
  await page.getByText("Hi, I'm LoomWork").waitFor();
  await page.locator('.app-header__username', { hasText: 'Octo Smoke' }).waitFor();
  assert(
    (await page.locator('.app-header__preview').count()) === 0,
    'GitHub sign-in must not show the preview badge',
  );

  const cookies = await context.cookies();
  const session = cookies.find((cookie) => cookie.name === 'workloom_session');
  assert(session?.httpOnly === true, 'session cookie must be HttpOnly');
  assert(session?.sameSite === 'Lax', 'session cookie must be SameSite=Lax');

  // The session survives a reload because it is backed by the local JSON store.
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('.chat-welcome').waitFor();
  await page.locator('.app-header__username', { hasText: 'Octo Smoke' }).waitFor();

  // Signing out returns to the GitHub entry point and clears the cookie.
  await page.locator('.app-header__logout').click();
  await githubButton.waitFor();
  assert(
    (await page.locator('.demo-profile').count()) === 0,
    'login page after logout must stay in GitHub mode',
  );
  const cookiesAfterLogout = await context.cookies();
  assert(
    !cookiesAfterLogout.some((cookie) => cookie.name === 'workloom_session'),
    'logout must clear the session cookie',
  );

  const sessionsText = await readFile(path.join(dataDir, 'sessions.json'), 'utf8');
  assert(
    !sessionsText.includes(fake.token) && !sessionsText.includes('fake-access-token'),
    'GitHub access token must not be persisted',
  );
  const usersText = await readFile(path.join(dataDir, 'users.json'), 'utf8');
  assert(
    usersText.includes('gh-424242'),
    'GitHub sign-in must scope local data by the numeric GitHub ID',
  );

  assert(fake.state.deviceStarts === 1, 'the login page should start exactly one Device Flow');
  assert(
    fake.state.tokenPolls === PENDING_POLLS + 1,
    `expected ${PENDING_POLLS + 1} token polls (pending then success), got ${fake.state.tokenPolls}`,
  );
  assert(fake.state.userRequests === 1, 'the profile endpoint should be called once');
  assert(
    fake.state.tokenForm?.get('client_id') === CLIENT_ID,
    'token polling must use the configured public Client ID',
  );
  assert(
    fake.state.deviceAccept.includes('application/json') &&
      fake.state.userAuthorization === `Bearer ${fake.token}`,
    'Device Flow upstream headers are invalid',
  );
  assert(pageErrors.length === 0, `browser reported errors: ${pageErrors.join(' | ')}`);

  console.log(
    'GitHub login UI smoke passed: first-run setup form, Client ID validation, auth-config.json persistence, immediate GitHub entry, disabled Chrome entry with setup hint, one-time code, external verification link, pending polls, session cookie, reload persistence, logout, no token persisted.',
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
