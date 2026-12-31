/* global document, getComputedStyle */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { chromium } from 'playwright-core';

const root = process.cwd();
const assetsDir = path.join(root, 'docs', 'assets');
const dataDir = path.join(root, '.data', 'ui-smoke');
const fixture = path.join(root, 'tests', 'fixtures', 'mcp-echo-server.mjs');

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
  if (!condition) throw new Error(`UI smoke assertion failed: ${message}`);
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

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function createFakeModelServer() {
  return createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || !(req.url ?? '').endsWith('/chat/completions')) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'not found' } }));
        return;
      }
      const body = await readJsonBody(req);
      if (body.stream !== true) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content: 'pong' }, finish_reason: 'stop' }],
          }),
        );
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      const writeDelta = (delta, finishReason = null) => {
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finishReason }] })}\n\n`,
        );
      };
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const tools = Array.isArray(body.tools) ? body.tools : [];
      const hasToolResult = messages.some((message) => message?.role === 'tool');
      const mcpTool = tools.find((tool) => {
        const name = String(tool?.function?.name ?? '');
        return name.startsWith('mcp__') && !name.startsWith('mcp__loomwork_builtin__');
      });
      const lastUserMessage = [...messages].reverse().find((message) => message?.role === 'user');
      const lastUserText = String(lastUserMessage?.content ?? '');
      const chineseReply = /[\u3400-\u9fff]/.test(lastUserText);
      const connectorWriteTool = tools.find((tool) => {
        const name = String(tool?.function?.name ?? '');
        return (
          name.startsWith('connector_') &&
          /Write operation/i.test(String(tool?.function?.description ?? ''))
        );
      });
      const wantsAiSpec = messages.some(
        (message) =>
          message?.role === 'user' &&
          String(message?.content ?? '').includes('AI_GENERATE_API_SPEC_SMOKE'),
      );
      if (wantsAiSpec) {
        const apiSpec = {
          openapi: '3.0.3',
          info: { title: 'AI Users API', version: '2.1.0' },
          servers: [{ url: 'https://users.example.test' }],
          paths: {
            '/users/{userId}': {
              patch: {
                operationId: 'updateUserProfile',
                summary: 'Update a user profile',
                description:
                  'Update the email address and nested profile preferences for one user.',
                parameters: [
                  {
                    name: 'userId',
                    in: 'path',
                    required: true,
                    description: 'Numeric user identifier.',
                    schema: { type: 'string' },
                  },
                ],
                requestBody: {
                  required: true,
                  content: {
                    'application/json': {
                      schema: {
                        type: 'object',
                        required: ['email', 'profile'],
                        properties: {
                          email: {
                            type: 'string',
                            format: 'email',
                            description: 'Primary contact email address.',
                          },
                          profile: {
                            type: 'object',
                            description: 'Profile information shown to other users.',
                            required: ['displayName'],
                            properties: {
                              displayName: {
                                type: 'string',
                                description: 'Name shown to other users.',
                              },
                              preferences: {
                                type: 'object',
                                description: 'Nested communication preferences for this user.',
                                properties: {
                                  newsletter: {
                                    type: 'boolean',
                                    description: 'Whether to send the product newsletter.',
                                  },
                                  locale: {
                                    type: 'string',
                                    enum: ['en', 'zh-CN'],
                                    description: 'Preferred interface language.',
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
                responses: { 200: { description: 'Updated user' } },
              },
            },
            '/users': {
              get: {
                operationId: 'listUsers',
                summary: 'List users',
                description: 'List users with an optional role filter.',
                parameters: [
                  {
                    name: 'role',
                    in: 'query',
                    required: false,
                    description: 'Only return users with this role.',
                    schema: { type: 'string', enum: ['admin', 'member'] },
                  },
                ],
                responses: { 200: { description: 'Users' } },
              },
            },
          },
        };
        writeDelta({ content: ['```json\n', JSON.stringify(apiSpec, null, 2), '\n```'].join('') });
        writeDelta({}, 'stop');
      } else if (
        connectorWriteTool &&
        !hasToolResult &&
        (/connector write test/i.test(lastUserText) || /连接器写入测试/.test(lastUserText))
      ) {
        writeDelta({
          content: chineseReply
            ? '我将通过连接器更新这个条目。 '
            : 'I will update the item through the connector. ',
        });
        writeDelta({
          tool_calls: [
            {
              index: 0,
              id: 'ui_smoke_connector_call_1',
              type: 'function',
              function: {
                name: connectorWriteTool.function.name,
                arguments: JSON.stringify({
                  id: 1,
                  title: chineseReply ? '中文界面演示' : 'Updated from UI smoke',
                }),
              },
            },
          ],
        });
        writeDelta({}, 'tool_calls');
      } else if (mcpTool && !hasToolResult) {
        writeDelta({
          content: chineseReply
            ? '我将调用 echo 工具检查一下。 '
            : 'I will use the echo tool to check. ',
        });
        writeDelta({
          tool_calls: [
            {
              index: 0,
              id: 'ui_smoke_call_1',
              type: 'function',
              function: {
                name: mcpTool.function.name,
                arguments: JSON.stringify({
                  text: chineseReply
                    ? '来自中文界面冒烟测试的问候'
                    : 'Hello from the UI smoke test',
                  loud: true,
                }),
              },
            },
          ],
        });
        writeDelta({}, 'tool_calls');
      } else if (hasToolResult) {
        const toolMessage = [...messages].reverse().find((message) => message?.role === 'tool');
        const toolContent = String(toolMessage?.content ?? '');
        if (toolContent.includes('"writeCompleted"')) {
          writeDelta({
            content: chineseReply ? '连接器更新已完成。' : 'The connector update finished.',
          });
        } else {
          const resultText = toolContent.split('|')[0].trim();
          writeDelta({
            content: chineseReply
              ? `Echo 工具回复：**${resultText}**。连接正常。`
              : `The echo tool replied: **${resultText}**. Everything is connected.`,
          });
        }
        writeDelta({}, 'stop');
      } else {
        writeDelta({ content: chineseReply ? '中文界面展示回复。' : 'UI smoke response.' });
        writeDelta({}, 'stop');
      }
      res.write('data: [DONE]\n\n');
      res.end();
    } catch (error) {
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: String(error) } }));
    }
  });
}

function createFakeConnectorServer() {
  const state = {
    item: { id: 1, title: 'Original title', note: 'Original note' },
    calls: [],
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const method = req.method ?? 'GET';
    const send = (status, payload) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
    };
    try {
      state.calls.push({ method, path: url.pathname });
      if (req.headers.authorization !== 'Bearer ui-smoke-connector-token') {
        send(200, { success: false, code: 401, message: 'Unauthorized' });
        return;
      }
      if (method === 'GET' && url.pathname === '/items') {
        send(200, { success: true, data: { items: [{ ...state.item }], total: 1 } });
        return;
      }
      if (method === 'GET' && url.pathname === '/items/1') {
        send(200, { success: true, data: { ...state.item } });
        return;
      }
      if (method === 'POST' && url.pathname === '/items/1/update') {
        const body = await readJsonBody(req);
        if (typeof body.title === 'string') state.item.title = body.title;
        send(200, { success: true, message: 'Item updated', data: null });
        return;
      }
      send(404, { success: false, message: 'Not found' });
    } catch {
      if (!res.headersSent) send(500, { success: false, message: 'Fake connector error' });
      else res.end();
    }
  });
  return { server, state };
}

function connectorSmokeSpec(baseUrl) {
  return {
    openapi: '3.0.3',
    info: { title: 'UI Smoke Items API', version: '1.0.0' },
    servers: [{ url: baseUrl }],
    paths: {
      '/items': {
        get: {
          operationId: 'listItems',
          summary: 'List items',
          description: 'List the items in the smoke-test API.',
          responses: { 200: { description: 'Items' } },
        },
      },
      '/items/{id}': {
        get: {
          operationId: 'getItem',
          summary: 'Get one item',
          description: 'Read one item by its numeric id.',
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              description: 'Numeric item identifier.',
              schema: { type: 'integer', minimum: 1 },
            },
          ],
          responses: { 200: { description: 'Item' } },
        },
      },
      '/items/{id}/update': {
        post: {
          operationId: 'updateItem',
          summary: 'Update an item',
          description: 'Partially update an item title or note.',
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              description: 'Numeric item identifier.',
              schema: { type: 'integer', minimum: 1 },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    title: {
                      type: 'string',
                      minLength: 1,
                      maxLength: 120,
                      description: 'Item title shown in listings.',
                    },
                    note: { type: 'string', maxLength: 200 },
                  },
                },
              },
            },
          },
          responses: { 200: { description: 'Updated' } },
        },
      },
    },
  };
}

await mkdir(assetsDir, { recursive: true });
await rm(dataDir, { recursive: true, force: true });
await mkdir(dataDir, { recursive: true });

const chromePath = CHROME_CANDIDATES.find((candidate) => existsSync(candidate));
assert(chromePath, 'Chrome/Chromium was not found. Set CHROME_PATH to run the UI smoke test.');

const fakeModel = createFakeModelServer();
await new Promise((resolve) => fakeModel.listen(0, '127.0.0.1', resolve));
const fakeAddress = fakeModel.address();
const fakePort = typeof fakeAddress === 'object' && fakeAddress ? fakeAddress.port : 0;
const fakeBaseUrl = `http://127.0.0.1:${fakePort}/v1`;

const fakeConnector = createFakeConnectorServer();
await new Promise((resolve) => fakeConnector.server.listen(0, '127.0.0.1', resolve));
const connectorAddress = fakeConnector.server.address();
const connectorPort =
  typeof connectorAddress === 'object' && connectorAddress ? connectorAddress.port : 0;
const fakeConnectorBase = `http://127.0.0.1:${connectorPort}`;
const connectorSpecPath = path.join(dataDir, 'connector-smoke-openapi.json');
await writeFile(connectorSpecPath, JSON.stringify(connectorSmokeSpec(fakeConnectorBase), null, 2));

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
let appLogs = '';
const appProcess = spawn(process.execPath, ['--enable-source-maps', 'dist/server/index.js'], {
  cwd: root,
  env: {
    ...process.env,
    WORKLOOM_DATA_DIR: dataDir,
    WORKLOOM_HOST: '127.0.0.1',
    WORKLOOM_PORT: String(port),
    WORKLOOM_WEB_DIST: path.join(root, 'dist', 'web'),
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
    pageErrors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => pageErrors.push(`pageerror: ${error.message}`));

  const shot = async (name, fullPage = false) => {
    const toastCloses = page.locator('.toast__close');
    const toastCount = await toastCloses.count();
    for (let index = 0; index < toastCount; index += 1) {
      await toastCloses
        .first()
        .click({ timeout: 500 })
        .catch(() => undefined);
    }
    await page.waitForTimeout(280);
    await page.screenshot({ path: path.join(assetsDir, name), fullPage });
  };

  const waitForSwitch = async (label, checked) => {
    await page.waitForFunction(
      ({ ariaLabel, expected }) =>
        [...document.querySelectorAll('[role="switch"]')].some(
          (element) =>
            element.getAttribute('aria-label') === ariaLabel &&
            element.getAttribute('aria-checked') === String(expected),
        ),
      { ariaLabel: label, expected: checked },
    );
  };

  const expectSettingsPage = async (label) => {
    const locator = page.locator('.settings-page');
    await locator.waitFor();
    assert(
      (await locator.getAttribute('role')) === 'region',
      `${label} must render as a page region, not a modal dialog`,
    );
    assert(
      await locator.evaluate(
        (element) =>
          Boolean(element.closest('.chat-main')) &&
          element.parentElement?.classList.contains('settings-page-host'),
      ),
      `${label} must render inside the right content area`,
    );
    assert(
      (await page.locator('.modal-backdrop').count()) === 0,
      `${label} must not use a modal backdrop`,
    );
    assert((await page.getByRole('dialog').count()) === 0, `${label} must not open a dialog`);
    const layout = await locator.evaluate((element) => {
      const pageRect = element.getBoundingClientRect();
      const header = element.querySelector('.settings-page__header-inner');
      const scroll = element.querySelector('.settings-page__scroll');
      const body = element.querySelector('.settings-page__body');
      const footer = element.querySelector('.settings-page__footer-inner');
      if (!header || !scroll || !body || !footer) return null;
      const headerStyle = getComputedStyle(header);
      const bodyStyle = getComputedStyle(body);
      const footerStyle = getComputedStyle(footer);
      const bodyRect = body.getBoundingClientRect();
      return {
        pageLeft: pageRect.left,
        pageRight: pageRect.right,
        pageWidth: pageRect.width,
        contentWidth:
          bodyRect.width - parseFloat(bodyStyle.paddingLeft) - parseFloat(bodyStyle.paddingRight),
        bodyLeft: bodyRect.left + parseFloat(bodyStyle.paddingLeft),
        bodyRight: bodyRect.right - parseFloat(bodyStyle.paddingRight),
        headerLeft: header.getBoundingClientRect().left + parseFloat(headerStyle.paddingLeft),
        headerRight: header.getBoundingClientRect().right - parseFloat(headerStyle.paddingRight),
        footerLeft: footer.getBoundingClientRect().left + parseFloat(footerStyle.paddingLeft),
        footerRight: footer.getBoundingClientRect().right - parseFloat(footerStyle.paddingRight),
        scrollbarGutter: getComputedStyle(scroll).scrollbarGutter,
      };
    });
    assert(layout, `${label} must expose the shared page header, body, and footer`);
    const near = (left, right) => Math.abs(left - right) <= 1;
    assert(
      near(layout.bodyLeft, layout.pageLeft + 24) &&
        near(layout.bodyRight, layout.pageRight - 24) &&
        near(layout.headerLeft, layout.pageLeft + 24) &&
        near(layout.headerRight, layout.pageRight - 24) &&
        near(layout.footerLeft, layout.pageLeft + 24) &&
        near(layout.footerRight, layout.pageRight - 24),
      `${label} must keep the same 24px left/right bounds in header, body, and footer: ${JSON.stringify(layout)}`,
    );
    assert(
      near(layout.contentWidth, layout.pageWidth - 48),
      `${label} content must fill the right pane minus 24px on both sides`,
    );
    assert(
      layout.scrollbarGutter === 'stable',
      `${label} must reserve a stable scrollbar gutter so page widths match`,
    );
    return locator;
  };

  const openAppearance = async () => {
    await page.locator('.chat-sidebar__settings-btn').click();
    const appearance = await expectSettingsPage('Display & general');
    await appearance.locator('.appearance-panel').waitFor();
    assert(
      (await page.locator('.chat-sidebar__settings-btn').getAttribute('aria-current')) === 'page',
      'the sidebar must mark Settings as the active page',
    );
    return appearance;
  };

  const closeAppearance = async (appearance) => {
    await appearance.getByRole('button', { name: /^(Back to chat|返回对话)$/ }).click();
    await appearance.waitFor({ state: 'hidden' });
  };

  // 1. The app opens directly into the shared local workspace.
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.getByText("Hi, I'm LoomWork").waitFor();
  assert(
    (await page.locator('.app-header .lang-switch').count()) === 0 &&
      (await page.locator('.app-header select').count()) === 0,
    'header language switch must be removed',
  );
  assert(
    (await page.locator('.settings-fab').count()) === 0,
    'settings must not be a floating button',
  );
  assert(
    (await page.locator('.login-overlay, .login-card').count()) === 0,
    'the app must open without a sign-in page',
  );
  assert(
    (await page.locator('.app-header__logout, .app-header__user, .app-header__preview').count()) ===
      0,
    'the header must not expose sign-in or account controls',
  );
  assert((await page.locator('.chat-session-item').count()) === 0, 'fresh user has no sessions');
  await shot('chat-setup.png');

  // 2. Models opens as a right-side settings page, not a modal.
  const modelsButton = page
    .locator('.chat-sidebar__footer')
    .getByRole('button', { name: 'Models' });
  await modelsButton.click();
  let panel = await expectSettingsPage('Models');
  assert(
    (await modelsButton.getAttribute('aria-current')) === 'page',
    'the sidebar must mark the active settings page',
  );
  assert(
    (await page.locator('.chat-composer').count()) === 0,
    'the chat view must be replaced while a settings page is open',
  );
  assert(
    await page.locator('.chat-sidebar').isVisible(),
    'the sidebar must remain visible beside settings pages',
  );
  const connectorTab = (name) => panel.getByRole('tab', { name: new RegExp(`^${name},`) });
  await panel.getByText('Models', { exact: true }).first().waitFor();
  await panel.getByLabel(/Base URL/).waitFor();
  const modelInputWidth = await panel.evaluate((element) => {
    const body = element.querySelector('.settings-page__body');
    const input = element.querySelector('input.input');
    if (!body || !input) return null;
    const bodyStyle = getComputedStyle(body);
    const bodyRect = body.getBoundingClientRect();
    return {
      contentWidth:
        bodyRect.width - parseFloat(bodyStyle.paddingLeft) - parseFloat(bodyStyle.paddingRight),
      inputWidth: input.getBoundingClientRect().width,
    };
  });
  assert(
    modelInputWidth && Math.abs(modelInputWidth.contentWidth - modelInputWidth.inputWidth) <= 1,
    'settings inputs must span the full shared content width',
  );
  await panel.getByLabel(/Base URL/).fill(fakeBaseUrl);
  await panel.getByLabel(/API Key/).fill('ui-smoke-key');
  await panel.locator('textarea').first().fill('ui-smoke-model');
  await panel.getByRole('button', { name: 'Test connection' }).click();
  await panel.getByText(/Connection succeeded/).waitFor();
  await panel.getByRole('button', { name: 'Save changes' }).click();
  await panel.waitFor({ state: 'hidden' });
  await page.locator('#chat-model-select').waitFor();
  await page.waitForFunction(
    () => document.querySelector('#chat-model-select')?.value === 'ui-smoke-model',
  );
  assert(
    (await page.locator('.chat-model-select .select-shell__chevron').count()) === 1,
    'model selector must use the styled select control',
  );

  // Reopen to capture the settings page with the saved state.
  await modelsButton.click();
  panel = await expectSettingsPage('Models');
  await page.waitForFunction(
    (url) =>
      [...document.querySelectorAll('.settings-page input')].some(
        (element) => element.value === url,
      ),
    fakeBaseUrl,
  );
  assert(
    (await panel.locator('.select-shell--block').count()) === 1,
    'default model select must use the shared select style',
  );
  await panel.locator('.pill--green', { hasText: 'Key saved' }).waitFor();
  const maskedKey = panel.locator('.api-key-saved__value');
  await maskedKey.waitFor();
  assert(
    (await maskedKey.textContent()) === '••••••••••••' &&
      (await maskedKey.getAttribute('aria-label')) === 'Saved API key (hidden)',
    'reopening model settings must show a masked saved API key instead of an empty input',
  );
  assert(
    (await panel.locator('#model-api-key').count()) === 0,
    'the saved API key must stay hidden until the user requests a change',
  );
  await panel.getByRole('button', { name: 'Change API Key' }).click();
  const apiKeyInput = panel.locator('#model-api-key');
  await apiKeyInput.waitFor();
  assert(
    (await apiKeyInput.inputValue()) === '',
    'changing the API key must start from an empty input',
  );
  await panel.getByRole('button', { name: 'Cancel change' }).click();
  await panel.locator('.api-key-saved__value').waitFor();
  assert(
    (await panel.locator('#model-api-key').count()) === 0,
    'cancelling an API key change must restore the masked saved state',
  );
  await shot('model-settings.png');
  await panel.getByRole('button', { name: 'Back to chat' }).click();
  await panel.waitFor({ state: 'hidden' });
  await page.locator('.chat-composer').waitFor();

  // 3. MCP settings page: add, test, save, expand tools.
  await page.locator('.chat-sidebar__footer').getByRole('button', { name: 'MCP servers' }).click();
  panel = await expectSettingsPage('MCP servers');
  await panel.getByText('MCP servers', { exact: true }).first().waitFor();
  const builtinRow = panel.getByTestId('builtin-mcp-row');
  await builtinRow.getByText('LoomWork Built-in MCP', { exact: true }).waitFor();
  assert(
    (await builtinRow.locator('.mcp-row__enable').count()) === 0,
    'built-in MCP must not expose a server-level enable switch',
  );
  assert(
    (await builtinRow.getByRole('button', { name: /^(Edit|Delete|Reconnect)$/ }).count()) === 0,
    'built-in MCP must not expose edit, delete, or reconnect controls',
  );
  await builtinRow
    .locator('.mcp-builtin__tools summary')
    .getByText('Built-in tools (17)', { exact: true })
    .waitFor();
  await builtinRow.locator('.mcp-builtin__tools summary').click();
  await builtinRow.getByText('Create or update a file', { exact: true }).waitFor();
  assert(
    (await builtinRow.getByRole('switch').count()) === 17,
    'every built-in tool must expose its own approval switch',
  );
  const readApproval = builtinRow.getByRole('switch', {
    name: 'Require approval for List workspace files',
  });
  const writeApproval = builtinRow.getByRole('switch', {
    name: 'Require approval for Create or update a file',
  });
  const httpApproval = builtinRow.getByRole('switch', {
    name: 'Require approval for Send an HTTP request',
  });
  assert(
    (await readApproval.getAttribute('aria-checked')) === 'false',
    'read-only built-in tools must not require approval by default',
  );
  assert(
    (await writeApproval.getAttribute('aria-checked')) === 'true',
    'file writes must require approval by default',
  );
  assert(
    (await httpApproval.getAttribute('aria-checked')) === 'true',
    'HTTP requests must require approval by default',
  );
  await shot('mcp-builtin-settings.png');
  await readApproval.click();
  await page.waitForFunction(
    (label) =>
      [...document.querySelectorAll('[role="switch"]')].some(
        (element) =>
          element.getAttribute('aria-label') === label &&
          element.getAttribute('aria-checked') === 'true',
      ),
    'Require approval for List workspace files',
  );
  await builtinRow.locator('.mcp-builtin__tools summary').click();
  await panel.getByRole('button', { name: 'Add MCP server' }).click();
  const mcpInputs = panel.locator('input.input');
  await mcpInputs.nth(0).fill('Echo Lab');
  await mcpInputs.nth(1).fill('UI smoke MCP server');
  await mcpInputs.nth(2).fill(process.execPath);
  await panel.locator('textarea').nth(0).fill(fixture);
  await panel.locator('textarea').nth(1).fill('TEST_SECRET=ui-smoke-secret');
  await panel.getByRole('button', { name: 'Test connection' }).click();
  await panel.getByText(/Connected — available tools: 2/).waitFor();
  await panel.getByRole('button', { name: 'Add server' }).click();
  await panel.getByText('Echo Lab', { exact: true }).waitFor();
  await panel.locator('.mcp-row__tools summary').click();
  await panel.getByText('echo', { exact: true }).waitFor();
  await shot('mcp-settings.png');
  await panel.getByRole('button', { name: 'Back to chat' }).click();
  await panel.waitFor({ state: 'hidden' });

  // Reopen MCP settings to verify the per-tool approval choice persisted.
  await page.locator('.chat-sidebar__footer').getByRole('button', { name: 'MCP servers' }).click();
  panel = await expectSettingsPage('MCP servers');
  const reopenedBuiltin = panel.getByTestId('builtin-mcp-row');
  await reopenedBuiltin.getByText('LoomWork Built-in MCP', { exact: true }).waitFor();
  await reopenedBuiltin.locator('.mcp-builtin__tools summary').click();
  await reopenedBuiltin.getByText('Create or update a file', { exact: true }).waitFor();
  await page.waitForFunction(
    (label) =>
      [...document.querySelectorAll('[role="switch"]')].some(
        (element) =>
          element.getAttribute('aria-label') === label &&
          element.getAttribute('aria-checked') === 'true',
      ),
    'Require approval for List workspace files',
  );
  await reopenedBuiltin
    .getByRole('switch', { name: 'Require approval for List workspace files' })
    .click();
  await page.waitForFunction(
    (label) =>
      [...document.querySelectorAll('[role="switch"]')].some(
        (element) =>
          element.getAttribute('aria-label') === label &&
          element.getAttribute('aria-checked') === 'false',
      ),
    'Require approval for List workspace files',
  );
  await panel.getByRole('button', { name: 'Back to chat' }).click();
  await panel.waitFor({ state: 'hidden' });

  // 4. Skills settings page.
  await page.locator('.chat-sidebar__footer').getByRole('button', { name: 'Skills' }).click();
  panel = await expectSettingsPage('Skills');
  await panel.getByRole('heading', { name: 'Skills' }).waitFor();
  await panel.getByText('No skills yet', { exact: true }).waitFor();
  assert(
    (await panel.locator('.settings-table').count()) === 0,
    'a fresh user must not receive seeded skills',
  );
  await shot('skill-settings.png');
  await panel.getByRole('button', { name: 'Back to chat' }).click();
  await panel.waitFor({ state: 'hidden' });

  // 4b. API connectors: import a local OpenAPI file, test, enable the write capability.
  await page
    .locator('.chat-sidebar__footer')
    .getByRole('button', { name: 'API connectors' })
    .click();
  panel = await expectSettingsPage('API connectors');
  await panel.getByRole('heading', { name: 'API connector guide' }).waitFor();
  await panel.getByText('Step 1 of 4', { exact: true }).waitFor();
  await shot('connector-guide.png');
  await panel.getByRole('button', { name: 'Skip guide' }).click();
  await panel.getByRole('heading', { name: 'API connectors' }).waitFor();
  await panel.getByText('No APIs connected yet', { exact: true }).waitFor();
  await panel.getByRole('button', { name: 'Back to chat' }).click();
  await panel.waitFor({ state: 'hidden' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('.chat-sidebar__footer').waitFor();
  await page
    .locator('.chat-sidebar__footer')
    .getByRole('button', { name: 'API connectors' })
    .click();
  panel = await expectSettingsPage('API connectors');
  await panel.getByText('No APIs connected yet', { exact: true }).waitFor();
  assert(
    (await panel.getByRole('heading', { name: 'API connector guide' }).count()) === 0,
    'the API connector guide must not open automatically again after it was shown once',
  );
  await panel.getByRole('button', { name: 'Guide' }).click();
  await panel.getByRole('heading', { name: 'API connector guide' }).waitFor();
  for (const label of ['Step 2 of 4', 'Step 3 of 4', 'Step 4 of 4']) {
    await panel.getByRole('button', { name: 'Next', exact: true }).click();
    await panel.getByText(label, { exact: true }).waitFor();
  }
  await shot('connector-guide-rollback.png');
  await panel.getByRole('button', { name: 'Start adding a connector' }).click();
  await panel.getByRole('heading', { name: 'Add API connector' }).waitFor();

  // 4a. AI document generation: uploaded sources are analyzed by the active model,
  // reviewed before applying, then discarded so the file-import flow below starts clean.
  await panel.getByRole('button', { name: 'Generate with AI', exact: true }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByRole('heading', { name: 'Generate an API document with AI' }).waitFor();
  await dialog
    .locator('.api-generator__model')
    .getByText('ui-smoke-model', { exact: true })
    .waitFor();
  await dialog.locator('[data-testid=connector-ai-folder-input][webkitdirectory]').waitFor();
  await dialog.locator('[data-testid=connector-ai-file-input]').setInputFiles([
    {
      name: 'src/routes/users.ts',
      mimeType: 'text/plain',
      buffer: Buffer.from(
        '// AI_GENERATE_API_SPEC_SMOKE\nrouter.patch("/users/:userId", updateUser);\n',
      ),
    },
    {
      name: 'docs/users.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(
        '# Users API\nPATCH /users/{userId} updates the email and nested profile.\n',
      ),
    },
    {
      name: 'logo.png',
      mimeType: 'image/png',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]),
    },
  ]);
  await dialog.getByText('src/routes/users.ts', { exact: true }).waitFor();
  await dialog.getByText('docs/users.md', { exact: true }).waitFor();
  await dialog.getByText(/Ignored 1 file/).waitFor();
  assert(
    (await dialog.locator('.api-generator__files li').count()) === 2,
    'the AI source list must contain the two text files and skip the image',
  );
  await dialog
    .getByLabel('Paste content (optional)')
    .fill(
      'PATCH /users/{userId}: email is a string with email format; profile.preferences.newsletter is a boolean.',
    );
  await dialog
    .getByLabel('Additional instructions (optional)')
    .fill('Describe what each field is used for.');
  await shot('connector-ai-input.png');
  await dialog.getByRole('button', { name: 'Analyze and convert', exact: true }).click();
  await dialog.getByRole('heading', { name: 'Use this AI-generated API document?' }).waitFor();
  await dialog.getByText('1 read-only · 1 write', { exact: true }).waitFor();
  await dialog.getByText('Update a user profile', { exact: true }).waitFor();
  await dialog.getByText('Primary contact email address.', { exact: true }).waitFor();
  await dialog
    .getByText('Nested communication preferences for this user.', { exact: true })
    .waitFor();
  await dialog.getByText('Whether to send the product newsletter.', { exact: true }).waitFor();
  await dialog.getByText('locale', { exact: true }).waitFor();
  assert(
    (await dialog.locator('.api-doc-fields tbody tr').count()) === 7,
    'the review table must flatten path, body, and nested request fields',
  );
  const reviewTypes = await dialog.locator('.api-doc-fields__type').allTextContents();
  assert(
    JSON.stringify(reviewTypes) ===
      JSON.stringify(['string', 'string', 'object', 'string', 'object', 'boolean', 'string']),
    `the review table must show resolved field types: ${JSON.stringify(reviewTypes)}`,
  );
  const nestedName = dialog.locator('.api-doc-fields__name', { hasText: 'preferences' }).first();
  const nestedIndent = await nestedName.evaluate((element) =>
    parseFloat(getComputedStyle(element).paddingLeft),
  );
  assert(nestedIndent > 0, 'nested API fields must be visually indented');
  assert(
    (await panel.locator('textarea.connector-spec').inputValue()) === '',
    'AI output must not be applied to the connector form before confirmation',
  );
  await shot('connector-ai-review.png');
  await dialog.getByRole('button', { name: 'Show raw OpenAPI JSON', exact: true }).click();
  await dialog.locator('.api-generator__raw').waitFor();
  assert(
    (await dialog.locator('.api-generator__raw').textContent()).includes('"openapi": "3.0.3"'),
    'the raw OpenAPI preview must expose the generated JSON document',
  );
  await dialog.getByRole('button', { name: 'Back to edit sources', exact: true }).click();
  await dialog.getByRole('heading', { name: 'Generate an API document with AI' }).waitFor();
  await dialog.getByText('src/routes/users.ts', { exact: true }).waitFor();
  await dialog.getByLabel('Paste content (optional)').waitFor();
  await dialog.getByRole('button', { name: 'Analyze and convert', exact: true }).click();
  await dialog.getByRole('heading', { name: 'Use this AI-generated API document?' }).waitFor();
  await dialog.getByRole('button', { name: 'Use this document', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert(
    (await panel.getByLabel('Name', { exact: true }).inputValue()) === 'AI Users API',
    'using the AI document must fill an empty connector name from the API title',
  );
  assert(
    (await panel.getByLabel('Base URL').inputValue()) === 'https://users.example.test',
    'using the AI document must fill an empty base URL from the document servers',
  );
  assert(
    (await panel.locator('textarea.connector-spec').inputValue()).includes('"openapi": "3.0.3"'),
    'using the AI document must place the generated OpenAPI text into the form',
  );

  // The applied document can be inspected as a nested table before it is saved.
  await panel.getByRole('button', { name: 'Table view', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'API document table' });
  await dialog.waitFor();
  await dialog
    .getByText('Nested communication preferences for this user.', { exact: true })
    .waitFor();
  assert(
    (await dialog.locator('.api-doc-table__op').count()) === 2,
    'the form table view must list every generated operation',
  );
  await dialog.getByRole('button', { name: 'Expand inputs for GET /users' }).click();
  await dialog.getByText('Only return users with this role.', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });

  // Cancel discards the AI-applied form so the original local-file flow runs from empty inputs.
  await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
  await panel.getByText('No APIs connected yet', { exact: true }).waitFor();
  await panel.getByRole('button', { name: 'Add connector', exact: true }).click();
  await panel.getByRole('heading', { name: 'Add API connector' }).waitFor();
  assert(
    (await panel.getByLabel('Name', { exact: true }).inputValue()) === '',
    'cancelling the form after the AI preview must discard the generated document',
  );

  await panel.getByLabel('Name', { exact: true }).fill('UI Connector Lab');
  await panel.getByLabel('Description (optional)').fill('Connector UI smoke fixture');
  await panel.getByLabel('Authentication').selectOption('bearer');
  await panel.getByLabel('Credential').fill('ui-smoke-connector-token');
  await panel.locator('input[type=file]').setInputFiles(connectorSpecPath);
  await page.waitForFunction(
    (url) =>
      [...document.querySelectorAll('.settings-page input')].some(
        (element) => element.value === url,
      ),
    fakeConnectorBase,
  );
  assert(
    (await panel.getByLabel('Base URL').inputValue()) === fakeConnectorBase,
    'the OpenAPI servers URL must suggest the base URL',
  );
  await shot('connector-form.png');
  await panel.getByRole('button', { name: 'Add connector' }).click();
  const connectorOneTab = connectorTab('UI Connector Lab');
  await connectorOneTab.waitFor();
  assert(
    (await connectorOneTab.getAttribute('aria-selected')) === 'true',
    'the newly saved connector tab must be selected',
  );
  assert(
    (await panel.locator('.connector-row').count()) === 1,
    'connector tabs must render only the active connector card',
  );
  await panel.locator('.connector-row').getByText('UI Connector Lab', { exact: true }).waitFor();
  await panel.getByText('UI Smoke Items API · v1.0.0 · openapi-json', { exact: true }).waitFor();

  // Saved connectors expose the same table view built from stored capabilities.
  await panel.locator('.connector-row .connector-doc__table').click();
  dialog = page.getByRole('dialog', { name: 'API document table' });
  await dialog.waitFor();
  await dialog.getByText('UI Smoke Items API', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Expand inputs for POST /items/{id}/update' }).click();
  await dialog.getByText('note', { exact: true }).waitFor();
  await dialog.getByText('Item title shown in listings.', { exact: true }).waitFor();
  assert(
    (await dialog.locator('.api-doc-fields tbody tr').count()) === 3,
    'the saved connector table must show the id path parameter and both body fields',
  );
  const savedTypes = await dialog.locator('.api-doc-fields__type').allTextContents();
  assert(
    JSON.stringify(savedTypes) === JSON.stringify(['integer', 'string', 'string']),
    `the saved connector table must show resolved field types: ${JSON.stringify(savedTypes)}`,
  );
  const fieldDescriptions = await dialog.locator('.api-doc-fields__desc').allTextContents();
  assert(
    fieldDescriptions.length === 3 && fieldDescriptions.filter((text) => text === '—').length === 1,
    `fields without descriptions must render an explicit dash: ${JSON.stringify(fieldDescriptions)}`,
  );
  await shot('api-doc-table.png');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });

  assert(
    (await panel.getByText('Approval required', { exact: true }).count()) === 1 &&
      (await panel.getByText('No approval', { exact: true }).count()) === 2,
    'GET operations must skip approval by default and other methods must require it',
  );
  for (const title of ['List items', 'Get one item', 'Update an item']) {
    assert(
      (await panel
        .getByRole('switch', { name: `Enable capability: ${title}` })
        .getAttribute('aria-checked')) === 'true',
      `all operations must be available by default: ${title}`,
    );
  }
  for (const title of ['List items', 'Get one item']) {
    assert(
      (await panel
        .getByRole('switch', { name: `Requires approval: ${title}` })
        .getAttribute('aria-checked')) === 'false',
      `GET operations must not require approval by default: ${title}`,
    );
  }
  assert(
    (await panel
      .getByRole('switch', { name: 'Requires approval: Update an item' })
      .getAttribute('aria-checked')) === 'true',
    'non-GET operations must require approval by default',
  );

  const availabilitySwitch = panel.getByRole('switch', {
    name: 'Enable capability: Update an item',
  });
  await availabilitySwitch.click();
  await page.getByText('Capability disabled', { exact: true }).waitFor();
  await waitForSwitch('Enable capability: Update an item', false);
  await availabilitySwitch.click();
  await page.getByText('Capability enabled', { exact: true }).waitFor();
  await waitForSwitch('Enable capability: Update an item', true);

  const approvalSwitch = panel.getByRole('switch', {
    name: 'Requires approval: Update an item',
  });
  await approvalSwitch.click();
  await page
    .getByText('Calls to this operation no longer require approval', { exact: true })
    .waitFor();
  await waitForSwitch('Requires approval: Update an item', false);
  await approvalSwitch.click();
  await page.getByText('Calls to this operation now require approval', { exact: true }).waitFor();
  await waitForSwitch('Requires approval: Update an item', true);

  await panel.getByRole('button', { name: 'Test', exact: true }).click();
  await page.getByText(/Connection succeeded \(HTTP 200, \d+ ms\)/).waitFor();
  await panel.getByText(/Last test OK · HTTP 200/).waitFor();
  await panel.locator('.settings-page__scroll').evaluate((element) => element.scrollTo({ top: 0 }));
  await shot('connector-settings.png');

  // Add a second connector and verify tab selection and card isolation.
  await panel.getByRole('button', { name: 'Add connector', exact: true }).click();
  await panel.getByRole('heading', { name: 'Add API connector' }).waitFor();
  await panel.getByLabel('Name', { exact: true }).fill('UI Connector Two');
  await panel.getByLabel('Description (optional)').fill('Second connector for tab coverage');
  await panel.getByLabel('Authentication').selectOption('bearer');
  await panel.getByLabel('Credential').fill('ui-smoke-connector-token');
  await panel.locator('input[type=file]').setInputFiles(connectorSpecPath);
  await page.waitForFunction(
    (url) =>
      [...document.querySelectorAll('.settings-page input')].some(
        (element) => element.value === url,
      ),
    fakeConnectorBase,
  );
  await panel.getByRole('button', { name: 'Add connector' }).click();
  const connectorTwoTab = connectorTab('UI Connector Two');
  await connectorTwoTab.waitFor();
  assert((await panel.getByRole('tab').count()) === 2, 'each API connector must get its own tab');
  assert(
    (await connectorTwoTab.getAttribute('aria-selected')) === 'true',
    'the second saved connector tab must be selected',
  );
  assert(
    (await panel.locator('.connector-row').count()) === 1 &&
      (await panel.locator('.connector-row').innerText()).includes('UI Connector Two'),
    'only the second connector card must be shown under its tab',
  );
  await connectorOneTab.click();
  assert(
    (await connectorOneTab.getAttribute('aria-selected')) === 'true' &&
      (await panel.locator('.connector-row').count()) === 1 &&
      (await panel.locator('.connector-row').innerText()).includes('UI Connector Lab'),
    'selecting the first tab must show only the first connector card',
  );
  assert(
    (await panel
      .locator('.connector-row')
      .getByText('UI Connector Two', { exact: true })
      .count()) === 0,
    'a connector card must not leak into another connector tab',
  );
  await shot('connector-tabs.png');
  await panel.getByRole('button', { name: 'Back to chat' }).click();
  await panel.waitFor({ state: 'hidden' });

  // 5. Knowledge settings page (in development placeholder).
  await page.locator('.chat-sidebar__footer').getByRole('button', { name: 'Knowledge' }).click();
  panel = await expectSettingsPage('Knowledge');
  await panel.getByText('In development', { exact: true }).waitFor();
  await shot('kb-settings.png');
  await panel.getByRole('button', { name: 'Back to chat' }).click();
  await panel.waitFor({ state: 'hidden' });

  // 5b. Appearance: sidebar Settings row, theme, language, font size, persistence.
  const footer = page.locator('.chat-sidebar__footer');
  const knowledgeButton = footer.getByRole('button', { name: 'Knowledge' });
  const footerDivider = footer.locator('.chat-sidebar__footer-divider');
  const settingsButton = footer.locator('.chat-sidebar__settings-btn');
  await settingsButton.waitFor();
  assert(
    (await settingsButton.innerText()).trim() === 'Settings',
    'sidebar settings entry must show a translated text label',
  );
  assert(
    (await settingsButton.locator('svg').count()) === 1,
    'sidebar settings entry must include an icon',
  );
  assert(
    (await footer.locator('.chat-mcp-btn').count()) === 6,
    'sidebar footer must contain five configuration entries plus Settings',
  );
  assert(
    (await footerDivider.count()) === 1,
    'Knowledge must be separated from Settings by a divider',
  );
  assert(
    (await page.locator('.chat-reasoning .select-shell__chevron').count()) === 1,
    'reasoning selector must use the styled select control',
  );
  const knowledgeBox = await knowledgeButton.boundingBox();
  const dividerBox = await footerDivider.boundingBox();
  const settingsBox = await settingsButton.boundingBox();
  assert(knowledgeBox && dividerBox && settingsBox, 'sidebar footer actions must be measurable');
  assert(
    knowledgeBox.y + knowledgeBox.height <= dividerBox.y,
    'the divider must sit below Knowledge',
  );
  assert(dividerBox.y + dividerBox.height <= settingsBox.y, 'Settings must sit below the divider');
  assert(
    (await page.locator('.settings-fab').count()) === 0 &&
      (await page.locator('.app-header select').count()) === 0,
    'workbench must not show a floating settings button or header language dropdown',
  );
  panel = await openAppearance();
  await panel.getByRole('heading', { name: 'Display & general' }).waitFor();
  await shot('appearance-settings.png');

  await panel.locator('.appearance-choice', { hasText: 'Light' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  await panel.getByRole('button', { name: 'General font size 20 px' }).click();
  await page.waitForFunction(() => getComputedStyle(document.documentElement).fontSize === '20px');
  const customSize = panel.getByLabel('Custom font size in pixels');
  await customSize.fill('18');
  await page.waitForFunction(() => getComputedStyle(document.documentElement).fontSize === '18px');
  await customSize.fill('99');
  await panel.getByRole('alert').waitFor();
  assert(
    (await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)) === '18px',
    'an invalid custom font size must not be applied',
  );
  await customSize.fill('18');
  await panel.getByRole('alert').waitFor({ state: 'hidden' });

  await panel.locator('.appearance-choice', { hasText: '简体中文' }).click();
  await panel.getByRole('heading', { name: '显示与通用设置' }).waitFor();
  assert(
    (await page.locator('html').getAttribute('lang')) === 'zh-CN',
    'language from the appearance settings must update html lang',
  );
  await panel.locator('.appearance-choice', { hasText: 'English' }).click();
  await panel.getByRole('heading', { name: 'Display & general' }).waitFor();
  assert(
    (await page.locator('html').getAttribute('lang')) === 'en-US',
    'language from the appearance settings must switch back to English',
  );
  await shot('appearance-settings-light.png');
  await closeAppearance(panel);
  await shot('chat-light.png');

  await page.reload({ waitUntil: 'networkidle' });
  await page.getByText("Hi, I'm LoomWork").waitFor();
  const persistedAppearance = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    fontSize: getComputedStyle(document.documentElement).fontSize,
    colorScheme: getComputedStyle(document.documentElement).colorScheme,
    themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
  }));
  assert(persistedAppearance.theme === 'light', 'light theme must persist across reload');
  assert(persistedAppearance.fontSize === '18px', 'custom font size must persist across reload');
  assert(persistedAppearance.colorScheme === 'light', 'light color scheme must persist');
  assert(persistedAppearance.themeColor === '#f4f6fb', 'theme-color meta must follow the theme');

  panel = await openAppearance();
  await panel.getByRole('heading', { name: 'Display & general' }).waitFor();
  assert(
    await panel.locator('.appearance-choice', { hasText: 'Light' }).locator('input').isChecked(),
    'persisted theme must be selected',
  );
  assert(
    (await panel.getByLabel('Custom font size in pixels').inputValue()) === '18',
    'persisted custom font size must be shown',
  );
  await panel.getByRole('button', { name: 'General font size 24 px' }).click();
  await page.waitForFunction(() => getComputedStyle(document.documentElement).fontSize === '24px');
  await closeAppearance(panel);
  await shot('chat-light-24.png');

  panel = await openAppearance();
  await panel.getByRole('heading', { name: 'Display & general' }).waitFor();
  await panel.locator('.appearance-choice', { hasText: 'Dark' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await panel.getByRole('button', { name: 'General font size 14 px' }).click();
  await page.waitForFunction(() => getComputedStyle(document.documentElement).fontSize === '14px');
  await closeAppearance(panel);

  // 6. Chat: welcome, real MCP approval, tool execution, final answer.
  await page.getByText("Hi, I'm LoomWork").waitFor();
  assert(
    (await page.locator('.chat-capability').count()) === 4,
    'the welcome page must explain the four core capabilities',
  );
  for (const capability of [
    'Chat with any OpenAI-compatible model',
    'Call MCP tools, with approval for key actions',
    'Turn existing APIs into tools with per-operation approval',
    'Load skills on demand; data stays local',
  ]) {
    await page.getByText(capability, { exact: true }).waitFor();
  }
  assert(
    (await page.locator('.chat-prompt-card').count()) === 3,
    'the welcome page must offer three suggested prompts',
  );
  await page.locator('.chat-prompt-section__title', { hasText: 'Suggested prompts' }).waitFor();
  const welcomeOverflow = await page.evaluate(() => {
    const messages = document.querySelector('.chat-messages');
    return {
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      messages: messages ? messages.scrollWidth - messages.clientWidth : 1,
    };
  });
  assert(
    welcomeOverflow.page <= 0 && welcomeOverflow.messages <= 0,
    'the welcome page must not overflow horizontally',
  );
  await shot('chat-welcome.png');
  const composer = page.locator('.chat-composer__textarea');
  await page.locator('.chat-prompt-card').first().click();
  await page.waitForFunction(() =>
    document
      .querySelector('.chat-composer__textarea')
      ?.value.includes('Turn the following meeting notes'),
  );
  assert(
    (await composer.inputValue()).endsWith('\n\n'),
    'a suggested prompt must leave space to add the user content',
  );
  assert(
    (await page.locator('.chat-message-user').count()) === 0,
    'using a suggested prompt must only fill the composer, not send it',
  );
  assert(
    await page.evaluate(
      () => document.activeElement?.classList.contains('chat-composer__textarea') === true,
    ),
    'using a suggested prompt must focus the composer',
  );
  await composer.fill('');
  await composer.fill('Please use the echo tool.');
  await page.getByRole('button', { name: 'Send message' }).click();
  await page.getByRole('dialog').getByRole('heading', { name: 'Allow this tool call?' }).waitFor();
  const stopBox = await page.locator('.chat-stop-btn').boundingBox();
  const sendBox = await page.locator('.chat-composer__send').boundingBox();
  assert(stopBox && sendBox, 'stop and send buttons must be visible while streaming');
  assert(
    Math.abs(stopBox.x + stopBox.width / 2 - (sendBox.x + sendBox.width / 2)) <= 1,
    'stop button must stay centered on the send button',
  );
  assert(
    Math.abs(stopBox.y + stopBox.height - (sendBox.y + sendBox.height)) <= 1,
    'stop button must align with the send button',
  );
  await shot('chat-approval.png');
  await page.getByRole('dialog').getByRole('button', { name: 'Approve and run' }).click();
  await page.getByText(/The echo tool replied:/).waitFor({ timeout: 20_000 });
  await page.getByText('HELLO FROM THE UI SMOKE TEST', { exact: true }).waitFor();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.locator('.chat-session-title', { hasText: 'Please use the echo tool.' }).waitFor();
  await shot('chat.png');

  // Verify light theme also applies to messages and tool output.
  panel = await openAppearance();
  await panel.getByRole('heading', { name: 'Display & general' }).waitFor();
  await panel.locator('.appearance-choice', { hasText: 'Light' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  await closeAppearance(panel);
  await shot('chat-light-messages.png');
  panel = await openAppearance();
  await panel.getByRole('heading', { name: 'Display & general' }).waitFor();
  await panel.locator('.appearance-choice', { hasText: 'Dark' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await closeAppearance(panel);

  // Reload resets the selected conversation; clicking the session restores it from local JSON.
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('.chat-session-main').first().waitFor();
  await page.locator('.chat-session-main').first().click();
  await page.getByText(/The echo tool replied:/).waitFor({ timeout: 15_000 });
  await page.getByText('HELLO FROM THE UI SMOKE TEST', { exact: true }).waitFor();

  // 7. Language switching via Settings and persistence.
  panel = await openAppearance();
  await panel.getByRole('heading', { name: 'Display & general' }).waitFor();
  await panel.locator('.appearance-choice', { hasText: '简体中文' }).click();
  await panel.getByRole('heading', { name: '显示与通用设置' }).waitFor();
  assert(
    (await page.locator('html').getAttribute('lang')) === 'zh-CN',
    'Settings language must update html lang',
  );
  await closeAppearance(panel);
  await page.getByRole('button', { name: '新对话' }).waitFor();
  await page.getByText(/The echo tool replied:/).waitFor();
  await shot('chat-zh.png');

  // 8. A fresh browser context without cookies or sign-in sees the same local data.
  const secondContext = await browser.newContext({
    viewport: { width: 1360, height: 860 },
    deviceScaleFactor: 1,
    locale: 'zh-CN',
  });
  try {
    const secondPage = await secondContext.newPage();
    await secondPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await secondPage.getByText('你好，我是 LoomWork').waitFor();
    assert(
      (await secondPage.locator('.login-overlay, .login-card').count()) === 0,
      'a new browser context must enter the local workspace directly',
    );
    await secondPage.locator('.chat-session-main').first().waitFor();
    await secondPage.locator('.chat-session-main').first().click();
    await secondPage.getByText(/The echo tool replied:/).waitFor();
    await secondPage.getByRole('button', { name: '新对话' }).waitFor();
  } finally {
    await secondContext.close();
  }

  // 9. Back to English via Settings, mobile viewport.
  panel = await openAppearance();
  await panel.getByRole('heading', { name: '显示与通用设置' }).waitFor();
  await panel.locator('.appearance-choice', { hasText: 'English' }).click();
  await panel.getByRole('heading', { name: 'Display & general' }).waitFor();
  await closeAppearance(panel);
  await page.getByRole('button', { name: 'New conversation' }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(450);
  await page.locator('.chat-composer__textarea').waitFor();
  await shot('chat-mobile.png');
  await page.locator('.chat-topbar .chat-menu-btn').click();
  await page.locator('.chat-sidebar.open').waitFor();
  await page.locator('.chat-sidebar__footer').getByRole('button', { name: 'Knowledge' }).click();
  panel = await expectSettingsPage('Knowledge');
  await panel.getByRole('heading', { name: 'Knowledge' }).waitFor();
  assert(
    !(await page
      .locator('.chat-sidebar')
      .evaluate((element) => element.classList.contains('open'))),
    'selecting a settings page must close the mobile navigation drawer',
  );
  assert(
    await panel.locator('.settings-page__menu-btn').isVisible(),
    'the settings page header must expose the sidebar toggle on mobile',
  );
  await shot('settings-mobile.png');
  await panel.getByRole('button', { name: 'Back to chat' }).click();
  await panel.waitFor({ state: 'hidden' });
  await page.locator('.chat-composer__textarea').waitFor();
  await page.setViewportSize({ width: 1360, height: 860 });

  // 11. Connector write via chat: approval preview, verified result, UI rollback.
  await page.getByRole('button', { name: 'New conversation' }).click();
  await page.locator('.chat-welcome').waitFor();
  await page.locator('.chat-composer__textarea').fill('Connector write test: rename item 1.');
  await page.getByRole('button', { name: 'Send message' }).click();
  const connectorApproval = page.getByRole('dialog');
  await connectorApproval.getByRole('heading', { name: 'Allow this tool call?' }).waitFor();
  await connectorApproval.getByText('Change preview', { exact: true }).waitFor();
  await connectorApproval.getByText('POST /items/{id}/update', { exact: true }).waitFor();
  await connectorApproval.getByText('Original title', { exact: true }).waitFor();
  await connectorApproval
    .getByText('Read-back verification via getitem', { exact: true })
    .waitFor();
  await connectorApproval
    .getByText('Fields verified after write: title', { exact: true })
    .waitFor();
  await connectorApproval.getByText(/Can be rolled back until/).waitFor();
  assert(
    fakeConnector.state.item.title === 'Original title',
    'the upstream item must not change before approval',
  );
  await shot('chat-connector-approval.png');
  await connectorApproval.getByRole('button', { name: 'Approve and run' }).click();
  await page.getByText('The connector update finished.').waitFor({ timeout: 20_000 });
  await connectorApproval.waitFor({ state: 'hidden' });
  assert(
    fakeConnector.state.item.title === 'Updated from UI smoke',
    'the approved connector write must update the upstream item',
  );

  await page
    .locator('.chat-sidebar__footer')
    .getByRole('button', { name: 'API connectors' })
    .click();
  panel = await expectSettingsPage('API connectors');
  const finalFirstTab = connectorTab('UI Connector Lab');
  const finalSecondTab = connectorTab('UI Connector Two');
  await finalFirstTab.click();
  await panel.getByText('Change audit (1)', { exact: true }).waitFor();
  await panel.getByText('Read-back verified', { exact: true }).waitFor();
  await panel.getByRole('button', { name: 'Roll back', exact: true }).waitFor();
  await panel.getByText('Read-back verified', { exact: true }).scrollIntoViewIfNeeded();
  await shot('connector-change.png');
  await finalSecondTab.click();
  await panel.getByText('Change audit (0)', { exact: true }).waitFor();
  assert(
    (await panel.getByText('Read-back verified', { exact: true }).count()) === 0,
    'the change audit must only show records for the active connector tab',
  );
  await finalFirstTab.click();
  await panel.getByText('Change audit (1)', { exact: true }).waitFor();
  await panel.getByRole('button', { name: 'Roll back', exact: true }).click();
  const rollbackDialog = page.getByRole('dialog', { name: 'Roll back this change?' });
  await rollbackDialog.getByText('Original title', { exact: true }).waitFor();
  await rollbackDialog.getByRole('button', { name: 'Roll back change' }).click();
  await page.getByText('Rollback completed and verified.', { exact: true }).waitFor();
  await panel.getByText('Rolled back', { exact: true }).waitFor();
  assert(
    fakeConnector.state.item.title === 'Original title',
    'the UI rollback must restore the upstream item',
  );
  await panel.getByText('Rolled back', { exact: true }).scrollIntoViewIfNeeded();
  await shot('connector-rolled-back.png');
  await panel.getByRole('button', { name: 'Back to chat' }).click();
  await panel.waitFor({ state: 'hidden' });

  // Switching pages from the sidebar replaces the right-side content in place.
  const finalSkillsButton = page
    .locator('.chat-sidebar__footer')
    .getByRole('button', { name: 'Skills' });
  await finalSkillsButton.click();
  panel = await expectSettingsPage('Skills');
  await panel.getByRole('heading', { name: 'Skills' }).waitFor();
  assert(
    (await finalSkillsButton.getAttribute('aria-current')) === 'page',
    'the newly selected settings page must become the active sidebar entry',
  );
  await panel.getByRole('button', { name: 'Back to chat' }).click();
  await panel.waitFor({ state: 'hidden' });

  // 12. Chinese screenshot tour for README.zh-CN.md. The application state
  // below is already seeded by the English flow above, so those screenshots
  // stay English while this tour produces the matching Chinese-language set.
  const openZhSettingsPage = async (label) => {
    await footer.getByRole('button', { name: label }).click();
    return expectSettingsPage(label);
  };
  const openAppearanceZh = async () => {
    await page.locator('.chat-sidebar__settings-btn').click();
    const appearance = await expectSettingsPage('显示与通用设置');
    await appearance.locator('.appearance-panel').waitFor();
    return appearance;
  };
  const backToChatZh = async () => {
    await panel.getByRole('button', { name: '返回对话', exact: true }).click();
    await panel.waitFor({ state: 'hidden' });
  };
  const startZhChat = async () => {
    await page.getByRole('button', { name: '新对话', exact: true }).click();
    await page.locator('.chat-welcome').waitFor();
    await page.getByText('你好，我是 LoomWork', { exact: true }).waitFor();
  };

  panel = await openAppearance();
  await panel.locator('.appearance-choice', { hasText: '简体中文' }).click();
  await panel.getByRole('heading', { name: '显示与通用设置' }).waitFor();
  assert(
    (await page.locator('html').getAttribute('lang')) === 'zh-CN',
    'the Chinese screenshot tour must switch the interface to zh-CN',
  );
  await shot('appearance-settings-zh.png');
  await closeAppearance(panel);

  const conversationListResponse = await fetch(`${baseUrl}/api/conversations`);
  const conversationList = await conversationListResponse.json();
  for (const conversation of conversationList.conversations ?? []) {
    const deleted = await fetch(`${baseUrl}/api/conversations/${conversation.id}`, {
      method: 'DELETE',
    });
    assert(deleted.ok, 'failed to clear English conversations before the Chinese screenshot set');
  }
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('.chat-welcome').waitFor();
  await page.getByText('你好，我是 LoomWork', { exact: true }).waitFor();

  await startZhChat();
  await shot('chat-welcome-zh.png');

  panel = await openZhSettingsPage('模型设置');
  await panel.locator('.api-key-saved__value').waitFor();
  await shot('model-settings-zh.png');
  await backToChatZh();

  panel = await openZhSettingsPage('MCP 服务');
  await panel.getByRole('heading', { name: 'MCP 服务' }).waitFor();
  const zhBuiltinRow = panel.getByTestId('builtin-mcp-row');
  await zhBuiltinRow.getByText('LoomWork 内置 MCP', { exact: true }).waitFor();
  await shot('mcp-settings-zh.png');
  await zhBuiltinRow.locator('.mcp-builtin__tools summary').click();
  await zhBuiltinRow.getByText('创建或修改文件', { exact: true }).waitFor();
  await shot('mcp-builtin-settings-zh.png');
  await backToChatZh();

  panel = await openZhSettingsPage('技能');
  await panel.getByRole('heading', { name: '技能' }).waitFor();
  await panel.getByText('还没有技能', { exact: true }).waitFor();
  await shot('skill-settings-zh.png');
  await backToChatZh();

  panel = await openZhSettingsPage('知识库');
  await panel.getByRole('heading', { name: '知识库' }).waitFor();
  await panel.getByText('开发中', { exact: true }).first().waitFor();
  await shot('kb-settings-zh.png');
  await backToChatZh();

  panel = await openZhSettingsPage('API 连接器');
  await panel.getByRole('heading', { name: 'API 连接器' }).waitFor();
  await panel.getByRole('tab').first().waitFor();
  await panel.locator('.connector-row').waitFor();
  await shot('connector-settings-zh.png');

  await panel.getByRole('button', { name: '新手引导', exact: true }).click();
  await panel.getByRole('heading', { name: 'API 连接器新手引导' }).waitFor();
  await panel.getByText('第 1 步，共 4 步', { exact: true }).waitFor();
  await shot('connector-guide-zh.png');
  for (const label of ['第 2 步，共 4 步', '第 3 步，共 4 步', '第 4 步，共 4 步']) {
    await panel.getByRole('button', { name: '下一步', exact: true }).click();
    await panel.getByText(label, { exact: true }).waitFor();
  }
  await shot('connector-guide-rollback-zh.png');
  await panel.getByRole('button', { name: '开始添加连接器', exact: true }).click();
  await panel.getByRole('heading', { name: '添加 API 连接器' }).waitFor();
  await panel.getByLabel('名称', { exact: true }).fill('中文示例连接器');
  await panel.getByLabel('描述（可选）').fill('中文界面展示');
  await panel.getByLabel('认证方式').selectOption('bearer');
  await panel.getByLabel('凭据').fill('zh-demo-token');
  await panel.locator('input[type=file]').setInputFiles(connectorSpecPath);
  await page.waitForFunction(
    (url) =>
      [...document.querySelectorAll('.settings-page input')].some(
        (element) => element.value === url,
      ),
    fakeConnectorBase,
  );
  await shot('connector-form-zh.png');

  await panel.getByRole('button', { name: 'AI 生成', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('heading', { name: '用 AI 生成 API 文档' }).waitFor();
  await dialog
    .locator('.api-generator__model')
    .getByText('ui-smoke-model', { exact: true })
    .waitFor();
  await dialog.locator('[data-testid=connector-ai-file-input]').setInputFiles([
    {
      name: '接口说明.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(
        '# 用户接口说明\n\nAI_GENERATE_API_SPEC_SMOKE\n\nPATCH /users/{userId} 更新用户邮箱和嵌套资料。\n',
      ),
    },
    {
      name: 'users.ts',
      mimeType: 'text/plain',
      buffer: Buffer.from('router.patch("/users/:userId", updateUser);\n'),
    },
  ]);
  await dialog.getByText('接口说明.md', { exact: true }).waitFor();
  await dialog
    .getByLabel('粘贴内容（可选）')
    .fill('PATCH /users/{userId} 支持 email 与 profile.preferences.newsletter。');
  await dialog.getByLabel('补充说明（可选）').fill('为每个字段写明用途。');
  await dialog.locator('.modal-body').evaluate((element) => element.scrollTo({ top: 0 }));
  await page.waitForTimeout(150);
  await shot('connector-ai-input-zh.png');
  await dialog.getByRole('button', { name: '开始分析并转换', exact: true }).click();
  await dialog.getByRole('heading', { name: '确认使用 AI 生成的 API 文档？' }).waitFor();
  await dialog.locator('.api-doc-fields').waitFor();
  await shot('connector-ai-review-zh.png');
  await dialog.getByRole('button', { name: '不使用', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await panel.getByRole('button', { name: '取消', exact: true }).click();
  await panel.getByRole('heading', { name: 'API 连接器' }).waitFor();

  await panel.locator('.connector-tab', { hasText: 'UI Connector Two' }).click();
  await panel.locator('.connector-row').getByText('UI Connector Two', { exact: true }).waitFor();
  await shot('connector-tabs-zh.png');
  await panel.locator('.connector-tab', { hasText: 'UI Connector Lab' }).click();
  await panel.locator('.connector-row').getByText('UI Connector Lab', { exact: true }).waitFor();

  await panel.locator('.connector-row .connector-doc__table').click();
  dialog = page.getByRole('dialog', { name: 'API 文档表格' });
  await dialog.waitFor();
  await dialog.locator('.api-doc-table').waitFor();
  await dialog
    .getByRole('button', { name: '展开 POST /items/{id}/update 的入参', exact: true })
    .click();
  await dialog.getByText('Item title shown in listings.', { exact: true }).waitFor();
  await shot('api-doc-table-zh.png');
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await backToChatZh();

  await page.getByRole('button', { name: '新对话', exact: true }).click();
  await page.locator('.chat-welcome').waitFor();
  await page.locator('.chat-composer__textarea').fill('请用 echo 工具检查连接，并返回结果。');
  await page.getByRole('button', { name: '发送消息' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('heading', { name: '允许执行这个工具吗？' }).waitFor();
  await shot('chat-approval-zh.png');
  await dialog.getByRole('button', { name: '批准并运行', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByText(/Echo 工具回复：/).waitFor({ timeout: 20_000 });
  await shot('chat-zh.png');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(450);
  await shot('chat-mobile-zh.png');
  await page.locator('.chat-topbar .chat-menu-btn').click();
  await page.locator('.chat-sidebar.open').waitFor();
  await page.locator('.chat-sidebar__footer').getByRole('button', { name: '知识库' }).click();
  panel = await expectSettingsPage('知识库');
  await panel.getByRole('heading', { name: '知识库' }).waitFor();
  await shot('settings-mobile-zh.png');
  await panel.getByRole('button', { name: '返回对话', exact: true }).click();
  await panel.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 1360, height: 860 });

  await page.getByRole('button', { name: '新对话', exact: true }).click();
  await page.locator('.chat-welcome').waitFor();
  await page
    .locator('.chat-composer__textarea')
    .fill('连接器写入测试：把条目 1 的标题改为“中文界面演示”。');
  await page.getByRole('button', { name: '发送消息' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('heading', { name: '允许执行这个工具吗？' }).waitFor();
  await dialog.getByText('变更预览', { exact: true }).waitFor();
  await dialog.getByText('Original title', { exact: true }).waitFor();
  await dialog.getByText('中文界面演示', { exact: true }).waitFor();
  await shot('chat-connector-approval-zh.png');
  await dialog.getByRole('button', { name: '批准并运行', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByText('连接器更新已完成。', { exact: true }).waitFor({ timeout: 20_000 });
  assert(
    fakeConnector.state.item.title === '中文界面演示',
    'the approved Chinese connector write must update the upstream item',
  );

  panel = await openZhSettingsPage('API 连接器');
  await panel.getByRole('heading', { name: 'API 连接器' }).waitFor();
  await panel.locator('.connector-tab', { hasText: 'UI Connector Lab' }).click();
  const zhChange = panel.locator('.connector-change').filter({ hasText: '中文界面演示' }).first();
  await zhChange.waitFor();
  await zhChange.getByText('回读验证通过', { exact: true }).waitFor();
  await zhChange.scrollIntoViewIfNeeded();
  await shot('connector-change-zh.png');
  await zhChange.getByRole('button', { name: '回档', exact: true }).click();
  const zhRollbackDialog = page.getByRole('dialog', { name: '要回档这次修改吗？' });
  await zhRollbackDialog.getByText('Original title', { exact: true }).waitFor();
  await zhRollbackDialog.getByRole('button', { name: '确认回档', exact: true }).click();
  await page.getByText('回档已完成并通过回读验证。', { exact: true }).waitFor();
  await zhChange.getByText('已回档', { exact: true }).waitFor();
  await zhChange.scrollIntoViewIfNeeded();
  await shot('connector-rolled-back-zh.png');
  assert(
    fakeConnector.state.item.title === 'Original title',
    'the Chinese UI rollback must restore the upstream item',
  );
  await backToChatZh();

  panel = await openAppearanceZh();
  await panel.locator('.appearance-choice', { hasText: '亮色' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  await shot('appearance-settings-light-zh.png');
  await closeAppearance(panel);
  await shot('chat-light-messages-zh.png');

  await startZhChat();
  await shot('chat-light-zh.png');
  panel = await openAppearanceZh();
  await panel.locator('.appearance-size-chip', { hasText: '24' }).click();
  await page.waitForFunction(() => getComputedStyle(document.documentElement).fontSize === '24px');
  await closeAppearance(panel);
  await shot('chat-light-24-zh.png');

  panel = await openAppearanceZh();
  await panel.locator('.appearance-choice', { hasText: '暗色' }).click();
  await panel.locator('.appearance-size-chip', { hasText: '14' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await page.waitForFunction(() => getComputedStyle(document.documentElement).fontSize === '14px');
  await closeAppearance(panel);

  assert(pageErrors.length === 0, `browser reported errors: ${pageErrors.join(' | ')}`);
  console.log(
    'UI smoke passed: direct local workspace, right-side settings pages, per-tool built-in MCP approvals, appearance, real MCP approval, one-time connector guide, AI API document generation with explicit use confirmation, nested API tables, connector tabs and scoped audits, persistence, i18n, shared local data, mobile.',
  );
  console.log(`Screenshots written to ${assetsDir}`);
} catch (error) {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  if (pageErrors.length > 0) console.error('Browser errors:', pageErrors);
  if (appLogs) console.error('App server logs:\n', appLogs.slice(-4_000));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => undefined);
  await new Promise((resolve) => fakeModel.close(resolve));
  await new Promise((resolve) => {
    fakeConnector.server.close(resolve);
    fakeConnector.server.closeAllConnections();
  });
  killAppTree();
  await sleep(300);
}
