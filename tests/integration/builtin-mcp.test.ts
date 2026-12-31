import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BUILTIN_MCP_ID, BUILTIN_MCP_TOOL_PREFIX } from '../../src/server/builtin-mcp/types';
import { McpManager } from '../../src/server/mcp/manager';
import type { LocalWorkspace } from '../../src/server/workspace';
import type { ConnectorView } from '../../src/shared/connectors';
import type { ChatStreamEvent, McpServerView, Skill } from '../../src/shared/types';
import { FAKE_API_TOKENS, FakeConnectorApi, fakeItemsSpec } from '../helpers/fake-connector-api';
import { FakeOpenAI, textSseReply, toolCallsSseReply } from '../helpers/fake-openai';
import { TestClient, streamChatAs } from '../helpers/http';
import { createTestHarness, type TestHarness } from '../helpers/test-app';

const cleanup: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanup.length > 0) {
    const fn = cleanup.pop();
    if (fn) await fn();
  }
});

const BUILTIN_TOOL_NAMES = [
  'files_list',
  'files_read',
  'files_write',
  'files_delete',
  'http_request',
  'connectors_list',
  'connectors_changes',
  'connectors_create',
  'connectors_update',
  'connectors_set_enabled',
  'connectors_set_capability_enabled',
  'skills_list',
  'skills_get',
  'skills_create',
  'skills_update',
  'skills_set_enabled',
  'skills_delete',
];

const BUILTIN_READ_ONLY_TOOL_NAMES = [
  'files_list',
  'files_read',
  'connectors_list',
  'connectors_changes',
  'skills_list',
  'skills_get',
];

interface ToolResult {
  content: string;
  isError: boolean;
}

interface CompactCapability {
  id: string;
  name: string;
  title: string;
  method: string;
  path: string;
  readOnly: boolean;
  enabled: boolean;
  requiresApproval: boolean;
}

interface CompactConnector {
  id: string;
  name: string;
  description: string;
  baseUrl: string;
  authType: string;
  hasCredential: boolean;
  enabled: boolean;
  capabilities: CompactCapability[];
}

function tool(name: string): string {
  return `${BUILTIN_MCP_TOOL_PREFIX}${name}`;
}

function parseTool<T>(result: ToolResult): T & { ok: boolean } {
  return JSON.parse(result.content) as T & { ok: boolean };
}

function workspacePath(harness: TestHarness, ...segments: string[]): string {
  return path.join(harness.dataDir, 'workspace', 'workspace', ...segments);
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function contextFor(harness: TestHarness): LocalWorkspace {
  return harness.instance.services.workspace;
}

async function setupBase(): Promise<{
  harness: TestHarness;
  client: TestClient;
  context: LocalWorkspace;
}> {
  const harness = await createTestHarness();
  cleanup.push(harness.close);
  const client = new TestClient(harness.baseUrl);
  const context = contextFor(harness);
  return { harness, client, context };
}

async function setupAgent(): Promise<{
  fake: FakeOpenAI;
  harness: TestHarness;
  client: TestClient;
  context: LocalWorkspace;
}> {
  const fake = await new FakeOpenAI().start();
  cleanup.push(() => fake.close());
  const base = await setupBase();
  const provider = await base.client.post('/api/providers', {
    name: 'Built-in MCP Model',
    baseUrl: fake.baseUrl,
    apiKey: 'sk-builtin-test-key',
    models: ['builtin-model'],
    defaultModel: 'builtin-model',
  });
  if (provider.status !== 201) throw new Error('Failed to create the test provider.');
  return { ...base, fake };
}

function doneEvent(events: ChatStreamEvent[]): Extract<ChatStreamEvent, { type: 'done' }> {
  const done = events.find(
    (event): event is Extract<ChatStreamEvent, { type: 'done' }> => event.type === 'done',
  );
  if (!done) throw new Error('Expected a done event.');
  return done;
}

describe('Built-in MCP', () => {
  it('exposes a fixed server and sandboxes file CRUD to the local workspace', async () => {
    const { harness, client, context } = await setupBase();
    const list = await client.get<{ servers: McpServerView[]; builtin: McpServerView | null }>(
      '/api/mcp',
    );
    expect(list.status).toBe(200);
    expect(list.data.servers).toEqual([]);
    expect(list.data.builtin).toMatchObject({
      id: BUILTIN_MCP_ID,
      name: 'LoomWork Built-in',
      transport: 'builtin',
      enabled: true,
      autoApprove: false,
      connected: true,
      builtin: true,
    });
    expect(list.data.builtin?.tools.map((item) => item.name).sort()).toEqual(
      [...BUILTIN_TOOL_NAMES].sort(),
    );
    for (const info of list.data.builtin?.tools ?? []) {
      expect(info.requiresApproval, info.name).toBe(
        !BUILTIN_READ_ONLY_TOOL_NAMES.includes(info.name),
      );
    }
    expect(list.data.builtin?.localPath).toBe(workspacePath(harness));
    await expect(
      context.mcp.patch(BUILTIN_MCP_ID, { enabled: false, autoApprove: true }),
    ).rejects.toMatchObject({ code: 'MCP_NOT_FOUND' });
    await expect(context.mcp.remove(BUILTIN_MCP_ID)).rejects.toMatchObject({
      code: 'MCP_NOT_FOUND',
    });

    const created = await context.mcp.callTool(tool('files_write'), {
      path: 'notes/hello.txt',
      content: 'abcdefghij',
    });
    expect(created.isError).toBe(false);
    expect(JSON.parse(created.content)).toMatchObject({ ok: true, created: true, bytes: 10 });
    expect(await readFile(workspacePath(harness, 'notes', 'hello.txt'), 'utf8')).toBe('abcdefghij');

    const protectedWrite = await context.mcp.callTool(tool('files_write'), {
      path: 'notes/hello.txt',
      content: 'replace me',
    });
    expect(protectedWrite.isError).toBe(true);
    expect(protectedWrite.content).toContain('already exists');

    const overwritten = await context.mcp.callTool(tool('files_write'), {
      path: 'notes/hello.txt',
      content: 'Hello world\nsecond line',
      overwrite: true,
    });
    expect(overwritten.isError).toBe(false);
    expect(JSON.parse(overwritten.content)).toMatchObject({ ok: true, created: false });
    expect(await readFile(workspacePath(harness, 'notes', 'hello.txt'), 'utf8')).toBe(
      'Hello world\nsecond line',
    );

    const page = await context.mcp.callTool(tool('files_read'), {
      path: 'notes/hello.txt',
      offset: 1,
      limit: 5,
    });
    expect(page.isError).toBe(false);
    expect(page.content).toContain('ello ');
    expect(page.content).toContain('Next offset: 6');

    const listed = await context.mcp.callTool(tool('files_list'), { recursive: true });
    expect(listed.isError).toBe(false);
    const listing = JSON.parse(listed.content) as {
      entries: Array<{ path: string; type: string }>;
    };
    expect(listing.entries).toContainEqual(
      expect.objectContaining({ path: 'notes/hello.txt', type: 'file' }),
    );

    const escape = await context.mcp.callTool(tool('files_write'), {
      path: '../escaped.txt',
      content: 'must not escape',
    });
    expect(escape.isError).toBe(true);
    expect(escape.content).toContain('outside the workspace');
    expect(await exists(path.join(harness.dataDir, 'workspace', 'escaped.txt'))).toBe(false);

    const absolute = await context.mcp.callTool(tool('files_write'), {
      path: workspacePath(harness, 'absolute.txt'),
      content: 'must not be absolute',
    });
    expect(absolute.isError).toBe(true);
    expect(absolute.content).toContain('Only relative paths');

    const refusedDelete = await context.mcp.callTool(tool('files_delete'), { path: 'notes' });
    expect(refusedDelete.isError).toBe(true);
    expect(refusedDelete.content).toContain('not empty');
    const deleted = await context.mcp.callTool(tool('files_delete'), {
      path: 'notes',
      recursive: true,
    });
    expect(deleted.isError).toBe(false);
    expect(await exists(workspacePath(harness, 'notes', 'hello.txt'))).toBe(false);
    const missing = await context.mcp.callTool(tool('files_read'), { path: 'notes/hello.txt' });
    expect(missing.isError).toBe(true);
    expect(missing.content).toContain('Path not found');

    const exported = await context.mcp.exportTools();
    const builtinMeta = exported.meta[tool('connectors_create')];
    expect(builtinMeta).toMatchObject({
      serverId: BUILTIN_MCP_ID,
      builtin: true,
      autoApprove: false,
    });
    expect(typeof builtinMeta.redactArguments).toBe('function');
    expect(exported.meta[tool('files_list')]?.autoApprove).toBe(true);
    expect(exported.meta[tool('files_write')]?.autoApprove).toBe(false);
  });

  it('persists per-tool approval choices without making the built-in server editable', async () => {
    const { harness, client, context } = await setupBase();
    const initial = await client.get<{ servers: McpServerView[]; builtin: McpServerView | null }>(
      '/api/mcp',
    );
    expect(initial.status).toBe(200);
    expect(initial.data.servers).toEqual([]);
    expect(
      initial.data.builtin?.tools.find((info) => info.name === 'files_list')?.requiresApproval,
    ).toBe(false);
    expect(
      initial.data.builtin?.tools.find((info) => info.name === 'files_write')?.requiresApproval,
    ).toBe(true);

    const requireRead = await client.patch<{ builtin: McpServerView }>(
      '/api/mcp/builtin/tools/files_list',
      { requiresApproval: true },
    );
    expect(requireRead.status).toBe(200);
    expect(requireRead.data.builtin.autoApprove).toBe(false);
    expect(
      requireRead.data.builtin.tools.find((info) => info.name === 'files_list')?.requiresApproval,
    ).toBe(true);
    expect(requireRead.data.builtin.tools).toHaveLength(BUILTIN_TOOL_NAMES.length);

    const allowWrite = await client.patch<{ builtin: McpServerView }>(
      '/api/mcp/builtin/tools/files_write',
      { requiresApproval: false },
    );
    expect(allowWrite.status).toBe(200);
    expect(
      allowWrite.data.builtin.tools.find((info) => info.name === 'files_write')?.requiresApproval,
    ).toBe(false);

    const exported = await context.mcp.exportTools();
    expect(exported.meta[tool('files_list')]?.autoApprove).toBe(false);
    expect(exported.meta[tool('files_write')]?.autoApprove).toBe(true);
    expect(exported.meta[tool('connectors_list')]?.autoApprove).toBe(true);
    expect(exported.meta[tool('files_delete')]?.autoApprove).toBe(false);

    const stored = JSON.parse(
      await readFile(path.join(harness.dataDir, 'workspace', 'mcp-servers.json'), 'utf8'),
    ) as {
      servers: unknown[];
      builtinToolApprovals: Record<string, boolean>;
    };
    expect(stored.servers).toEqual([]);
    expect(stored.builtinToolApprovals).toEqual({
      files_list: true,
      files_write: false,
    });

    const reloaded = new McpManager(context.root, context.builtinMcp);
    cleanup.push(() => reloaded.shutdown());
    await reloaded.list();
    expect(
      reloaded.builtinView()?.tools.find((info) => info.name === 'files_list')?.requiresApproval,
    ).toBe(true);
    expect(
      reloaded.builtinView()?.tools.find((info) => info.name === 'files_write')?.requiresApproval,
    ).toBe(false);

    const unknown = await client.patch<{ error: { code: string } }>(
      '/api/mcp/builtin/tools/not_a_tool',
      {
        requiresApproval: true,
      },
    );
    expect(unknown.status).toBe(404);
    expect(unknown.data.error.code).toBe('MCP_NOT_FOUND');
    const invalid = await client.patch<{ error: { code: string } }>(
      '/api/mcp/builtin/tools/files_read',
      {
        requiresApproval: 'yes',
      },
    );
    expect(invalid.status).toBe(400);
    expect(invalid.data.error.code).toBe('VALIDATION_ERROR');
    await expect(
      context.mcp.patch(BUILTIN_MCP_ID, { enabled: false, autoApprove: true }),
    ).rejects.toMatchObject({ code: 'MCP_NOT_FOUND' });
  });

  it('performs bounded HTTP requests without automatic redirects and rejects unsafe targets', async () => {
    const { context } = await setupBase();
    const upstream = await new FakeConnectorApi().start();
    cleanup.push(() => upstream.close());
    const auth = { Authorization: `Bearer ${FAKE_API_TOKENS.BEARER_TOKEN}` };

    const exported = await context.mcp.exportTools();
    const meta = exported.meta[tool('http_request')];
    if (!meta?.redactArguments) throw new Error('Missing HTTP redaction hook.');
    const redacted = meta.redactArguments({
      method: 'POST',
      url: `${upstream.baseUrl}/items?token=top-secret&q=visible`,
      headers: { Authorization: 'Bearer abc123', 'X-Trace': 'keep-me' },
      json: { password: 'pw', nested: { apiKey: 'key', keep: 'visible' } },
    });
    expect(redacted.headers).toMatchObject({
      Authorization: '***',
      'X-Trace': 'keep-me',
    });
    const redactedUrl = new URL(String(redacted.url));
    expect(redactedUrl.searchParams.get('token')).toBe('***');
    expect(redactedUrl.searchParams.get('q')).toBe('visible');
    expect(redacted.json).toMatchObject({
      password: '***',
      nested: { apiKey: '***', keep: 'visible' },
    });

    const get = await context.mcp.callTool(tool('http_request'), {
      method: 'GET',
      url: `${upstream.baseUrl}/items`,
      headers: auth,
    });
    expect(get.isError).toBe(false);
    const getResult = JSON.parse(get.content) as {
      ok: boolean;
      status: number;
      body: { success: boolean; data: { total: number } };
    };
    expect(getResult).toMatchObject({ ok: true, status: 200 });
    expect(getResult.body.success).toBe(true);
    expect(getResult.body.data.total).toBe(2);

    const post = await context.mcp.callTool(tool('http_request'), {
      method: 'POST',
      url: `${upstream.baseUrl}/items/1/update`,
      headers: auth,
      json: { title: 'HTTP tool title' },
    });
    expect(post.isError).toBe(false);
    expect(JSON.parse(post.content)).toMatchObject({ ok: true, status: 200 });
    expect(upstream.items.get(1)?.title).toBe('HTTP tool title');
    expect(
      upstream.calls.find((call) => call.method === 'POST' && call.path === '/items/1/update')
        ?.body,
    ).toEqual({ title: 'HTTP tool title' });

    const redirect = await context.mcp.callTool(tool('http_request'), {
      url: `${upstream.baseUrl}/redirect`,
    });
    expect(redirect.isError).toBe(false);
    expect(JSON.parse(redirect.content)).toMatchObject({
      ok: false,
      status: 302,
      location: 'http://169.254.169.254/latest/meta-data/',
    });

    const missing = await context.mcp.callTool(tool('http_request'), {
      url: `${upstream.baseUrl}/missing`,
    });
    expect(missing.isError).toBe(false);
    expect(JSON.parse(missing.content)).toMatchObject({ ok: false, status: 404 });

    const unsafeInputs = [
      { url: 'http://169.254.169.254/latest/meta-data/' },
      { url: 'http://100.100.100.200/' },
      { url: 'file:///etc/passwd' },
      { url: 'http://user:pass@127.0.0.1/' },
      { url: `${upstream.baseUrl}/items`, method: 'GET', body: 'not allowed' },
      { url: `${upstream.baseUrl}/items`, headers: { 'X-Bad': 'line1\r\nline2' } },
      { url: 'http://metadata.google.internal/' },
    ];
    for (const input of unsafeInputs) {
      const result = await context.mcp.callTool(tool('http_request'), input);
      expect(result.isError).toBe(true);
    }
  });

  it('creates, updates, toggles, inspects, and lists changes for API connectors', async () => {
    const { client, context } = await setupBase();
    const upstream = await new FakeConnectorApi().start();
    cleanup.push(() => upstream.close());
    const secret = FAKE_API_TOKENS.BEARER_TOKEN;

    const specWrite = await context.mcp.callTool(tool('files_write'), {
      path: 'specs/items.json',
      content: fakeItemsSpec(upstream.baseUrl),
    });
    expect(specWrite.isError).toBe(false);

    const create = await context.mcp.callTool(tool('connectors_create'), {
      name: 'Builtin Connector',
      description: 'Created by the built-in MCP test',
      baseUrl: upstream.baseUrl,
      authType: 'bearer',
      credential: secret,
      specPath: 'specs/items.json',
      enabled: true,
    });
    expect(create.isError).toBe(false);
    expect(create.content).not.toContain(secret);
    const created = parseTool<{ connector: CompactConnector }>(create).connector;
    expect(created).toMatchObject({
      name: 'Builtin Connector',
      description: 'Created by the built-in MCP test',
      baseUrl: upstream.baseUrl,
      authType: 'bearer',
      hasCredential: true,
      enabled: true,
    });
    expect(created.capabilities).toHaveLength(3);
    expect(created.capabilities.every((item) => item.enabled)).toBe(true);
    const writeCapability = created.capabilities.find((item) => !item.readOnly);
    if (!writeCapability) throw new Error('Missing write capability.');
    expect(writeCapability.requiresApproval).toBe(true);
    const readCapability = created.capabilities.find((item) => item.readOnly);
    if (!readCapability) throw new Error('Missing read capability.');
    expect(readCapability.requiresApproval).toBe(false);

    const listed = await context.mcp.callTool(tool('connectors_list'), {});
    expect(listed.isError).toBe(false);
    expect(listed.content).not.toContain(secret);
    const connectorList = parseTool<{ connectors: CompactConnector[] }>(listed);
    expect(connectorList.connectors).toHaveLength(1);
    expect(connectorList.connectors[0].capabilities.some((item) => item.enabled)).toBe(true);

    const isolated = await context.mcp.callTool(tool('connectors_list'), {
      connectorId: created.id,
    });
    expect(isolated.isError).toBe(false);
    expect(parseTool<{ connectors: CompactConnector[] }>(isolated).connectors).toHaveLength(1);

    const enable = await context.mcp.callTool(tool('connectors_set_capability_enabled'), {
      connectorId: created.id,
      capabilityId: writeCapability.id,
      enabled: true,
    });
    expect(enable.isError).toBe(false);
    const enabled = parseTool<{ connector: CompactConnector }>(enable).connector;
    expect(enabled.capabilities.find((item) => item.id === writeCapability.id)?.enabled).toBe(true);

    const approvalBypass = await context.mcp.callTool(tool('connectors_set_capability_enabled'), {
      connectorId: created.id,
      capabilityId: writeCapability.id,
      enabled: true,
      requiresApproval: false,
    });
    expect(approvalBypass.isError).toBe(true);
    const afterBypass = await context.mcp.callTool(tool('connectors_list'), {
      connectorId: created.id,
    });
    expect(
      parseTool<{ connectors: CompactConnector[] }>(afterBypass).connectors[0].capabilities.find(
        (item) => item.id === writeCapability.id,
      )?.requiresApproval,
    ).toBe(true);

    const updated = await context.mcp.callTool(tool('connectors_update'), {
      id: created.id,
      description: 'Updated through the built-in MCP',
    });
    expect(updated.isError).toBe(false);
    expect(parseTool<{ connector: CompactConnector }>(updated).connector.description).toBe(
      'Updated through the built-in MCP',
    );

    const disabled = await context.mcp.callTool(tool('connectors_set_enabled'), {
      id: created.id,
      enabled: false,
    });
    expect(disabled.isError).toBe(false);
    expect(parseTool<{ connector: CompactConnector }>(disabled).connector.enabled).toBe(false);
    const reenabled = await context.mcp.callTool(tool('connectors_set_enabled'), {
      id: created.id,
      enabled: true,
    });
    expect(parseTool<{ connector: CompactConnector }>(reenabled).connector.enabled).toBe(true);

    const before = await context.mcp.callTool(tool('connectors_changes'), {
      connectorId: created.id,
    });
    expect(parseTool<{ changes: unknown[] }>(before).changes).toEqual([]);

    const prepared = await context.connectorService.prepareAction(created.id, writeCapability.id, {
      id: 1,
      title: 'Built-in change',
    });
    const committed = await context.connectorService.commitPrepared(
      prepared,
      { id: 'test-operator', name: 'Test Operator', source: 'ui' },
      { approved: true },
    );
    expect(committed.isError).toBe(false);
    expect(upstream.items.get(1)?.title).toBe('Built-in change');

    const changes = await context.mcp.callTool(tool('connectors_changes'), {
      connectorId: created.id,
    });
    expect(changes.isError).toBe(false);
    expect(changes.content).not.toContain(secret);
    const changeList = parseTool<{
      changes: Array<{ connectorId: string; status: string; verification: { status: string } }>;
    }>(changes);
    expect(changeList.changes).toHaveLength(1);
    expect(changeList.changes[0]).toMatchObject({
      connectorId: created.id,
      status: 'verified',
      verification: { status: 'verified' },
    });

    const apiList = await client.get<{ connectors: ConnectorView[] }>('/api/connectors');
    expect(apiList.status).toBe(200);
    expect(apiList.text).not.toContain(secret);
    expect(apiList.data.connectors).toHaveLength(1);
  });

  it('manages skills end-to-end through the built-in tools', async () => {
    const { context } = await setupBase();

    const created = await context.mcp.callTool(tool('skills_create'), {
      name: 'builtin-test',
      title: 'Built-in skill test',
      description: 'A skill created through the built-in MCP.',
      content: '# Instructions\n\nBe concise.',
    });
    expect(created.isError).toBe(false);
    const createdSkill = parseTool<{ skill: Skill }>(created).skill;
    expect(createdSkill).toMatchObject({
      name: 'builtin-test',
      enabled: true,
      source: 'custom',
    });

    const listed = await context.mcp.callTool(tool('skills_list'), {});
    expect(listed.isError).toBe(false);
    const list = parseTool<{
      skills: Array<Record<string, unknown>>;
    }>(listed);
    expect(list.skills).toHaveLength(1);
    expect(list.skills[0].name).toBe('builtin-test');
    expect(list.skills[0].content).toBeUndefined();

    const fetched = await context.mcp.callTool(tool('skills_get'), { id: createdSkill.id });
    expect(fetched.isError).toBe(false);
    expect(parseTool<{ skill: Skill }>(fetched).skill.content).toContain('Be concise.');

    const updated = await context.mcp.callTool(tool('skills_update'), {
      id: createdSkill.id,
      title: 'Updated built-in skill',
      content: '# Updated\n\nNew body.',
      description: 'Updated through built-in tools.',
    });
    expect(updated.isError).toBe(false);
    expect(parseTool<{ skill: Skill }>(updated).skill).toMatchObject({
      title: 'Updated built-in skill',
      content: '# Updated\n\nNew body.',
    });

    const disabled = await context.mcp.callTool(tool('skills_set_enabled'), {
      id: createdSkill.id,
      enabled: false,
    });
    expect(disabled.isError).toBe(false);
    expect(parseTool<{ skill: Skill }>(disabled).skill.enabled).toBe(false);

    const emptyUpdate = await context.mcp.callTool(tool('skills_update'), {
      id: createdSkill.id,
    });
    expect(emptyUpdate.isError).toBe(true);
    expect(emptyUpdate.content).toContain('at least one field');

    const deleted = await context.mcp.callTool(tool('skills_delete'), { id: createdSkill.id });
    expect(deleted.isError).toBe(false);
    const after = await context.mcp.callTool(tool('skills_list'), {});
    expect(parseTool<{ skills: unknown[] }>(after).skills).toEqual([]);
  });

  it('requires approval for mutating tools, redacts credentials, and keeps them out of conversation history', async () => {
    const { fake, client, context } = await setupAgent();
    const secret = 'builtin-connector-secret-token';
    const toolName = tool('connectors_create');
    const args = {
      name: 'Builtin Approval',
      description: 'Created through the built-in MCP approval workflow.',
      baseUrl: 'https://api.example.test',
      authType: 'bearer',
      credential: secret,
      specText: fakeItemsSpec('https://api.example.test'),
    };

    fake.enqueue(
      toolCallsSseReply([{ id: 'call_builtin_connector_create', name: toolName, arguments: args }]),
      textSseReply(['The built-in connector was created after approval.']),
    );

    let runId = '';
    let conversationId = '';
    let approvals = 0;
    const result = await streamChatAs(
      client,
      {
        message: 'Create a connector through the built-in MCP.',
        reasoning: { enabled: false, effort: 'medium' },
      },
      async (event) => {
        if (event.type === 'run_started') {
          runId = event.runId;
          conversationId = event.conversationId;
        }
        if (event.type === 'approval_required') {
          expect(event.toolCall).toMatchObject({
            name: toolName,
            serverName: 'LoomWork Built-in',
            toolName: 'connectors_create',
            status: 'pending_approval',
          });
          expect(event.toolCall.arguments).toMatchObject({
            credential: '***',
            name: 'Builtin Approval',
          });
          expect(JSON.stringify(event)).not.toContain(secret);
          approvals += 1;
          const approved = await client.post(`/api/runs/${runId}/approvals/${event.approvalId}`, {
            approved: true,
          });
          expect(approved.status).toBe(200);
        }
      },
    );

    expect(approvals).toBe(1);
    const firstTools = fake.requests[0].body.tools as Array<{ function: { name: string } }>;
    expect(firstTools.some((item) => item.function.name === toolName)).toBe(true);
    expect(JSON.stringify(fake.requests)).not.toContain(secret);
    const done = doneEvent(result.events);
    expect(done.message.content).toBe('The built-in connector was created after approval.');
    const toolView = done.message.toolCalls?.[0];
    expect(toolView).toMatchObject({
      name: toolName,
      serverName: 'LoomWork Built-in',
      toolName: 'connectors_create',
      status: 'completed',
    });
    expect(toolView?.arguments).toMatchObject({ credential: '***' });
    expect(JSON.stringify(result.events)).not.toContain(secret);

    const detail = await client.get<unknown>(`/api/conversations/${conversationId}`);
    expect(detail.status).toBe(200);
    expect(detail.text).not.toContain(secret);

    const connectors = await client.get<{ connectors: ConnectorView[] }>('/api/connectors');
    expect(connectors.status).toBe(200);
    expect(connectors.text).not.toContain(secret);
    expect(connectors.data.connectors).toHaveLength(1);
    expect(connectors.data.connectors[0]).toMatchObject({
      name: 'Builtin Approval',
      hasCredential: true,
    });

    const changes = await context.mcp.callTool(tool('connectors_changes'), {});
    expect(changes.isError).toBe(false);
    expect(parseTool<{ changes: unknown[] }>(changes).changes).toEqual([]);
  });

  it('runs read-only built-in tools without approval and honors a saved approval override', async () => {
    const { fake, client } = await setupAgent();
    const readToolName = tool('files_list');

    fake.enqueue(
      toolCallsSseReply([{ id: 'call_builtin_read_default', name: readToolName, arguments: {} }]),
      textSseReply(['Listed the workspace without approval.']),
    );
    let approvals = 0;
    const first = await streamChatAs(
      client,
      {
        message: 'List the built-in workspace files.',
        reasoning: { enabled: false, effort: 'medium' },
      },
      async (event) => {
        if (event.type === 'approval_required') approvals += 1;
      },
    );
    expect(approvals).toBe(0);
    expect(doneEvent(first.events).message.toolCalls?.[0]).toMatchObject({
      name: readToolName,
      serverName: 'LoomWork Built-in',
      toolName: 'files_list',
      status: 'completed',
    });

    const patched = await client.patch<{ builtin: McpServerView }>(
      '/api/mcp/builtin/tools/files_list',
      { requiresApproval: true },
    );
    expect(patched.status).toBe(200);

    fake.enqueue(
      toolCallsSseReply([{ id: 'call_builtin_read_override', name: readToolName, arguments: {} }]),
      textSseReply(['Listed the workspace after approval.']),
    );
    let runId = '';
    let overrideApprovals = 0;
    const second = await streamChatAs(
      client,
      {
        message: 'List the workspace again with approval.',
        reasoning: { enabled: false, effort: 'medium' },
      },
      async (event) => {
        if (event.type === 'run_started') runId = event.runId;
        if (event.type === 'approval_required') {
          overrideApprovals += 1;
          expect(event.toolCall).toMatchObject({
            name: readToolName,
            toolName: 'files_list',
            status: 'pending_approval',
          });
          const approved = await client.post(`/api/runs/${runId}/approvals/${event.approvalId}`, {
            approved: true,
          });
          expect(approved.status).toBe(200);
        }
      },
    );
    expect(overrideApprovals).toBe(1);
    expect(doneEvent(second.events).message.toolCalls?.[0]).toMatchObject({
      name: readToolName,
      status: 'completed',
    });
  });

  it('does not execute a built-in tool when approval is denied', async () => {
    const { fake, harness, client } = await setupAgent();
    const toolName = tool('files_write');
    fake.enqueue(
      toolCallsSseReply([
        {
          id: 'call_builtin_denied',
          name: toolName,
          arguments: { path: 'denied.txt', content: 'this must not be written' },
        },
      ]),
      textSseReply(['Understood; I did not write the file.']),
    );
    let runId = '';
    let deniedResults = 0;
    const result = await streamChatAs(
      client,
      {
        message: 'Try to write a file through the built-in MCP.',
        reasoning: { enabled: false, effort: 'medium' },
      },
      async (event) => {
        if (event.type === 'run_started') runId = event.runId;
        if (event.type === 'approval_required') {
          const denied = await client.post(`/api/runs/${runId}/approvals/${event.approvalId}`, {
            approved: false,
          });
          expect(denied.status).toBe(200);
        }
        if (event.type === 'tool_result' && event.status === 'denied') deniedResults += 1;
      },
    );

    expect(deniedResults).toBe(1);
    expect(doneEvent(result.events).message.toolCalls?.[0].status).toBe('denied');
    expect(await exists(workspacePath(harness, 'denied.txt'))).toBe(false);
  });
});
