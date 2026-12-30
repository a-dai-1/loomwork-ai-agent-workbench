import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { SECRET_MASK } from '../../src/shared/constants';
import type { McpServerView, McpTestResult } from '../../src/shared/types';
import { TestClient, loginDemo } from '../helpers/http';
import { createTestHarness } from '../helpers/test-app';

const FIXTURE = path.resolve('tests/fixtures/mcp-echo-server.mjs');
const ENV_SECRET = 'mcp-env-secret-value';

const cleanup: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanup.length > 0) {
    const fn = cleanup.pop();
    if (fn) await fn();
  }
});

async function setup(): Promise<{
  harness: Awaited<ReturnType<typeof createTestHarness>>;
  client: TestClient;
}> {
  const harness = await createTestHarness({ authMode: 'demo' });
  cleanup.push(harness.close);
  const client = new TestClient(harness.baseUrl);
  await loginDemo(client);
  return { harness, client };
}

function stdioPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: 'Echo Lab',
    description: 'Local echo test server',
    transport: 'stdio',
    command: process.execPath,
    args: [FIXTURE],
    env: { TEST_SECRET: ENV_SECRET },
    enabled: true,
    autoApprove: false,
    ...overrides,
  };
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function startStreamableHttpMcp(): Promise<{ url: string; close: () => Promise<void> }> {
  const httpServer = createServer((req, res) => {
    void (async () => {
      if (req.method !== 'POST' || req.url !== '/mcp') {
        sendJson(res, 405, { error: 'method not allowed' });
        return;
      }
      try {
        const body = JSON.parse(await readBody(req)) as Record<string, unknown>;
        const mcpServer = new McpServer({ name: 'http-test', version: '1.0.0' });
        mcpServer.registerTool(
          'http_echo',
          {
            description: 'Echo text plus a header value over Streamable HTTP.',
            inputSchema: { text: z.string() },
          },
          async ({ text }) => ({
            content: [
              {
                type: 'text',
                text: `HTTP:${text}:key=${String(req.headers['x-test-key'] ?? 'none')}`,
              },
            ],
          }),
        );
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        res.on('close', () => {
          void transport.close();
          void mcpServer.close();
        });
        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, body);
      } catch (error) {
        if (!res.headersSent) sendJson(res, 500, { error: String(error) });
        else res.end();
      }
    })();
  });
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const address = httpServer.address();
  if (!address || typeof address === 'string') throw new Error('HTTP MCP server failed to listen');
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    close: async () => {
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
        httpServer.closeAllConnections();
      });
    },
  };
}

async function startSseMcp(): Promise<{ url: string; close: () => Promise<void> }> {
  const transports = new Map<string, SSEServerTransport>();
  const httpServer = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/sse') {
        const transport = new SSEServerTransport('/messages', res);
        transports.set(transport.sessionId, transport);
        const mcpServer = new McpServer({ name: 'sse-test', version: '1.0.0' });
        mcpServer.registerTool(
          'sse_echo',
          {
            description: 'Echo text over the legacy SSE transport.',
            inputSchema: { text: z.string() },
          },
          async ({ text }) => ({
            content: [{ type: 'text', text: `SSE:${text}` }],
          }),
        );
        transport.onclose = () => {
          transports.delete(transport.sessionId);
        };
        await mcpServer.connect(transport);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/messages') {
        const sessionId = url.searchParams.get('sessionId') ?? '';
        const transport = transports.get(sessionId);
        if (!transport) {
          sendJson(res, 404, { error: 'session not found' });
          return;
        }
        try {
          const body = JSON.parse(await readBody(req)) as Record<string, unknown>;
          await transport.handlePostMessage(req, res, body);
        } catch (error) {
          if (!res.headersSent) sendJson(res, 500, { error: String(error) });
          else res.end();
        }
        return;
      }
      sendJson(res, 405, { error: 'method not allowed' });
    })();
  });
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const address = httpServer.address();
  if (!address || typeof address === 'string') throw new Error('SSE MCP server failed to listen');
  return {
    url: `http://127.0.0.1:${address.port}/sse`,
    close: async () => {
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
        httpServer.closeAllConnections();
      });
    },
  };
}

describe('MCP server management', () => {
  it('connects a real stdio MCP server, discovers tools, masks secrets, and preserves them on edit', async () => {
    const { harness, client } = await setup();
    const created = await client.post<{ server: McpServerView }>('/api/mcp', stdioPayload());
    expect(created.status).toBe(201);
    expect(created.text).not.toContain(ENV_SECRET);
    const server = created.data.server;
    expect(server.connected).toBe(true);
    expect(server.error).toBeNull();
    expect(server.tools.map((tool) => tool.name).sort()).toEqual(['count_words', 'echo']);
    expect(server.tools.find((tool) => tool.name === 'echo')?.description).toContain('Echo text');
    expect(server.env).toEqual({ TEST_SECRET: SECRET_MASK });
    expect(server.autoApprove).toBe(false);

    const savedFile = await readFile(
      path.join(harness.dataDir, 'users', 'demo-alex', 'mcp-servers.json'),
      'utf8',
    );
    expect(savedFile).toContain(ENV_SECRET);

    const tested = await client.post<McpTestResult>('/api/mcp/test', {
      ...stdioPayload(),
      id: server.id,
    });
    expect(tested.status).toBe(200);
    expect(tested.data.connected).toBe(true);
    expect(tested.data.tools).toHaveLength(2);
    expect(tested.text).not.toContain(ENV_SECRET);

    const updated = await client.put<{ server: McpServerView }>(`/api/mcp/${server.id}`, {
      name: 'Echo Lab',
      description: 'Edited description',
      transport: 'stdio',
      command: process.execPath,
      args: [FIXTURE],
      env: { TEST_SECRET: SECRET_MASK, EXTRA_FLAG: 'enabled' },
      enabled: true,
      autoApprove: false,
    });
    expect(updated.status).toBe(200);
    expect(updated.text).not.toContain(ENV_SECRET);
    expect(updated.data.server.env).toEqual({
      TEST_SECRET: SECRET_MASK,
      EXTRA_FLAG: SECRET_MASK,
    });
    expect(updated.data.server.connected).toBe(true);
    expect(updated.data.server.description).toBe('Edited description');
    const fileAfterEdit = await readFile(
      path.join(harness.dataDir, 'users', 'demo-alex', 'mcp-servers.json'),
      'utf8',
    );
    expect(fileAfterEdit).toContain(ENV_SECRET);
    expect(fileAfterEdit).toContain('EXTRA_FLAG');

    const list = await client.get<{ servers: McpServerView[] }>('/api/mcp');
    expect(list.status).toBe(200);
    expect(list.data.servers).toHaveLength(1);
    expect(list.text).not.toContain(ENV_SECRET);

    const patchedAuto = await client.patch<{ server: McpServerView }>(`/api/mcp/${server.id}`, {
      autoApprove: true,
    });
    expect(patchedAuto.status).toBe(200);
    expect(patchedAuto.data.server.autoApprove).toBe(true);
    expect(patchedAuto.data.server.connected).toBe(true);

    const disabled = await client.patch<{ server: McpServerView }>(`/api/mcp/${server.id}`, {
      enabled: false,
    });
    expect(disabled.status).toBe(200);
    expect(disabled.data.server.enabled).toBe(false);
    expect(disabled.data.server.connected).toBe(false);
    const reconnectDisabled = await client.post<{ error: { code: string } }>(
      `/api/mcp/${server.id}/reconnect`,
    );
    expect(reconnectDisabled.status).toBe(409);
    expect(reconnectDisabled.data.error.code).toBe('MCP_SERVER_DISABLED');

    const enabled = await client.patch<{ server: McpServerView }>(`/api/mcp/${server.id}`, {
      enabled: true,
    });
    expect(enabled.status).toBe(200);
    expect(enabled.data.server.connected).toBe(true);
    expect(enabled.data.server.tools).toHaveLength(2);

    const reconnected = await client.post<{ server: McpServerView }>(
      `/api/mcp/${server.id}/reconnect`,
    );
    expect(reconnected.status).toBe(200);
    expect(reconnected.data.server.connected).toBe(true);

    expect((await client.delete(`/api/mcp/${server.id}`)).status).toBe(204);
    expect((await client.get<{ servers: McpServerView[] }>('/api/mcp')).data.servers).toEqual([]);
    const deleted = await client.patch<{ error: { code: string } }>(`/api/mcp/${server.id}`, {
      enabled: true,
    });
    expect(deleted.status).toBe(404);
    expect(deleted.data.error.code).toBe('MCP_NOT_FOUND');
  });

  it('reports connection failures without breaking the app and does not persist tests', async () => {
    const { client } = await setup();
    const failed = await client.post<{ server: McpServerView }>(
      '/api/mcp',
      stdioPayload({ command: 'loomwork-command-that-does-not-exist-xyz', env: {} }),
    );
    expect(failed.status).toBe(201);
    expect(failed.data.server.connected).toBe(false);
    expect(failed.data.server.error).toBeTruthy();
    expect(failed.data.server.tools).toEqual([]);
    expect((await client.get('/api/health')).status).toBe(200);

    const tested = await client.post<McpTestResult>('/api/mcp/test', {
      name: 'Throwaway',
      transport: 'stdio',
      command: 'loomwork-command-that-does-not-exist-xyz',
      enabled: true,
    });
    expect(tested.status).toBe(200);
    expect(tested.data.connected).toBe(false);
    expect(tested.data.error).toBeTruthy();
    expect((await client.get<{ servers: McpServerView[] }>('/api/mcp')).data.servers).toHaveLength(
      1,
    );
  });

  it('validates transports, secrets, names, and cross-user access', async () => {
    const { harness, client } = await setup();
    const missingCommand = await client.post('/api/mcp', {
      name: 'No Command',
      transport: 'stdio',
      enabled: true,
    });
    expect(missingCommand.status).toBe(400);
    const invalidUrl = await client.post('/api/mcp', {
      name: 'Bad URL',
      transport: 'streamable-http',
      url: 'ftp://example.test/mcp',
    });
    expect(invalidUrl.status).toBe(400);
    const badEnvKey = await client.post('/api/mcp', stdioPayload({ env: { 'BAD-KEY': 'value' } }));
    expect(badEnvKey.status).toBe(400);
    const newMaskedSecret = await client.post(
      '/api/mcp',
      stdioPayload({ env: { NEW_SECRET: SECRET_MASK } }),
    );
    expect(newMaskedSecret.status).toBe(400);
    const badHeader = await client.post('/api/mcp', {
      name: 'Bad Header',
      transport: 'sse',
      url: 'https://example.test/sse',
      headers: { 'X-Test': 'line1\nline2' },
    });
    expect(badHeader.status).toBe(400);

    const created = await client.post<{ server: McpServerView }>('/api/mcp', stdioPayload());
    expect(created.status).toBe(201);
    const duplicate = await client.post<{ error: { code: string } }>(
      '/api/mcp',
      stdioPayload({ name: '  echo lab ' }),
    );
    expect(duplicate.status).toBe(409);
    expect(duplicate.data.error.code).toBe('MCP_NAME_TAKEN');

    const other = new TestClient(harness.baseUrl);
    await loginDemo(other, 'maya');
    const otherList = await other.get<{ servers: McpServerView[] }>('/api/mcp');
    expect(otherList.data.servers).toEqual([]);
    const otherDelete = await other.delete<{ error: { code: string } }>(
      `/api/mcp/${created.data.server.id}`,
    );
    expect(otherDelete.status).toBe(404);
    expect(otherDelete.data.error.code).toBe('MCP_NOT_FOUND');
    const otherView = await client.get<{ servers: McpServerView[] }>('/api/mcp');
    expect(otherView.data.servers).toHaveLength(1);
    expect(otherView.data.servers[0].connected).toBe(true);
  });

  it('connects a Streamable HTTP MCP server and masks request headers', async () => {
    const { client } = await setup();
    const httpMcp = await startStreamableHttpMcp();
    cleanup.push(httpMcp.close);
    const HEADER_SECRET = 'header-secret-value-123';
    const created = await client.post<{ server: McpServerView }>('/api/mcp', {
      name: 'HTTP Lab',
      transport: 'streamable-http',
      url: httpMcp.url,
      headers: { 'X-Test-Key': HEADER_SECRET },
      enabled: true,
      autoApprove: false,
    });
    expect(created.status).toBe(201);
    expect(created.text).not.toContain(HEADER_SECRET);
    expect(created.data.server.connected).toBe(true);
    expect(created.data.server.tools.map((tool) => tool.name)).toEqual(['http_echo']);
    expect(created.data.server.headers).toEqual({ 'X-Test-Key': SECRET_MASK });

    const tested = await client.post<McpTestResult>('/api/mcp/test', {
      id: created.data.server.id,
      name: 'HTTP Lab',
      transport: 'streamable-http',
      url: httpMcp.url,
      enabled: true,
    });
    expect(tested.status).toBe(200);
    expect(tested.data.connected).toBe(true);
    expect(tested.data.tools).toHaveLength(1);
    expect(tested.text).not.toContain(HEADER_SECRET);

    expect((await client.delete(`/api/mcp/${created.data.server.id}`)).status).toBe(204);
  });

  it('connects a legacy SSE MCP server', async () => {
    const { client } = await setup();
    const sseMcp = await startSseMcp();
    cleanup.push(sseMcp.close);
    const created = await client.post<{ server: McpServerView }>('/api/mcp', {
      name: 'SSE Lab',
      transport: 'sse',
      url: sseMcp.url,
      enabled: true,
      autoApprove: false,
    });
    expect(created.status).toBe(201);
    expect(created.data.server.connected).toBe(true);
    expect(created.data.server.tools.map((tool) => tool.name)).toEqual(['sse_echo']);
    expect((await client.delete(`/api/mcp/${created.data.server.id}`)).status).toBe(204);
  });
});
