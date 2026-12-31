import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ConnectorStore } from '../../src/server/connectors/store';
import type {
  ConnectorChangeView,
  ConnectorGeneratedSpec,
  ConnectorPreviewField,
  ConnectorSpecPreview,
  ConnectorTestResult,
  ConnectorView,
} from '../../src/shared/connectors';
import type {
  ChatMessage,
  ChatStreamEvent,
  ProvidersState,
  ToolCallView,
} from '../../src/shared/types';
import {
  FakeOpenAI,
  textSseReply,
  toolCallsSseReply,
  type FakeModelRequest,
} from '../helpers/fake-openai';
import { FAKE_API_TOKENS, FakeConnectorApi, fakeItemsSpec } from '../helpers/fake-connector-api';
import { TestClient, streamChatAs } from '../helpers/http';
import { createTestHarness } from '../helpers/test-app';

const cleanup: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanup.length > 0) {
    const fn = cleanup.pop();
    if (fn) await fn();
  }
});

interface ConnectorSetup {
  fake: FakeOpenAI;
  upstream: FakeConnectorApi;
  harness: Awaited<ReturnType<typeof createTestHarness>>;
  client: TestClient;
  connector: ConnectorView;
  listCapability: ConnectorView['capabilities'][number];
  getCapability: ConnectorView['capabilities'][number];
  writeCapability: ConnectorView['capabilities'][number];
  token: string;
}

async function setupConnector(
  options: { authType?: 'bearer' | 'header'; enableWrite?: boolean } = {},
): Promise<ConnectorSetup> {
  const upstream = await new FakeConnectorApi().start();
  cleanup.push(() => upstream.close());
  const fake = await new FakeOpenAI().start();
  cleanup.push(() => fake.close());
  const harness = await createTestHarness();
  cleanup.push(harness.close);
  const client = new TestClient(harness.baseUrl);
  const provider = await client.post<ProvidersState>('/api/providers', {
    name: 'Connector Model',
    baseUrl: fake.baseUrl,
    apiKey: 'sk-connector-test-key',
    models: ['connector-model'],
    defaultModel: 'connector-model',
  });
  if (provider.status !== 201) throw new Error(`Failed to create provider: ${provider.text}`);

  const authType = options.authType ?? 'bearer';
  const token = authType === 'header' ? FAKE_API_TOKENS.HEADER_TOKEN : FAKE_API_TOKENS.BEARER_TOKEN;
  const created = await client.post<{ connector: ConnectorView }>('/api/connectors', {
    name: 'Items Lab',
    description: 'Fake items API used by connector gateway tests.',
    baseUrl: upstream.baseUrl,
    authType,
    ...(authType === 'header' ? { headerName: 'X-API-Key' } : {}),
    credential: token,
    specText: fakeItemsSpec(upstream.baseUrl),
  });
  if (created.status !== 201) throw new Error(`Failed to create connector: ${created.text}`);

  let connector = created.data.connector;
  const listCapability = connector.capabilities.find(
    (capability) => capability.method === 'GET' && capability.path === '/items',
  );
  const getCapability = connector.capabilities.find(
    (capability) => capability.method === 'GET' && capability.path === '/items/{id}',
  );
  const writeCapability = connector.capabilities.find(
    (capability) => capability.method === 'POST' && capability.path === '/items/{id}/update',
  );
  if (!listCapability || !getCapability || !writeCapability) {
    throw new Error('Imported item capabilities are missing.');
  }

  if (options.enableWrite) {
    const updated = await client.patch<{ connector: ConnectorView }>(
      `/api/connectors/${connector.id}/capabilities/${writeCapability.id}`,
      { enabled: true },
    );
    if (updated.status !== 200) throw new Error(`Failed to enable write: ${updated.text}`);
    connector = updated.data.connector;
  }

  const refreshedWrite = connector.capabilities.find(
    (capability) => capability.id === writeCapability.id,
  );
  const refreshedGet = connector.capabilities.find(
    (capability) => capability.id === getCapability.id,
  );
  const refreshedList = connector.capabilities.find(
    (capability) => capability.id === listCapability.id,
  );
  if (!refreshedWrite || !refreshedGet || !refreshedList) {
    throw new Error('Refreshed capabilities are missing.');
  }
  return {
    fake,
    upstream,
    harness,
    client,
    connector,
    listCapability: refreshedList,
    getCapability: refreshedGet,
    writeCapability: refreshedWrite,
    token,
  };
}

function connectorTools(request: FakeModelRequest): Array<{
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}> {
  const tools = (request.body.tools ?? []) as Array<{
    type: string;
    function: { name: string; description?: string; parameters?: Record<string, unknown> };
  }>;
  return tools
    .filter((tool) => tool.function.name.startsWith('connector_'))
    .map((tool) => ({
      name: tool.function.name,
      description: tool.function.description ?? '',
      parameters: tool.function.parameters ?? {},
    }));
}

function doneMessage(events: ChatStreamEvent[]): ChatMessage {
  const done = events.find(
    (event): event is Extract<ChatStreamEvent, { type: 'done' }> => event.type === 'done',
  );
  if (!done) throw new Error('Agent run did not finish with a done event.');
  return done.message;
}

function writePreview(preview: ToolCallView['preview']): {
  fields: ConnectorPreviewField[];
  preview: NonNullable<ToolCallView['preview']>;
} {
  if (!preview) throw new Error('Expected a connector action preview.');
  return { fields: preview.fields, preview };
}

describe('Connector gateway through the Agent tool surface', () => {
  it('imports an API document, keeps credentials private, tests the connection, and runs a read tool without approval', async () => {
    const setup = await setupConnector();
    const { client, connector, listCapability, getCapability, writeCapability, token, fake } =
      setup;
    const other = new TestClient(client.baseUrl);

    expect(connector.hasCredential).toBe(true);
    expect(connector.document.title).toBe('Fake Items API');
    expect(connector.document.version).toBe('1.0.0');
    expect(connector.document.format).toBe('openapi-json');
    expect(connector.document.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(connector.capabilities).toHaveLength(3);
    expect(connector.capabilities.filter((capability) => capability.readOnly)).toHaveLength(2);
    expect(writeCapability.enabled).toBe(true);
    expect(writeCapability.requiresApproval).toBe(true);
    expect(getCapability.enabled).toBe(true);
    expect(getCapability.requiresApproval).toBe(false);
    expect(listCapability.enabled).toBe(true);
    expect(listCapability.requiresApproval).toBe(false);
    expect(getCapability.verifyCapabilityId).toBeNull();
    expect(writeCapability.verifyCapabilityName).toBe('getitem');
    expect(writeCapability.verifyFields).toEqual(['id']);

    const createdRaw = await client.get('/api/connectors');
    expect(createdRaw.status).toBe(200);
    expect(createdRaw.text).not.toContain(token);
    expect(createdRaw.text).not.toContain('"credential"');
    expect(
      (createdRaw.data as { connectors: ConnectorView[]; changes: ConnectorChangeView[] }).changes,
    ).toEqual([]);
    const hidden = await other.get<{ connectors: ConnectorView[] }>('/api/connectors');
    expect(hidden.status).toBe(200);
    expect(hidden.data.connectors.map((item) => item.id)).toEqual([connector.id]);

    const tested = await client.post<ConnectorTestResult>(`/api/connectors/${connector.id}/test`);
    expect(tested.status).toBe(200);
    expect(tested.data).toMatchObject({
      ok: true,
      status: 200,
      capabilityName: listCapability.name,
    });
    const probeCall = setup.upstream.calls.find(
      (call) => call.method === 'GET' && call.path === '/items',
    );
    expect(probeCall?.authorization).toBe(`Bearer ${token}`);
    const afterTest = await client.get<{
      connectors: ConnectorView[];
      changes: ConnectorChangeView[];
    }>('/api/connectors');
    expect(afterTest.data.connectors[0].lastTest).toMatchObject({
      ok: true,
      status: 200,
      capabilityName: listCapability.name,
    });
    expect(afterTest.text).not.toContain(token);

    fake.enqueue(
      toolCallsSseReply([
        { id: 'call_read_item', name: getCapability.toolName, arguments: { id: 1 } },
      ]),
      textSseReply(['The item title is "Original title".']),
    );
    let approvals = 0;
    let readResult = '';
    const result = await streamChatAs(
      client,
      { message: 'Read item 1.', reasoning: { enabled: false, effort: 'medium' } },
      (event) => {
        if (event.type === 'approval_required') approvals += 1;
        if (event.type === 'tool_result' && event.status === 'completed') {
          readResult = event.resultPreview ?? '';
        }
      },
    );

    expect(result.status).toBe(200);
    expect(approvals).toBe(0);
    expect(result.events.map((event) => event.type)).not.toContain('approval_required');
    const tools = connectorTools(fake.requests[0]);
    expect(tools.map((tool) => tool.name)).toContain(getCapability.toolName);
    expect(tools.map((tool) => tool.name)).toContain(listCapability.toolName);
    expect(tools.map((tool) => tool.name)).toContain(writeCapability.toolName);
    expect(tools.find((tool) => tool.name === getCapability.toolName)?.description).toContain(
      'Read-only operation',
    );
    expect(tools.find((tool) => tool.name === writeCapability.toolName)?.description).toContain(
      'requires explicit user approval',
    );
    expect(tools.find((tool) => tool.name === getCapability.toolName)?.parameters).toMatchObject({
      type: 'object',
      required: ['id'],
      additionalProperties: false,
    });
    expect(readResult).toContain('"title":"Original title"');
    expect(readResult).toContain('"status":200');
    expect(readResult).not.toContain(token);

    const done = doneMessage(result.events);
    expect(done.content).toBe('The item title is "Original title".');
    expect(done.toolCalls).toHaveLength(1);
    expect(done.toolCalls?.[0]).toMatchObject({
      name: getCapability.toolName,
      serverName: 'Items Lab',
      toolName: 'Get one item',
      status: 'completed',
      arguments: { id: 1 },
    });
    expect(
      (await client.get<{ changes: ConnectorChangeView[] }>('/api/connectors/changes')).data
        .changes,
    ).toEqual([]);
  });

  it('enables every capability by default and enforces per-capability approval choices', async () => {
    const setup = await setupConnector();
    const { client, connector, getCapability, writeCapability, fake, upstream } = setup;
    const endpoint = `/api/connectors/${connector.id}/capabilities`;
    const getListed = async (): Promise<ConnectorView> => {
      const response = await client.get<{ connectors: ConnectorView[] }>('/api/connectors');
      expect(response.status).toBe(200);
      const found = response.data.connectors.find((item) => item.id === connector.id);
      if (!found) throw new Error('Connector disappeared.');
      return found;
    };

    const initial = await getListed();
    expect(initial.capabilities).toHaveLength(3);
    expect(initial.capabilities.every((capability) => capability.enabled)).toBe(true);
    expect(
      initial.capabilities.find((capability) => capability.id === getCapability.id),
    ).toMatchObject({ readOnly: true, enabled: true, requiresApproval: false });
    expect(
      initial.capabilities.find((capability) => capability.id === writeCapability.id),
    ).toMatchObject({ readOnly: false, enabled: true, requiresApproval: true });

    const emptyPatch = await client.patch<{ error: { code: string } }>(
      `${endpoint}/${getCapability.id}`,
      {},
    );
    expect(emptyPatch.status).toBe(400);
    expect(emptyPatch.data.error.code).toBe('VALIDATION_ERROR');
    const invalidType = await client.patch<{ error: { code: string } }>(
      `${endpoint}/${getCapability.id}`,
      { requiresApproval: 'yes' },
    );
    expect(invalidType.status).toBe(400);
    expect(invalidType.data.error.code).toBe('VALIDATION_ERROR');

    const readApproval = await client.patch<{ connector: ConnectorView }>(
      `${endpoint}/${getCapability.id}`,
      { requiresApproval: true },
    );
    expect(readApproval.status).toBe(200);
    expect(
      readApproval.data.connector.capabilities.find(
        (capability) => capability.id === getCapability.id,
      ),
    ).toMatchObject({ enabled: true, requiresApproval: true });

    fake.enqueue(
      toolCallsSseReply([
        { id: 'call_read_with_approval', name: getCapability.toolName, arguments: { id: 1 } },
      ]),
      textSseReply(['The read completed after approval.']),
    );
    let runId = '';
    let readApprovals = 0;
    let readResult = '';
    let pendingReadSeen = false;
    const readRun = await streamChatAs(
      client,
      { message: 'Read item 1 with approval.', reasoning: { enabled: false, effort: 'medium' } },
      async (event) => {
        if (event.type === 'run_started') runId = event.runId;
        if (
          event.type === 'tool_call' &&
          event.toolCall.name === getCapability.toolName &&
          event.toolCall.status === 'pending_approval'
        ) {
          pendingReadSeen = true;
        }
        if (event.type === 'approval_required') {
          readApprovals += 1;
          expect(event.toolCall.preview).toBeUndefined();
          expect(
            upstream.calls.filter((call) => call.method === 'GET' && call.path === '/items/1'),
          ).toHaveLength(0);
          const approved = await client.post(`/api/runs/${runId}/approvals/${event.approvalId}`, {
            approved: true,
          });
          expect(approved.status).toBe(200);
        }
        if (event.type === 'tool_result' && event.status === 'completed') {
          readResult = event.resultPreview ?? '';
        }
      },
    );
    expect(readRun.status).toBe(200);
    expect(pendingReadSeen).toBe(true);
    expect(readApprovals).toBe(1);
    expect(readResult).toContain('"title":"Original title"');
    const readTool = connectorTools(fake.requests[0]).find(
      (tool) => tool.name === getCapability.toolName,
    );
    expect(readTool?.description).toContain('requires explicit user approval');

    const writeApproval = await client.patch<{ connector: ConnectorView }>(
      `${endpoint}/${writeCapability.id}`,
      { requiresApproval: false },
    );
    expect(writeApproval.status).toBe(200);
    expect(
      writeApproval.data.connector.capabilities.find(
        (capability) => capability.id === writeCapability.id,
      ),
    ).toMatchObject({ enabled: true, requiresApproval: false });

    fake.enqueue(
      toolCallsSseReply([
        {
          id: 'call_write_without_approval',
          name: writeCapability.toolName,
          arguments: { id: 1, title: 'Written without approval' },
        },
      ]),
      textSseReply(['The write completed without approval.']),
    );
    let writeApprovals = 0;
    let pendingWriteSeen = false;
    let previewSeen = false;
    const writeRun = await streamChatAs(
      client,
      {
        message: 'Update item 1 without approval.',
        reasoning: { enabled: false, effort: 'medium' },
      },
      (event) => {
        if (event.type === 'approval_required') writeApprovals += 1;
        if (event.type === 'tool_call' && event.toolCall.name === writeCapability.toolName) {
          if (event.toolCall.status === 'pending_approval') pendingWriteSeen = true;
          if (event.toolCall.preview) previewSeen = true;
        }
      },
    );
    expect(writeRun.status).toBe(200);
    expect(writeApprovals).toBe(0);
    expect(pendingWriteSeen).toBe(false);
    expect(previewSeen).toBe(true);
    expect(upstream.items.get(1)?.title).toBe('Written without approval');
    const changes = await client.get<{ changes: ConnectorChangeView[] }>('/api/connectors/changes');
    expect(changes.data.changes).toHaveLength(1);
    expect(changes.data.changes[0]).toMatchObject({
      capabilityId: writeCapability.id,
      status: 'verified',
    });
    const lastRequest = fake.requests[fake.requests.length - 1];
    const writeTool = connectorTools(lastRequest).find(
      (tool) => tool.name === writeCapability.toolName,
    );
    expect(writeTool?.description).toContain('does not require user approval');
  });

  it('enforces schema validation for tool arguments before touching the upstream API', async () => {
    const setup = await setupConnector();
    const { client, getCapability, fake, upstream } = setup;

    fake.enqueue(
      toolCallsSseReply([
        { id: 'call_bad_args', name: getCapability.toolName, arguments: { id: 'one' } },
      ]),
      textSseReply(['I could not read the item with invalid arguments.']),
    );
    let errorText = '';
    const result = await streamChatAs(client, {
      message: 'Read item one.',
      reasoning: { enabled: false, effort: 'medium' },
    });
    for (const event of result.events) {
      if (event.type === 'tool_result' && event.status === 'error') {
        errorText = event.resultPreview ?? '';
      }
    }
    expect(errorText).toContain('Arguments do not match the schema for "Get one item"');
    expect(errorText).toContain('must be integer');
    expect(upstream.calls).toEqual([]);
    expect(result.events.map((event) => event.type)).not.toContain('approval_required');
  });

  it('previews a write before approval, verifies it after commit, records an audit change, and rolls it back', async () => {
    const setup = await setupConnector({ enableWrite: true });
    const { client, connector, writeCapability, fake, upstream } = setup;

    fake.enqueue(
      toolCallsSseReply([
        {
          id: 'call_update_item',
          name: writeCapability.toolName,
          arguments: { id: 1, title: 'Updated by LoomWork' },
        },
      ]),
      textSseReply(['Updated item 1 to "Updated by LoomWork" and verified the read-back.']),
    );

    let runId = '';
    let previewSeen: ToolCallView['preview'];
    let approvalView: ToolCallView | null = null;
    let approvals = 0;
    let resultPreview = '';
    const result = await streamChatAs(
      client,
      { message: 'Rename item 1.', reasoning: { enabled: false, effort: 'medium' } },
      async (event) => {
        if (event.type === 'run_started') runId = event.runId;
        if (event.type === 'tool_call' && event.toolCall.preview) {
          previewSeen = event.toolCall.preview;
        }
        if (event.type === 'approval_required') {
          approvalView = event.toolCall;
          expect(upstream.items.get(1)?.title).toBe('Original title');
          expect(upstream.updates()).toHaveLength(0);
          const response = await client.post(`/api/runs/${runId}/approvals/${event.approvalId}`, {
            approved: true,
          });
          expect(response.status).toBe(200);
          approvals += 1;
        }
        if (event.type === 'tool_result' && event.status === 'completed') {
          resultPreview = event.resultPreview ?? '';
        }
      },
    );

    expect(approvals).toBe(1);
    const { preview, fields } = writePreview(previewSeen);
    expect(fields).toEqual([
      {
        field: 'title',
        before: 'Original title',
        after: 'Updated by LoomWork',
        oldValueAvailable: true,
      },
    ]);
    expect(preview).toMatchObject({
      connectorName: 'Items Lab',
      capabilityName: 'updateitem',
      capabilityTitle: 'Update an item',
      method: 'POST',
      path: '/items/{id}/update',
      readBackCapabilityName: 'getitem',
      verifiedFields: ['title'],
      unverifiedFields: [],
      rollbackAvailable: true,
      rollbackReason: null,
    });
    expect(Date.parse(preview.rollbackExpiresAt ?? '')).toBeGreaterThan(Date.now());
    expect(approvalView).toMatchObject({
      name: writeCapability.toolName,
      serverName: 'Items Lab',
      toolName: 'Update an item',
      status: 'pending_approval',
      arguments: { id: 1, title: 'Updated by LoomWork' },
    });
    expect((approvalView as ToolCallView | null)?.preview?.fields).toEqual(fields);

    const tools = connectorTools(fake.requests[0]);
    expect(tools.map((tool) => tool.name)).toContain(writeCapability.toolName);
    expect(tools.find((tool) => tool.name === writeCapability.toolName)?.description).toContain(
      'requires explicit user approval',
    );
    expect(resultPreview).toContain('"writeCompleted":true');
    expect(resultPreview).toContain('"verification":{"status":"verified"');
    expect(resultPreview).toContain('"rollback":{"available":true');

    expect(upstream.items.get(1)?.title).toBe('Updated by LoomWork');
    expect(upstream.updates()).toHaveLength(1);
    expect(upstream.updates()[0].body).toEqual({ title: 'Updated by LoomWork' });
    expect(upstream.updates()[0].authorization).toBe(`Bearer ${setup.token}`);

    const done = doneMessage(result.events);
    expect(done.toolCalls?.[0]).toMatchObject({
      name: writeCapability.toolName,
      serverName: 'Items Lab',
      toolName: 'Update an item',
      status: 'completed',
    });
    expect(done.toolCalls?.[0].preview?.fields).toEqual(fields);

    const afterWrite = await client.get<{
      connectors: ConnectorView[];
      changes: ConnectorChangeView[];
    }>('/api/connectors');
    expect(afterWrite.data.changes).toHaveLength(1);
    const change = afterWrite.data.changes[0];
    expect(change).toMatchObject({
      connectorId: connector.id,
      connectorName: 'Items Lab',
      capabilityId: writeCapability.id,
      capabilityName: writeCapability.name,
      capabilityTitle: 'Update an item',
      source: 'agent',
      status: 'verified',
      rollbackAvailable: true,
      rollbackReason: null,
      rolledBackAt: null,
      rolledBackBy: null,
      verification: { status: 'verified' },
      fields,
    });
    expect(change.actorName.length).toBeGreaterThan(0);
    expect(change.rollbackExpiresAt).toBeTruthy();
    expect(afterWrite.text).not.toContain(setup.token);
    expect(JSON.stringify(change)).not.toContain('credential');
    expect(JSON.stringify(change)).not.toContain('"args"');
    expect(change.summary).toContain('title');

    const rolledBack = await client.post<{ change: ConnectorChangeView }>(
      `/api/connectors/changes/${change.id}/rollback`,
    );
    expect(rolledBack.status).toBe(200);
    expect(rolledBack.data.change).toMatchObject({
      id: change.id,
      status: 'rolled_back',
      rollbackAvailable: false,
      rollbackReason: 'rolled-back',
      verification: { status: 'verified' },
    });
    expect(rolledBack.data.change.rolledBackAt).toBeTruthy();
    expect(rolledBack.data.change.rolledBackBy).toBeTruthy();
    expect(rolledBack.data.change.verification.detail).toContain('Rollback confirmed');
    expect(upstream.items.get(1)?.title).toBe('Original title');
    expect(upstream.updates()).toHaveLength(2);
    expect(upstream.updates()[1].body).toEqual({ title: 'Original title' });

    const secondRollback = await client.post<{ error: { code: string } }>(
      `/api/connectors/changes/${change.id}/rollback`,
    );
    expect(secondRollback.status).toBe(409);
    expect(secondRollback.data.error.code).toBe('CONNECTOR_ROLLBACK_UNAVAILABLE');
    const finalList = await client.get<{ changes: ConnectorChangeView[] }>(
      '/api/connectors/changes',
    );
    expect(finalList.data.changes).toHaveLength(1);
    expect(finalList.data.changes[0]).toMatchObject({
      status: 'rolled_back',
      rollbackAvailable: false,
      rollbackReason: 'rolled-back',
    });
  });

  it('does not write when the user denies approval', async () => {
    const setup = await setupConnector({ enableWrite: true });
    const { client, writeCapability, fake, upstream } = setup;

    fake.enqueue(
      toolCallsSseReply([
        {
          id: 'call_denied',
          name: writeCapability.toolName,
          arguments: { id: 1, title: 'Must not be applied' },
        },
      ]),
      textSseReply(['Understood. I did not change the item.']),
    );
    let runId = '';
    let approvals = 0;
    let deniedResult = false;
    const result = await streamChatAs(
      client,
      { message: 'Try to rename item 1.', reasoning: { enabled: false, effort: 'medium' } },
      async (event) => {
        if (event.type === 'run_started') runId = event.runId;
        if (event.type === 'approval_required') {
          const response = await client.post(`/api/runs/${runId}/approvals/${event.approvalId}`, {
            approved: false,
          });
          expect(response.status).toBe(200);
          approvals += 1;
        }
        if (event.type === 'tool_result' && event.status === 'denied') deniedResult = true;
      },
    );

    expect(approvals).toBe(1);
    expect(deniedResult).toBe(true);
    expect(upstream.updates()).toHaveLength(0);
    expect(upstream.items.get(1)?.title).toBe('Original title');
    const changes = await client.get<{ changes: ConnectorChangeView[] }>('/api/connectors/changes');
    expect(changes.data.changes).toEqual([]);
    expect(result.events.map((event) => event.type)).toContain('approval_required');
    expect(doneMessage(result.events).content).toBe('Understood. I did not change the item.');
    expect(doneMessage(result.events).toolCalls?.[0].status).toBe('denied');
  });

  it('refuses to overwrite a resource that changed while approval was pending', async () => {
    const setup = await setupConnector({ enableWrite: true });
    const { client, writeCapability, fake, upstream } = setup;

    fake.enqueue(
      toolCallsSseReply([
        {
          id: 'call_conflict',
          name: writeCapability.toolName,
          arguments: { id: 1, title: 'Overwrite attempt' },
        },
      ]),
      textSseReply(['The item changed after the preview, so I did not overwrite it.']),
    );
    let runId = '';
    let errorText = '';
    await streamChatAs(
      client,
      { message: 'Rename item 1.', reasoning: { enabled: false, effort: 'medium' } },
      async (event) => {
        if (event.type === 'run_started') runId = event.runId;
        if (event.type === 'approval_required') {
          const item = upstream.items.get(1);
          if (!item) throw new Error('Missing fake item.');
          item.title = 'Changed elsewhere';
          const response = await client.post(`/api/runs/${runId}/approvals/${event.approvalId}`, {
            approved: true,
          });
          expect(response.status).toBe(200);
        }
        if (event.type === 'tool_result' && event.status === 'error') {
          errorText = event.resultPreview ?? '';
        }
      },
    );

    expect(errorText).toContain('The resource changed after the preview (field "title")');
    expect(errorText).toContain('Nothing was written');
    expect(upstream.items.get(1)?.title).toBe('Changed elsewhere');
    expect(upstream.updates()).toHaveLength(0);
    const changes = await client.get<{ changes: ConnectorChangeView[] }>('/api/connectors/changes');
    expect(changes.data.changes).toEqual([]);
  });

  it('does not commit an approved write after the connector endpoint changes', async () => {
    const setup = await setupConnector({ enableWrite: true });
    const second = await new FakeConnectorApi().start();
    cleanup.push(() => second.close());
    const { client, connector, writeCapability, fake, upstream } = setup;

    fake.enqueue(
      toolCallsSseReply([
        {
          id: 'call_endpoint_drift',
          name: writeCapability.toolName,
          arguments: { id: 1, title: 'Approved for the old endpoint' },
        },
      ]),
      textSseReply(['The connector endpoint changed, so nothing was written.']),
    );
    let runId = '';
    let errorText = '';
    await streamChatAs(
      client,
      { message: 'Rename item 1.', reasoning: { enabled: false, effort: 'medium' } },
      async (event) => {
        if (event.type === 'run_started') runId = event.runId;
        if (event.type === 'approval_required') {
          const changed = await client.put<{ connector: ConnectorView }>(
            `/api/connectors/${connector.id}`,
            { baseUrl: second.baseUrl },
          );
          expect(changed.status).toBe(200);
          expect(changed.data.connector.baseUrl).toBe(second.baseUrl);
          const response = await client.post(`/api/runs/${runId}/approvals/${event.approvalId}`, {
            approved: true,
          });
          expect(response.status).toBe(200);
        }
        if (event.type === 'tool_result' && event.status === 'error') {
          errorText = event.resultPreview ?? '';
        }
      },
    );

    expect(errorText).toContain(
      'The approved action no longer matches the current connector configuration or arguments.',
    );
    expect(errorText).toContain('Nothing was written');
    expect(second.calls).toHaveLength(0);
    expect(second.items.get(1)?.title).toBe('Original title');
    expect(upstream.updates()).toHaveLength(0);
    expect(upstream.items.get(1)?.title).toBe('Original title');
    const changes = await client.get<{ changes: ConnectorChangeView[] }>('/api/connectors/changes');
    expect(changes.data.changes).toEqual([]);
  });

  it('disables rollback after the connector configuration changes', async () => {
    const setup = await setupConnector({ enableWrite: true });
    const second = await new FakeConnectorApi().start();
    cleanup.push(() => second.close());
    const { client, connector, writeCapability, fake, upstream } = setup;

    fake.enqueue(
      toolCallsSseReply([
        {
          id: 'call_before_config_drift',
          name: writeCapability.toolName,
          arguments: { id: 1, title: 'Written before config drift' },
        },
      ]),
      textSseReply(['Updated the item.']),
    );
    let runId = '';
    await streamChatAs(
      client,
      { message: 'Rename item 1.', reasoning: { enabled: false, effort: 'medium' } },
      async (event) => {
        if (event.type === 'run_started') runId = event.runId;
        if (event.type === 'approval_required') {
          const response = await client.post(`/api/runs/${runId}/approvals/${event.approvalId}`, {
            approved: true,
          });
          expect(response.status).toBe(200);
        }
      },
    );
    expect(upstream.items.get(1)?.title).toBe('Written before config drift');
    const initial = await client.get<{ changes: ConnectorChangeView[] }>('/api/connectors/changes');
    expect(initial.data.changes[0]).toMatchObject({
      status: 'verified',
      rollbackAvailable: true,
      rollbackReason: null,
    });

    const changed = await client.put<{ connector: ConnectorView }>(
      `/api/connectors/${connector.id}`,
      { baseUrl: second.baseUrl },
    );
    expect(changed.status).toBe(200);

    const after = await client.get<{ changes: ConnectorChangeView[] }>('/api/connectors/changes');
    expect(after.data.changes[0]).toMatchObject({
      status: 'verified',
      rollbackAvailable: false,
      rollbackReason: 'connector-changed',
    });
    const rollback = await client.post<{ error: { code: string } }>(
      `/api/connectors/changes/${after.data.changes[0].id}/rollback`,
    );
    expect(rollback.status).toBe(409);
    expect(rollback.data.error.code).toBe('CONNECTOR_ROLLBACK_UNAVAILABLE');
    expect(second.calls).toHaveLength(0);
    expect(upstream.updates()).toHaveLength(1);
    expect(upstream.items.get(1)?.title).toBe('Written before config drift');
  });

  it('treats HTTP 200 success:false and HTTP 5xx write responses as failures and audits them without rollback', async () => {
    const setup = await setupConnector({ enableWrite: true });
    const { client, writeCapability, fake, upstream } = setup;

    const runWrite = async (
      title: string,
      configure: () => void,
    ): Promise<{ errorText: string; finalText: string }> => {
      configure();
      fake.enqueue(
        toolCallsSseReply([
          { id: `call_${title}`, name: writeCapability.toolName, arguments: { id: 1, title } },
        ]),
        textSseReply(['The write failed; the item was left unchanged.']),
      );
      let runId = '';
      let errorText = '';
      const result = await streamChatAs(
        client,
        { message: `Try to set "${title}".`, reasoning: { enabled: false, effort: 'medium' } },
        async (event) => {
          if (event.type === 'run_started') runId = event.runId;
          if (event.type === 'approval_required') {
            const response = await client.post(`/api/runs/${runId}/approvals/${event.approvalId}`, {
              approved: true,
            });
            expect(response.status).toBe(200);
          }
          if (event.type === 'tool_result' && event.status === 'error') {
            errorText = event.resultPreview ?? '';
          }
        },
      );
      return { errorText, finalText: doneMessage(result.events).content };
    };

    const business = await runWrite('Business failure', () => {
      upstream.failBusiness = true;
    });
    expect(business.errorText).toContain(
      'Upstream request reported failure: Simulated business validation failure',
    );
    expect(business.finalText).toBe('The write failed; the item was left unchanged.');

    const server = await runWrite('Server failure', () => {
      upstream.failNextWrite = true;
    });
    expect(server.errorText).toContain('Upstream request failed (HTTP 500)');
    expect(server.errorText).toContain('Simulated upstream failure');

    expect(upstream.updates()).toHaveLength(2);
    expect(upstream.items.get(1)?.title).toBe('Original title');
    const changes = await client.get<{ changes: ConnectorChangeView[] }>('/api/connectors/changes');
    expect(changes.data.changes).toHaveLength(2);
    for (const change of changes.data.changes) {
      expect(change).toMatchObject({
        status: 'failed',
        rollbackAvailable: false,
        verification: { status: 'unavailable' },
        source: 'agent',
      });
      expect(change.verification.detail).toContain('The write request failed');
      expect(change.rollbackExpiresAt).toBeNull();
      expect(change.fields).toHaveLength(1);
    }
    expect(changes.data.changes.every((change) => change.rollbackReason === null)).toBe(true);
  });

  it('disables rollback when verification fails and reports the completed write as an error result', async () => {
    const setup = await setupConnector({ enableWrite: true });
    const { client, writeCapability, fake, upstream } = setup;
    upstream.lowercaseOnWrite = true;

    fake.enqueue(
      toolCallsSseReply([
        {
          id: 'call_verify_fail',
          name: writeCapability.toolName,
          arguments: { id: 1, title: 'Mixed Case Title' },
        },
      ]),
      textSseReply(['The write completed, but read-back verification failed.']),
    );
    let runId = '';
    let resultText = '';
    let resultStatus = '';
    const result = await streamChatAs(
      client,
      { message: 'Set a mixed-case title.', reasoning: { enabled: false, effort: 'medium' } },
      async (event) => {
        if (event.type === 'run_started') runId = event.runId;
        if (event.type === 'approval_required') {
          const response = await client.post(`/api/runs/${runId}/approvals/${event.approvalId}`, {
            approved: true,
          });
          expect(response.status).toBe(200);
        }
        if (event.type === 'tool_result') {
          resultStatus = event.status;
          resultText = event.resultPreview ?? '';
        }
      },
    );

    expect(resultStatus).toBe('error');
    expect(resultText).toContain('"writeCompleted":true');
    expect(resultText).toContain('"verification":{"status":"failed"');
    expect(resultText).toContain('"rollback":{"available":false,"reason":"verification-failed"');
    expect(resultText).toContain('Read-back verification failed');
    expect(upstream.items.get(1)?.title).toBe('mixed case title');
    expect(upstream.updates()).toHaveLength(1);

    const changes = await client.get<{ changes: ConnectorChangeView[] }>('/api/connectors/changes');
    expect(changes.data.changes).toHaveLength(1);
    const change = changes.data.changes[0];
    expect(change).toMatchObject({
      status: 'failed',
      verification: { status: 'failed' },
      rollbackAvailable: false,
      rollbackReason: 'verification-failed',
    });
    expect(change.verification.detail).toContain('Read-back verification failed');
    expect(change.rollbackExpiresAt).toBeNull();
    const rollback = await client.post<{ error: { code: string } }>(
      `/api/connectors/changes/${change.id}/rollback`,
    );
    expect(rollback.status).toBe(409);
    expect(rollback.data.error.code).toBe('CONNECTOR_ROLLBACK_UNAVAILABLE');
    expect(upstream.updates()).toHaveLength(1);
    expect(doneMessage(result.events).content).toBe(
      'The write completed, but read-back verification failed.',
    );
  });

  it('marks fields missing from the read-back object as unverified and does not offer rollback', async () => {
    const setup = await setupConnector({ enableWrite: true });
    const { client, writeCapability, fake, upstream } = setup;
    upstream.hideTitleOnRead = true;

    fake.enqueue(
      toolCallsSseReply([
        {
          id: 'call_unmapped',
          name: writeCapability.toolName,
          arguments: { id: 1, title: 'No read-back field' },
        },
      ]),
      textSseReply(['The item was updated, but the title is not returned for verification.']),
    );
    let runId = '';
    let previewSeen: ToolCallView['preview'];
    let resultText = '';
    await streamChatAs(
      client,
      {
        message: 'Set a title that cannot be verified.',
        reasoning: { enabled: false, effort: 'medium' },
      },
      async (event) => {
        if (event.type === 'run_started') runId = event.runId;
        if (event.type === 'tool_call' && event.toolCall.preview) {
          previewSeen = event.toolCall.preview;
        }
        if (event.type === 'approval_required') {
          const response = await client.post(`/api/runs/${runId}/approvals/${event.approvalId}`, {
            approved: true,
          });
          expect(response.status).toBe(200);
        }
        if (event.type === 'tool_result') resultText = event.resultPreview ?? '';
      },
    );

    const { preview, fields } = writePreview(previewSeen);
    expect(fields).toEqual([
      { field: 'title', after: 'No read-back field', oldValueAvailable: false },
    ]);
    expect(preview).toMatchObject({
      readBackCapabilityName: 'getitem',
      verifiedFields: [],
      unverifiedFields: ['title'],
      rollbackAvailable: false,
      rollbackReason: 'unmapped-fields',
      rollbackExpiresAt: null,
    });
    expect(resultText).toContain('"writeCompleted":true');
    expect(resultText).toContain('"verification":{"status":"unavailable"');
    expect(resultText).toContain('The read-back object did not include any of the changed fields.');
    expect(upstream.items.get(1)?.title).toBe('No read-back field');

    const changes = await client.get<{ changes: ConnectorChangeView[] }>('/api/connectors/changes');
    expect(changes.data.changes[0]).toMatchObject({
      status: 'unverified',
      verification: { status: 'unavailable' },
      rollbackAvailable: false,
      rollbackReason: 'unmapped-fields',
    });
    expect(changes.data.changes[0].rollbackExpiresAt).toBeNull();
  });

  it('supports custom header authentication, reports failed connection tests, and rejects metadata hosts', async () => {
    const setup = await setupConnector({ authType: 'header' });
    const { client, connector, upstream, token } = setup;

    const tested = await client.post<ConnectorTestResult>(`/api/connectors/${connector.id}/test`);
    expect(tested.status).toBe(200);
    expect(tested.data).toMatchObject({ ok: true, status: 200 });
    const call = upstream.calls.find((item) => item.method === 'GET' && item.path === '/items');
    expect(call?.apiKey).toBe(token);
    expect(call?.authorization).toBeUndefined();

    const badOne = await client.post<{ connector: ConnectorView }>('/api/connectors', {
      name: 'Wrong Credentials',
      description: 'Connection test should return ok:false.',
      baseUrl: upstream.baseUrl,
      authType: 'bearer',
      credential: 'definitely-wrong-token',
      specText: fakeItemsSpec(upstream.baseUrl),
    });
    expect(badOne.status).toBe(201);
    expect(JSON.stringify(badOne.data)).not.toContain('definitely-wrong-token');
    const badTest = await client.post<ConnectorTestResult>(
      `/api/connectors/${badOne.data.connector.id}/test`,
    );
    expect(badTest.status).toBe(200);
    expect(badTest.data).toMatchObject({
      ok: false,
      error: 'CONNECTOR_UPSTREAM_ERROR',
    });
    expect(badTest.data.detail).toContain('Upstream request reported failure: Unauthorized');
    expect(badTest.data.detail).not.toContain('definitely-wrong-token');
    const list = await client.get<{ connectors: ConnectorView[] }>('/api/connectors');
    const refreshed = list.data.connectors.find((item) => item.id === badOne.data.connector.id);
    expect(refreshed?.lastTest).toMatchObject({ ok: false });
    expect(list.text).not.toContain('definitely-wrong-token');

    const blockedBaseUrls = [
      'http://169.254.169.254',
      'http://100.100.100.200',
      'http://[::ffff:169.254.169.254]',
    ];
    for (const [index, baseUrl] of blockedBaseUrls.entries()) {
      const rejected = await client.post<{ error: { code: string } }>('/api/connectors', {
        name: `Cloud Metadata ${index}`,
        baseUrl,
        authType: 'none',
        specText: fakeItemsSpec(baseUrl),
      });
      expect(rejected.status).toBe(400);
      expect(rejected.data.error.code).toBe('CONNECTOR_BASE_URL_INVALID');
    }
  });
});

function generatedUsersSpec(baseUrl: string): Record<string, unknown> {
  return {
    openapi: '3.0.3',
    info: { title: 'AI Users API', version: '2.1.0' },
    servers: [{ url: baseUrl }],
    paths: {
      '/users/{userId}': {
        patch: {
          operationId: 'updateUser',
          summary: 'Update a user',
          description: 'Update profile fields for one user.',
          parameters: [
            {
              name: 'userId',
              in: 'path',
              required: true,
              description: 'User identifier',
              schema: { type: 'string' },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['email'],
                  properties: {
                    email: {
                      type: 'string',
                      format: 'email',
                      description: 'Primary contact email.',
                    },
                    profile: {
                      type: 'object',
                      description: 'Public profile information.',
                      required: ['displayName'],
                      properties: {
                        displayName: {
                          type: 'string',
                          description: 'Name shown to other users.',
                        },
                        preferences: {
                          type: 'object',
                          description: 'Per-user preferences.',
                          properties: {
                            newsletter: {
                              type: 'boolean',
                              description: 'Whether to send the newsletter.',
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
          responses: { '200': { description: 'Updated' } },
        },
      },
    },
  };
}

function legacyTasksSpec(): Record<string, unknown> {
  return {
    swagger: '2.0',
    info: { title: 'Legacy Tasks API', version: '1.4.0' },
    host: 'tasks.example.test',
    basePath: '/v2',
    schemes: ['https'],
    paths: {
      '/tasks/{taskId}': {
        get: {
          operationId: 'getTask',
          summary: 'Get a task',
          description: 'Read one task by its identifier.',
          parameters: [
            {
              name: 'taskId',
              in: 'path',
              required: true,
              type: 'string',
              description: 'Task identifier.',
            },
          ],
          responses: { '200': { description: 'Task' } },
        },
        patch: {
          operationId: 'updateTask',
          summary: 'Update a task',
          description: 'Update a task title or completion state.',
          parameters: [
            {
              name: 'taskId',
              in: 'path',
              required: true,
              type: 'string',
              description: 'Task identifier.',
            },
            {
              name: 'body',
              in: 'body',
              required: true,
              schema: {
                type: 'object',
                required: ['title'],
                properties: {
                  title: { type: 'string', description: 'Task title.' },
                  done: { type: 'boolean', description: 'Whether the task is complete.' },
                },
              },
            },
          ],
          responses: { '200': { description: 'Updated' } },
        },
      },
    },
  };
}

describe('AI API document inspection and generation', () => {
  it('returns a table preview with nested request fields for a pasted document', async () => {
    const setup = await setupConnector();
    const response = await setup.client.post<{ preview: ConnectorSpecPreview }>(
      '/api/connectors/inspect',
      { specText: JSON.stringify(generatedUsersSpec(setup.upstream.baseUrl)) },
    );
    expect(response.status).toBe(200);
    const preview = response.data.preview;
    expect(preview).toMatchObject({
      title: 'AI Users API',
      version: '2.1.0',
      format: 'openapi-json',
      baseUrlSuggestion: setup.upstream.baseUrl,
      warnings: [],
    });
    expect(preview.operations).toHaveLength(1);
    const operation = preview.operations[0];
    expect(operation).toMatchObject({
      title: 'Update a user',
      description: 'Update profile fields for one user.',
      method: 'PATCH',
      path: '/users/{userId}',
      readOnly: false,
      requestContentType: 'application/json',
    });
    expect(operation.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'userId', location: 'path', required: true }),
        expect.objectContaining({ name: 'email', location: 'body', required: true }),
        expect.objectContaining({ name: 'profile', location: 'body', required: false }),
      ]),
    );
    const properties = operation.inputSchema.properties as Record<string, Record<string, unknown>>;
    expect(properties.profile).toMatchObject({
      type: 'object',
      description: 'Public profile information.',
      required: ['displayName'],
    });
    const profileProperties = properties.profile.properties as Record<
      string,
      Record<string, unknown>
    >;
    expect(profileProperties.preferences).toMatchObject({
      description: 'Per-user preferences.',
    });
    expect(JSON.stringify(preview)).not.toContain('verifyKey');

    const invalid = await setup.client.post<{ error: { code: string; message: string } }>(
      '/api/connectors/inspect',
      { specText: '{"openapi":"3.0.3","paths":{}}' },
    );
    expect(invalid.status).toBe(400);
    expect(invalid.data.error.code).toBe('CONNECTOR_SPEC_INVALID');
  });

  it('converts uploaded sources with the active model and does not save a connector', async () => {
    const setup = await setupConnector();
    const before = await setup.client.get<{ connectors: ConnectorView[] }>('/api/connectors');
    const reply = JSON.stringify(generatedUsersSpec('https://users.example.test'));
    setup.fake.enqueue(
      textSseReply([
        '```json\n',
        reply.slice(0, 240),
        reply.slice(240),
        '\n```',
        '\n\nLet me know if you need changes.',
      ]),
    );

    const response = await setup.client.post<{ draft: ConnectorGeneratedSpec }>(
      '/api/connectors/generate',
      {
        sources: [
          {
            name: 'src/routes/users.ts',
            content: '// AI_GENERATE_API_SPEC_SMOKE\nrouter.patch("/users/:userId", updateUser)',
          },
          {
            name: 'docs/users.md',
            content: '# Users API\nPATCH /users/{userId} updates email and profile.',
          },
        ],
        instructions: 'Describe the email field as the primary contact email.',
      },
    );
    expect(response.status).toBe(200);
    const draft = response.data.draft;
    expect(draft).toMatchObject({
      title: 'AI Users API',
      version: '2.1.0',
      format: 'openapi-json',
      baseUrlSuggestion: 'https://users.example.test',
      providerName: 'Connector Model',
      model: 'connector-model',
    });
    expect(draft.specText).toContain('"openapi": "3.0.3"');
    expect(draft.specText).toContain('"displayName"');
    expect(draft.specText).not.toContain('```');
    const operation = draft.operations[0];
    expect(operation).toMatchObject({
      method: 'PATCH',
      path: '/users/{userId}',
      readOnly: false,
      requestContentType: 'application/json',
      description: 'Update profile fields for one user.',
    });
    expect(operation.inputSchema.required).toEqual(expect.arrayContaining(['email', 'userId']));
    const fields = operation.inputSchema.properties as Record<string, Record<string, unknown>>;
    expect(fields.email).toMatchObject({
      type: 'string',
      format: 'email',
      description: 'Primary contact email.',
    });
    expect(fields.profile.description).toBe('Public profile information.');
    expect(operation.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'email', location: 'body', required: true }),
        expect.objectContaining({ name: 'profile', location: 'body', required: false }),
        expect.objectContaining({ name: 'userId', location: 'path', required: true }),
      ]),
    );

    expect(setup.fake.requests).toHaveLength(1);
    const request = setup.fake.requests[0];
    expect(request.authorization).toBe('Bearer sk-connector-test-key');
    expect(request.body.model).toBe('connector-model');
    expect(request.body.tools).toBeUndefined();
    const messages = request.body.messages as Array<{ role: string; content: string }>;
    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toMatch(/untrusted data/i);
    expect(messages[0].content).toMatch(/OpenAPI 3\.0\.3/);
    expect(messages[0].content).toMatch(/Swagger 2\.0/);
    expect(messages[1].role).toBe('user');
    expect(messages[1].content).toContain('AI_GENERATE_API_SPEC_SMOKE');
    expect(messages[1].content).toContain('docs/users.md');
    expect(messages[1].content).toContain('primary contact email');
    expect(messages[1].content).toMatch(/<<<LOOMWORK_SOURCE_[0-9a-f]+/);

    const after = await setup.client.get<{ connectors: ConnectorView[] }>('/api/connectors');
    expect(after.data.connectors).toHaveLength(before.data.connectors.length);
    expect(after.data.connectors.some((item) => item.name === 'AI Users API')).toBe(false);
  });

  it('accepts Swagger 2.0 output with a jsonc fence, comments, and trailing commas', async () => {
    const setup = await setupConnector();
    const json = JSON.stringify(legacyTasksSpec(), null, 2);
    const relaxed = json.replace(/\n}\s*$/, ',\n  // trailing comma generated by the model\n}');
    setup.fake.enqueue(
      textSseReply([
        'Here is the converted document:\n```jsonc\n',
        relaxed,
        '\n```\nThis version uses Swagger 2.0.\n',
      ]),
    );

    const response = await setup.client.post<{ draft: ConnectorGeneratedSpec }>(
      '/api/connectors/generate',
      {
        sources: [
          {
            name: 'legacy-swagger.yaml',
            content: 'swagger: "2.0"\nGET /v2/tasks/{taskId}\nPATCH /v2/tasks/{taskId}',
          },
        ],
      },
    );
    expect(response.status).toBe(200);
    const draft = response.data.draft;
    expect(draft).toMatchObject({
      title: 'Legacy Tasks API',
      version: '1.4.0',
      format: 'swagger-json',
      baseUrlSuggestion: 'https://tasks.example.test/v2',
    });
    expect(draft.specText).toContain('"swagger": "2.0"');
    expect(draft.specText).not.toContain('// trailing comma');
    expect(draft.specText).not.toContain('```');
    const update = draft.operations.find((operation) => operation.method === 'PATCH');
    expect(update).toMatchObject({
      path: '/tasks/{taskId}',
      readOnly: false,
      description: 'Update a task title or completion state.',
    });
    const properties = update?.inputSchema.properties as Record<string, Record<string, unknown>>;
    expect(properties.title).toMatchObject({ type: 'string', description: 'Task title.' });
    expect(properties.done).toMatchObject({ type: 'boolean' });
    expect(update?.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'taskId', location: 'path', required: true }),
        expect.objectContaining({ name: 'title', location: 'body', required: true }),
        expect.objectContaining({ name: 'done', location: 'body', required: false }),
      ]),
    );
    expect(setup.fake.requests).toHaveLength(1);
  });

  it('continues a reply cut off by the output length limit', async () => {
    const setup = await setupConnector();
    const reply = JSON.stringify(generatedUsersSpec('https://users.example.test'));
    const midpoint = Math.floor(reply.length / 2);
    setup.fake.enqueue(
      textSseReply([reply.slice(0, midpoint)], 'length'),
      textSseReply([reply.slice(midpoint)], 'stop'),
    );

    const response = await setup.client.post<{ draft: ConnectorGeneratedSpec }>(
      '/api/connectors/generate',
      { sources: [{ name: 'users.md', content: 'PATCH /users/{userId} updates a user.' }] },
    );
    expect(response.status).toBe(200);
    expect(response.data.draft.title).toBe('AI Users API');
    expect(response.data.draft.operations[0]).toMatchObject({
      method: 'PATCH',
      path: '/users/{userId}',
    });
    expect(setup.fake.requests).toHaveLength(2);
    const firstMessages = setup.fake.requests[0].body.messages as Array<{
      role: string;
      content: string;
    }>;
    const secondMessages = setup.fake.requests[1].body.messages as Array<{
      role: string;
      content: string;
    }>;
    expect(firstMessages).toHaveLength(2);
    expect(secondMessages.map((message) => message.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
    ]);
    expect(secondMessages[0].content).toBe(firstMessages[0].content);
    expect(secondMessages[2].content).toBe(reply.slice(0, midpoint));
    expect(secondMessages[3].content).toMatch(/cut off because of the output length limit/i);
  });

  it('retries once with a format correction before reporting an invalid reply', async () => {
    const setup = await setupConnector();
    setup.fake.enqueue(
      textSseReply(['I could not generate JSON yet.']),
      textSseReply([JSON.stringify(legacyTasksSpec())]),
    );

    const response = await setup.client.post<{ draft: ConnectorGeneratedSpec }>(
      '/api/connectors/generate',
      { sources: [{ name: 'tasks.md', content: 'A Swagger 2.0 task API.' }] },
    );
    expect(response.status).toBe(200);
    expect(response.data.draft).toMatchObject({
      title: 'Legacy Tasks API',
      format: 'swagger-json',
    });
    expect(setup.fake.requests).toHaveLength(2);
    expect(setup.fake.requests[1].body.tools).toBeUndefined();
    const repairMessages = setup.fake.requests[1].body.messages as Array<{
      role: string;
      content: string;
    }>;
    expect(repairMessages.map((message) => message.role)).toEqual(['system', 'user', 'user']);
    expect(repairMessages[2].content).toMatch(/produce the complete document now/i);
  });

  it('reports invalid and empty model replies as CONNECTOR_AI_INVALID and CONNECTOR_AI_EMPTY', async () => {
    const setup = await setupConnector();
    setup.fake.enqueue(
      textSseReply(['This reply is not an API document.']),
      textSseReply(['The correction is still not an API document.']),
    );
    const invalid = await setup.client.post<{ error: { code: string; message: string } }>(
      '/api/connectors/generate',
      { sources: [{ name: 'notes.txt', content: 'GET /ping returns pong.' }] },
    );
    expect(invalid.status).toBe(422);
    expect(invalid.data.error.code).toBe('CONNECTOR_AI_INVALID');
    expect(invalid.data.error.message).toMatch(
      /readable OpenAPI 3\.x or Swagger 2\.0 JSON document/,
    );
    expect(setup.fake.requests).toHaveLength(2);

    setup.fake.enqueue(textSseReply([]));
    const empty = await setup.client.post<{ error: { code: string; message: string } }>(
      '/api/connectors/generate',
      { sources: [{ name: 'notes.txt', content: 'GET /ping returns pong.' }] },
    );
    expect(empty.status).toBe(502);
    expect(empty.data.error.code).toBe('CONNECTOR_AI_EMPTY');
    expect(setup.fake.requests).toHaveLength(3);

    const list = await setup.client.get<{ connectors: ConnectorView[] }>('/api/connectors');
    expect(list.data.connectors).toHaveLength(1);
    expect(list.data.connectors[0].name).toBe('Items Lab');
  });

  it('requires a configured model and enforces the combined source size limit', async () => {
    const harness = await createTestHarness();
    cleanup.push(harness.close);
    const bare = new TestClient(harness.baseUrl);
    const noModel = await bare.post<{ error: { code: string } }>('/api/connectors/generate', {
      sources: [{ name: 'api.md', content: 'GET /health' }],
    });
    expect(noModel.status).toBe(400);
    expect(noModel.data.error.code).toBe('MODEL_NOT_CONFIGURED');

    const setup = await setupConnector();
    const tooLarge = await setup.client.post<{ error: { code: string } }>(
      '/api/connectors/generate',
      {
        sources: [
          { name: 'first.txt', content: 'a'.repeat(80_000) },
          { name: 'second.txt', content: 'b'.repeat(80_000) },
          { name: 'third.txt', content: 'c' },
        ],
      },
    );
    expect(tooLarge.status).toBe(400);
    expect(tooLarge.data.error.code).toBe('CONNECTOR_SOURCE_TOO_LARGE');
    expect(setup.fake.requests).toHaveLength(0);
  });
});

describe('Connector capability policy migration', () => {
  it('migrates legacy capability defaults once while keeping explicit choices', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'loomwork-connector-migration-'));
    cleanup.push(() => rm(directory, { recursive: true, force: true }));
    const filePath = path.join(directory, 'connectors.json');
    const capability = (
      id: string,
      method: string,
      readOnly: boolean,
      enabled: boolean,
      requiresApproval: boolean,
    ) => ({
      id,
      name: id.replaceAll('-', '_'),
      title: id,
      description: '',
      method,
      path: `/legacy/${id}`,
      operationKey: `${method} /legacy/${id}`,
      readOnly,
      enabled,
      requiresApproval,
      inputSchema: {
        type: 'object',
        properties: {},
        required: [],
        additionalProperties: false,
      },
      parameters: [],
      tags: [],
      requestContentType: null,
      verifyCapabilityId: null,
      verifyFields: [],
      rollbackExpected: false,
    });
    const legacy = {
      version: 1,
      connectors: [
        {
          id: 'legacy-connector',
          name: 'Legacy Connector',
          description: '',
          baseUrl: 'https://api.example.test',
          authType: 'none',
          headerName: '',
          credential: null,
          enabled: true,
          document: {
            title: 'Legacy API',
            version: '1.0.0',
            format: 'openapi-json',
            hash: 'a'.repeat(64),
            importedAt: '2026-12-30T00:00:00.000Z',
            warnings: [],
          },
          capabilities: [
            capability('read-default', 'GET', true, true, false),
            capability('read-disabled', 'GET', true, false, false),
            capability('head-read', 'HEAD', true, true, false),
            capability('write-default', 'POST', false, false, true),
            capability('write-enabled', 'PATCH', false, true, true),
            capability('write-custom-approval', 'DELETE', false, false, false),
          ],
          lastTest: null,
          createdAt: '2026-12-30T00:00:00.000Z',
          updatedAt: '2026-12-30T00:00:00.000Z',
        },
      ],
    };
    await writeFile(filePath, JSON.stringify(legacy, null, 2));

    const store = new ConnectorStore(directory);
    await store.migrateCapabilityDefaults();
    const records = await store.listRecords();
    const migrated = new Map(records[0].capabilities.map((item) => [item.id, item]));
    expect(migrated.get('read-default')).toMatchObject({
      enabled: true,
      requiresApproval: false,
    });
    expect(migrated.get('read-disabled')).toMatchObject({
      enabled: false,
      requiresApproval: false,
    });
    expect(migrated.get('head-read')).toMatchObject({
      enabled: true,
      requiresApproval: true,
    });
    expect(migrated.get('write-default')).toMatchObject({
      enabled: true,
      requiresApproval: true,
    });
    expect(migrated.get('write-enabled')).toMatchObject({
      enabled: true,
      requiresApproval: true,
    });
    expect(migrated.get('write-custom-approval')).toMatchObject({
      enabled: true,
      requiresApproval: false,
    });
    const persisted = JSON.parse(await readFile(filePath, 'utf8')) as { version: number };
    expect(persisted.version).toBe(2);

    await store.updateCapability('legacy-connector', 'write-default', {
      enabled: false,
      requiresApproval: false,
    });
    await store.migrateCapabilityDefaults();
    const reloaded = await new ConnectorStore(directory).listRecords();
    const afterToggle = new Map(reloaded[0].capabilities.map((item) => [item.id, item]));
    expect(afterToggle.get('write-default')).toMatchObject({
      enabled: false,
      requiresApproval: false,
    });
  });
});
