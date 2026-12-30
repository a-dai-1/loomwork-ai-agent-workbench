import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LIMITS } from '../../src/shared/constants';
import { INTERNAL_TOOL_POLICY_MARKER } from '../../src/server/chat/prompt-policy';
import type {
  ChatStreamEvent,
  ConversationDetail,
  ConversationSummary,
  McpServerView,
  ProvidersState,
} from '../../src/shared/types';
import {
  FakeOpenAI,
  textSseReply,
  toolCallsSseReply,
  type FakeModelRequest,
} from '../helpers/fake-openai';
import { TestClient, loginDemo, streamChatAs } from '../helpers/http';
import { createTestHarness } from '../helpers/test-app';

const FIXTURE = path.resolve('tests/fixtures/mcp-echo-server.mjs');
const PROVIDER_KEY = 'sk-agent-secret-key-value';
const TOOL_ENV_SECRET = 'tool-env-secret-value';
const PARENT_ENV_SECRET = 'parent-secret-value';
const POLICY_PHRASE = 'Internal tool-use policy';

const cleanup: Array<() => Promise<void>> = [];
const originalParentSecret = process.env.WORKLOOM_TEST_PARENT_SECRET;

afterEach(async () => {
  if (originalParentSecret === undefined) delete process.env.WORKLOOM_TEST_PARENT_SECRET;
  else process.env.WORKLOOM_TEST_PARENT_SECRET = originalParentSecret;
  while (cleanup.length > 0) {
    const fn = cleanup.pop();
    if (fn) await fn();
  }
});

interface AgentSetup {
  fake: FakeOpenAI;
  harness: Awaited<ReturnType<typeof createTestHarness>>;
  client: TestClient;
  mcpServer: McpServerView;
}

async function setupAgent(): Promise<AgentSetup> {
  process.env.WORKLOOM_TEST_PARENT_SECRET = PARENT_ENV_SECRET;
  const fake = await new FakeOpenAI().start();
  cleanup.push(() => fake.close());
  const harness = await createTestHarness({ authMode: 'demo' });
  cleanup.push(harness.close);
  const client = new TestClient(harness.baseUrl);
  await loginDemo(client, 'alex');
  const provider = await client.post<ProvidersState>('/api/providers', {
    name: 'Agent Model',
    baseUrl: fake.baseUrl,
    apiKey: PROVIDER_KEY,
    models: ['agent-model'],
    defaultModel: 'agent-model',
  });
  if (provider.status !== 201) throw new Error('Failed to create provider');
  const created = await client.post<{ server: McpServerView }>('/api/mcp', {
    name: 'Echo Lab',
    description: 'Test MCP server',
    transport: 'stdio',
    command: process.execPath,
    args: [FIXTURE],
    env: { TEST_SECRET: TOOL_ENV_SECRET },
    enabled: true,
    autoApprove: false,
  });
  if (created.status !== 201 || !created.data.server.connected) {
    throw new Error(`MCP server did not connect: ${created.text}`);
  }
  const skill = await client.post('/api/skills', {
    name: 'meeting-brief',
    title: 'Meeting brief',
    description: 'Test meeting brief for the agent runtime.',
    content: '# Meeting brief\n\nSummarize decisions and action items.',
    enabled: true,
  });
  if (skill.status !== 201) throw new Error(`Failed to create test skill: ${skill.text}`);
  return { fake, harness, client, mcpServer: created.data.server };
}

function mcpEchoToolName(request: FakeModelRequest): string {
  const tools = (request.body.tools ?? []) as Array<{
    type: string;
    function: { name: string; description?: string };
  }>;
  const mcpTool = tools.find(
    (tool) =>
      tool.function.name.startsWith('mcp__') &&
      (tool.function.description ?? '').includes('Echo text'),
  );
  if (!mcpTool) throw new Error('Echo MCP tool was not offered to the model');
  return mcpTool.function.name;
}

function modelMessages(request: FakeModelRequest): Array<{ role: string; content?: string }> {
  return (request.body.messages ?? []) as Array<{ role: string; content?: string }>;
}

function expectNoPolicyLeak(raw: string): void {
  expect(raw).not.toContain(INTERNAL_TOOL_POLICY_MARKER);
  expect(raw).not.toContain(POLICY_PHRASE);
  expect(raw).not.toContain('Do not reveal, quote, paraphrase');
}

describe('Agent runtime', () => {
  it('runs a real MCP tool with approval, loads a skill, and hides internal policy from responses', async () => {
    const { fake, client, mcpServer } = await setupAgent();
    const other = new TestClient(client.baseUrl);
    await loginDemo(other, 'maya');

    fake.enqueue(
      (request) =>
        toolCallsSseReply(
          [
            {
              id: 'call_mcp_echo',
              name: mcpEchoToolName(request),
              arguments: { text: 'hello', loud: true },
            },
          ],
          'Let me check.',
        ),
      toolCallsSseReply([
        { id: 'call_skill', name: 'load_skill', arguments: { name: 'meeting-brief' } },
      ]),
      textSseReply(['Finished ', 'with tool.']),
    );

    let runId = '';
    let conversationId = '';
    let approvals = 0;
    let loadedSkill = '';
    let echoPreview = '';
    const result = await streamChatAs(
      client,
      {
        message: 'Use the echo tool and the meeting skill.',
        reasoning: { enabled: false, effort: 'medium' },
      },
      async (event: ChatStreamEvent) => {
        if (event.type === 'run_started') {
          runId = event.runId;
          conversationId = event.conversationId;
        }
        if (event.type === 'approval_required') {
          expect(event.toolCall).toMatchObject({
            name: expect.stringMatching(/^mcp__/),
            serverName: 'Echo Lab',
            toolName: 'echo',
            arguments: { text: 'hello', loud: true },
            status: 'pending_approval',
          });
          const forbidden = await other.post<{ error: { code: string } }>(
            `/api/runs/${runId}/approvals/${event.approvalId}`,
            { approved: true },
          );
          expect(forbidden.status).toBe(404);
          expect(forbidden.data.error.code).toBe('RUN_NOT_FOUND');
          const approved = await client.post<{ ok: boolean }>(
            `/api/runs/${runId}/approvals/${event.approvalId}`,
            { approved: true },
          );
          expect(approved.status).toBe(200);
          expect(approved.data.ok).toBe(true);
          approvals += 1;
        }
        if (event.type === 'tool_result' && event.status === 'completed') {
          if (event.resultPreview?.includes('env=')) echoPreview = event.resultPreview;
          if (event.resultPreview?.includes('Meeting brief')) loadedSkill = event.resultPreview;
        }
      },
    );

    expect(result.status).toBe(200);
    expect(approvals).toBe(1);
    const types = result.events.map((event) => event.type);
    expect(types.filter((type) => type === 'approval_required')).toHaveLength(1);
    expect(types.filter((type) => type === 'tool_result')).toHaveLength(2);
    expect(types.at(-1)).toBe('done');

    expect(echoPreview).toContain('HELLO | env=tool-env-secret-value | inherited=absent');
    expect(echoPreview).not.toContain(PARENT_ENV_SECRET);
    expect(loadedSkill).toContain('Meeting brief');

    const doneEvent = result.events.find(
      (event): event is Extract<ChatStreamEvent, { type: 'done' }> => event.type === 'done',
    );
    expect(doneEvent?.message.content).toBe('Finished with tool.');
    expect(doneEvent?.message.model).toBe('agent-model');
    expect(doneEvent?.message.toolCalls).toHaveLength(2);
    expect(doneEvent?.message.toolCalls?.[0]).toMatchObject({
      serverName: 'Echo Lab',
      toolName: 'echo',
      status: 'completed',
      arguments: { text: 'hello', loud: true },
    });
    expect(doneEvent?.message.toolCalls?.[1]).toMatchObject({
      serverName: null,
      toolName: 'load_skill',
      status: 'completed',
      arguments: { name: 'meeting-brief' },
    });
    expect(doneEvent?.message.steps?.length).toBe(5);
    expect(doneEvent?.conversation.id).toBe(conversationId);

    // The model receives the policy; no HTTP/stream/stored payload does.
    expect(fake.requests).toHaveLength(3);
    const firstSystem = modelMessages(fake.requests[0]).find(
      (message) => message.role === 'system',
    );
    expect(firstSystem?.content).toContain(INTERNAL_TOOL_POLICY_MARKER);
    expect(firstSystem?.content).toContain(POLICY_PHRASE);
    const firstTools = fake.requests[0].body.tools as Array<{ function: { name: string } }>;
    expect(firstTools.some((tool) => tool.function.name === 'load_skill')).toBe(true);
    expect(firstTools.some((tool) => tool.function.name.startsWith('mcp__'))).toBe(true);
    const secondMessages = modelMessages(fake.requests[1]);
    expect(secondMessages.some((message) => message.role === 'assistant')).toBe(true);
    expect(
      secondMessages.some(
        (message) => message.role === 'tool' && message.content?.includes('HELLO'),
      ),
    ).toBe(true);
    const thirdMessages = modelMessages(fake.requests[2]);
    expect(
      thirdMessages.some(
        (message) => message.role === 'tool' && message.content?.includes('Meeting brief'),
      ),
    ).toBe(true);
    expect(fake.requests[0].authorization).toBe(`Bearer ${PROVIDER_KEY}`);
    expectNoPolicyLeak(JSON.stringify(result.events));
    expect(JSON.stringify(result.events)).not.toContain(PROVIDER_KEY);
    expect(JSON.stringify(result.events)).not.toContain(PARENT_ENV_SECRET);

    const detail = await client.get<ConversationDetail>(`/api/conversations/${conversationId}`);
    expect(detail.status).toBe(200);
    expect(detail.data.messages).toHaveLength(2);
    expect(detail.data.messages[1]).toMatchObject({
      role: 'assistant',
      content: 'Finished with tool.',
      model: 'agent-model',
    });
    expect(detail.data.messages[1].toolCalls).toHaveLength(2);
    expectNoPolicyLeak(detail.text);
    expect(detail.text).not.toContain(PROVIDER_KEY);
    expect(detail.text).not.toContain(PARENT_ENV_SECRET);
    expect(mcpServer.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('records a denial without executing the tool and resumes the model', async () => {
    const { fake, client } = await setupAgent();
    fake.enqueue(
      (request) =>
        toolCallsSseReply([
          {
            id: 'call_denied',
            name: mcpEchoToolName(request),
            arguments: { text: 'should not run' },
          },
        ]),
      textSseReply(['Understood, I did not run it.']),
    );
    let runId = '';
    let approvals = 0;
    const result = await streamChatAs(
      client,
      {
        message: 'Try the echo tool.',
        reasoning: { enabled: false, effort: 'medium' },
      },
      async (event) => {
        if (event.type === 'run_started') runId = event.runId;
        if (event.type === 'approval_required') {
          const denied = await client.post<{ ok: boolean }>(
            `/api/runs/${runId}/approvals/${event.approvalId}`,
            { approved: false },
          );
          expect(denied.status).toBe(200);
          approvals += 1;
        }
      },
    );
    expect(approvals).toBe(1);
    const toolResult = result.events.find(
      (event): event is Extract<ChatStreamEvent, { type: 'tool_result' }> =>
        event.type === 'tool_result',
    );
    expect(toolResult).toMatchObject({ status: 'denied' });
    expect(toolResult?.resultPreview).toBeUndefined();
    const doneEvent = result.events.find(
      (event): event is Extract<ChatStreamEvent, { type: 'done' }> => event.type === 'done',
    );
    expect(doneEvent?.message.content).toBe('Understood, I did not run it.');
    expect(doneEvent?.message.toolCalls?.[0]).toMatchObject({
      toolName: 'echo',
      status: 'denied',
    });
    expect(doneEvent?.message.toolCalls?.[0].resultPreview).toBeUndefined();
    expect(fake.requests).toHaveLength(2);
    const toolMessages = modelMessages(fake.requests[1]).filter(
      (message) => message.role === 'tool',
    );
    expect(toolMessages.at(-1)?.content).toContain('The user denied this tool call');
    expect(toolMessages.at(-1)?.content).not.toContain('env=');
  });

  it('executes tools without an approval event when auto-approve is enabled for the server', async () => {
    const { fake, client, mcpServer } = await setupAgent();
    const patched = await client.patch<{ server: McpServerView }>(`/api/mcp/${mcpServer.id}`, {
      autoApprove: true,
    });
    expect(patched.status).toBe(200);
    expect(patched.data.server.autoApprove).toBe(true);
    fake.enqueue(
      (request) =>
        toolCallsSseReply([
          {
            id: 'call_auto',
            name: mcpEchoToolName(request),
            arguments: { text: 'automatic' },
          },
        ]),
      textSseReply(['Auto done.']),
    );
    let approvals = 0;
    const result = await streamChatAs(
      client,
      {
        message: 'Run it automatically.',
        reasoning: { enabled: false, effort: 'medium' },
      },
      (event) => {
        if (event.type === 'approval_required') approvals += 1;
      },
    );
    expect(approvals).toBe(0);
    expect(result.events.some((event) => event.type === 'approval_required')).toBe(false);
    const doneEvent = result.events.find(
      (event): event is Extract<ChatStreamEvent, { type: 'done' }> => event.type === 'done',
    );
    expect(doneEvent?.message.content).toBe('Auto done.');
    expect(doneEvent?.message.toolCalls?.[0]).toMatchObject({
      toolName: 'echo',
      status: 'completed',
    });
    expect(doneEvent?.message.toolCalls?.[0].resultPreview).toContain('automatic');
  });

  it('runs past the old eight-request limit and completes normally', async () => {
    const { fake, client } = await setupAgent();
    for (let index = 0; index < 12; index += 1) {
      fake.enqueue(
        toolCallsSseReply([
          { id: `call_skill_${index}`, name: 'load_skill', arguments: { name: 'meeting-brief' } },
        ]),
      );
    }
    fake.enqueue(textSseReply(['Finished after twelve tool steps.']));
    const result = await streamChatAs(client, {
      message: 'Load the meeting brief repeatedly, then answer.',
      reasoning: { enabled: false, effort: 'medium' },
    });
    const doneEvent = result.events.find(
      (event): event is Extract<ChatStreamEvent, { type: 'done' }> => event.type === 'done',
    );
    expect(doneEvent?.message.content).toBe('Finished after twelve tool steps.');
    expect(doneEvent?.message.limitReached).toBeUndefined();
    expect(doneEvent?.message.aborted).toBeUndefined();
    expect(doneEvent?.message.toolCalls).toHaveLength(12);
    expect(doneEvent?.message.steps).toHaveLength(25);
    expect(fake.requests).toHaveLength(13);
    expect(result.events.some((event) => event.type === 'error')).toBe(false);
  });

  it('continues automatically when the model stops for output length', async () => {
    const { fake, client } = await setupAgent();
    fake.enqueue(textSseReply(['First half of the answer. '], 'length'));
    fake.enqueue(textSseReply(['Second half of the answer.']));
    const result = await streamChatAs(client, {
      message: 'Give me a long answer.',
      reasoning: { enabled: false, effort: 'medium' },
    });
    const doneEvent = result.events.find(
      (event): event is Extract<ChatStreamEvent, { type: 'done' }> => event.type === 'done',
    );
    expect(doneEvent?.message.content).toBe('First half of the answer. Second half of the answer.');
    expect(doneEvent?.message.limitReached).toBeUndefined();
    expect(doneEvent?.message.steps).toHaveLength(1);
    expect(doneEvent?.message.steps?.[0]?.content).toBe(
      'First half of the answer. Second half of the answer.',
    );
    const streamed = result.events
      .filter(
        (event): event is Extract<ChatStreamEvent, { type: 'text_delta' }> =>
          event.type === 'text_delta',
      )
      .map((event) => event.delta)
      .join('');
    expect(streamed).toBe('First half of the answer. Second half of the answer.');
    expect(fake.requests).toHaveLength(2);
    const continuationMessages = modelMessages(fake.requests[1]);
    expect(continuationMessages.at(-2)).toMatchObject({
      role: 'assistant',
      content: 'First half of the answer. ',
    });
    expect(continuationMessages.at(-1)?.role).toBe('user');
    expect(continuationMessages.at(-1)?.content).toContain(
      'cut off by the model output length limit',
    );
  });

  it('keeps long tool results and explains when the raised cap truncates one', async () => {
    const { fake, client, mcpServer } = await setupAgent();
    const patched = await client.patch<{ server: McpServerView }>(`/api/mcp/${mcpServer.id}`, {
      autoApprove: true,
    });
    expect(patched.status).toBe(200);
    const twentyThousand = `TWENTY-K-${'A'.repeat(20_000)}-END`;
    const huge = `HUGE-${'B'.repeat(130_000)}-END`;
    fake.enqueue((request) =>
      toolCallsSseReply([
        {
          id: 'call_echo_twenty_k',
          name: mcpEchoToolName(request),
          arguments: { text: twentyThousand },
        },
      ]),
    );
    fake.enqueue((request) =>
      toolCallsSseReply([
        { id: 'call_echo_huge', name: mcpEchoToolName(request), arguments: { text: huge } },
      ]),
    );
    fake.enqueue(textSseReply(['Read both results.']));
    const result = await streamChatAs(
      client,
      {
        message: 'Echo two long results.',
        reasoning: { enabled: false, effort: 'medium' },
      },
      undefined,
    );
    const doneEvent = result.events.find(
      (event): event is Extract<ChatStreamEvent, { type: 'done' }> => event.type === 'done',
    );
    expect(doneEvent?.message.content).toBe('Read both results.');
    expect(fake.requests).toHaveLength(3);

    const firstToolMessage = modelMessages(fake.requests[1])
      .filter((message) => message.role === 'tool')
      .at(-1);
    expect(firstToolMessage?.content).toContain(twentyThousand);
    expect(firstToolMessage?.content).not.toContain('[Tool result truncated:');
    expect(firstToolMessage?.content?.length).toBeGreaterThan(12_000);

    const secondToolMessage = modelMessages(fake.requests[2])
      .filter((message) => message.role === 'tool')
      .at(-1);
    const truncated = secondToolMessage?.content ?? '';
    expect(truncated.startsWith('HUGE-B')).toBe(true);
    expect(truncated.length).toBeLessThanOrEqual(LIMITS.toolResultChars);
    expect(truncated).toContain('[Tool result truncated: ');
    expect(truncated).toContain('characters total; only the beginning is included.');
    expect(truncated).toContain('add filters to retrieve the rest.');

    const toolCalls = doneEvent?.message.toolCalls ?? [];
    expect(toolCalls).toHaveLength(2);
    expect(toolCalls[1].resultPreview?.length).toBeLessThanOrEqual(LIMITS.toolPreviewChars);
    expect(toolCalls[1].resultPreview?.length).toBeGreaterThan(2_000);
    expect(toolCalls[1].resultPreview).toContain('[Tool result truncated: ');
  }, 60_000);

  it('saves partial content and flags the message when the 80-step limit is reached', async () => {
    const { fake, client } = await setupAgent();
    for (let index = 0; index < LIMITS.agentIterations - 1; index += 1) {
      fake.enqueue(
        toolCallsSseReply([
          {
            id: `call_limit_${index}`,
            name: 'load_skill',
            arguments: { name: 'meeting-brief' },
          },
        ]),
      );
    }
    fake.enqueue(textSseReply(['Partial final text.'], 'length'));
    const result = await streamChatAs(client, {
      message: 'Keep working until the step limit.',
      reasoning: { enabled: false, effort: 'medium' },
    });
    expect(result.events.some((event) => event.type === 'error')).toBe(false);
    const doneEvent = result.events.find(
      (event): event is Extract<ChatStreamEvent, { type: 'done' }> => event.type === 'done',
    );
    expect(doneEvent?.message.content).toBe('Partial final text.');
    expect(doneEvent?.message.limitReached).toBe(true);
    expect(doneEvent?.message.aborted).toBeUndefined();
    expect(doneEvent?.message.toolCalls).toHaveLength(LIMITS.agentIterations - 1);
    expect(doneEvent?.message.steps).toHaveLength(LIMITS.agentIterations * 2 - 1);
    expect(fake.requests).toHaveLength(LIMITS.agentIterations);

    const detail = await client.get<ConversationDetail>(
      `/api/conversations/${doneEvent?.conversation.id}`,
    );
    expect(detail.data.messages).toHaveLength(2);
    expect(detail.data.messages[1]).toMatchObject({
      role: 'assistant',
      content: 'Partial final text.',
      limitReached: true,
    });
  }, 60_000);

  it('stops a streaming run, saves the partial reply, and protects busy conversations', async () => {
    const { fake, client } = await setupAgent();
    let releaseStream!: () => void;
    const held = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });
    const partialFrame = `data: ${JSON.stringify({
      choices: [{ delta: { content: 'Partial answer' }, finish_reason: null }],
    })}\n\n`;
    fake.enqueue({ kind: 'sse-hold', rawChunks: [partialFrame], hold: held });
    let runId = '';
    let conversationId = '';
    let deleteStatus = 0;
    let cancelStatus = 0;
    let cancelled = false;
    try {
      const result = await streamChatAs(
        client,
        {
          message: 'Start a long answer.',
          reasoning: { enabled: false, effort: 'medium' },
        },
        async (event) => {
          if (event.type === 'run_started') {
            runId = event.runId;
            conversationId = event.conversationId;
          }
          if (event.type === 'text_delta' && !cancelled && runId) {
            cancelled = true;
            const busy = await client.delete<{ error: { code: string } }>(
              `/api/conversations/${conversationId}`,
            );
            deleteStatus = busy.status;
            expect(busy.data.error.code).toBe('CONVERSATION_BUSY');
            const cancel = await client.post(`/api/runs/${runId}/cancel`);
            cancelStatus = cancel.status;
            expect(cancelStatus).toBe(202);
          }
        },
      );
      expect(deleteStatus).toBe(409);
      expect(cancelStatus).toBe(202);
      const doneEvent = result.events.find(
        (event): event is Extract<ChatStreamEvent, { type: 'done' }> => event.type === 'done',
      );
      expect(doneEvent?.message.aborted).toBe(true);
      expect(doneEvent?.message.content).toBe('Partial answer');
      const detail = await client.get<ConversationDetail>(`/api/conversations/${conversationId}`);
      expect(detail.data.messages).toHaveLength(2);
      expect(detail.data.messages[1]).toMatchObject({
        role: 'assistant',
        content: 'Partial answer',
        aborted: true,
      });
    } finally {
      releaseStream();
    }
  });

  it('emits a model error event and keeps the persisted user message', async () => {
    const { fake, client } = await setupAgent();
    fake.enqueue({ kind: 'json', status: 500, body: { error: { message: 'upstream exploded' } } });
    let conversationId = '';
    const result = await streamChatAs(
      client,
      {
        message: 'This will fail upstream.',
        reasoning: { enabled: false, effort: 'medium' },
      },
      (event) => {
        if (event.type === 'run_started') conversationId = event.conversationId;
      },
    );
    expect(result.status).toBe(200);
    const errorEvent = result.events.find(
      (event): event is Extract<ChatStreamEvent, { type: 'error' }> => event.type === 'error',
    );
    expect(errorEvent).toEqual({
      type: 'error',
      code: 'MODEL_REQUEST_FAILED',
      message: 'The model request failed.',
    });
    expect(result.events.some((event) => event.type === 'done')).toBe(false);
    const detail = await client.get<ConversationDetail>(`/api/conversations/${conversationId}`);
    expect(detail.data.messages).toHaveLength(1);
    expect(detail.data.messages[0]).toMatchObject({
      role: 'user',
      content: 'This will fail upstream.',
    });
    const list = await client.get<{ conversations: ConversationSummary[] }>('/api/conversations');
    expect(list.data.conversations).toHaveLength(1);
    expect(list.data.conversations[0].messageCount).toBe(1);
  });

  it('refuses to start without a configured model and creates no conversation', async () => {
    const harness = await createTestHarness({ authMode: 'demo' });
    cleanup.push(harness.close);
    const client = new TestClient(harness.baseUrl);
    await loginDemo(client);
    const result = await streamChatAs(client, {
      message: 'Hello without a model.',
      reasoning: { enabled: false, effort: 'medium' },
    });
    expect(result.status).toBe(200);
    expect(result.events).toEqual([
      {
        type: 'error',
        code: 'MODEL_NOT_CONFIGURED',
        message: 'No model provider is configured.',
      },
    ]);
    const list = await client.get<{ conversations: ConversationSummary[] }>('/api/conversations');
    expect(list.data.conversations).toEqual([]);
  });
});
