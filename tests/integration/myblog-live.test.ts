import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseEnv } from 'dotenv';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  ConnectorChangeView,
  ConnectorTestResult,
  ConnectorView,
} from '../../src/shared/connectors';
import type { ChatStreamEvent, ProvidersState, ToolCallView } from '../../src/shared/types';
import { FakeOpenAI, textSseReply, toolCallsSseReply } from '../helpers/fake-openai';
import { TestClient, loginDemo, streamChatAs } from '../helpers/http';
import { openMyBlogAdmin, type MyBlogAdmin } from '../helpers/myblog-admin';
import { createTestHarness } from '../helpers/test-app';

const LIVE = process.env.LOOMWORK_MYBLOG_LIVE === '1';
const MYBLOG_BASE = process.env.MYBLOG_BASE_URL ?? 'http://127.0.0.1:3002';
const MYBLOG_ENV =
  process.env.MYBLOG_ENV_PATH ??
  path.resolve('..', '学习晋升', '前端', 'myBlog', 'blog-server', '.env');
const MYBLOG_SPEC = path.resolve('tests/fixtures/myblog-openapi.json');

const cleanup: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanup.length > 0) {
    const fn = cleanup.pop();
    if (fn) await fn();
  }
});

function base64Url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

/** Sign a short-lived HS256 token with the local myBlog JWT secret. Never log it. */
function signMyBlogToken(secret: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64Url(
    JSON.stringify({ phone: 'loomwork-connector-smoke', iat: now, exp: now + 3600 }),
  );
  const signature = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${signature}`;
}

interface MyBlogResponse {
  success: boolean;
  message?: string;
  data?: unknown;
}

async function myBlog(
  token: string,
  pathname: string,
  init: { method?: string; body?: Record<string, unknown> } = {},
): Promise<MyBlogResponse> {
  const response = await fetch(`${MYBLOG_BASE}${pathname}`, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`myBlog ${pathname} returned HTTP ${response.status}`);
  return JSON.parse(text) as MyBlogResponse;
}

function assertNoSecret(payload: unknown, secret: string): void {
  if (JSON.stringify(payload).includes(secret)) {
    throw new Error('The connector credential leaked into an API response or audit record.');
  }
}

describe.skipIf(!LIVE)('live myBlog connector integration', () => {
  it('reads a real article, updates its title with approval and verification, rolls back, and leaves no test data', async () => {
    const envText = await readFile(MYBLOG_ENV, 'utf8');
    const env = parseEnv(envText);
    const jwtSecret = env.JWT_SECRET?.trim();
    if (!jwtSecret) throw new Error('myBlog JWT_SECRET is not configured in the local .env file.');
    const token = signMyBlogToken(jwtSecret);

    const before = await myBlog(token, '/api/blog/articles?page=1&pageSize=1');
    expect(before.success).toBe(true);
    const initialTotal = (before.data as { total: number }).total;
    expect(initialTotal).toBeGreaterThan(0);

    const suffix = Date.now().toString(36);
    const originalTitle = `LoomWork connector live test ${suffix}`;
    const updatedTitle = `${originalTitle} (updated)`;
    let articleId: number | null = null;
    let admin: MyBlogAdmin | null = null;

    try {
      admin = await openMyBlogAdmin({
        envPath: MYBLOG_ENV,
        serverRoot: path.dirname(MYBLOG_ENV),
      });
      cleanup.push(() => admin?.close() ?? Promise.resolve());
      articleId = await admin.insertTestArticle({
        title: originalTitle,
        summary: 'Temporary article created by the LoomWork connector live test.',
        content: 'This temporary article is removed by the LoomWork connector live test.',
        tag: 'loomwork-smoke',
      });

      const initialDetail = await myBlog(token, `/api/blog/article/${articleId}`);
      expect(initialDetail.success).toBe(true);
      expect((initialDetail.data as { title: string }).title).toBe(originalTitle);

      const fake = await new FakeOpenAI().start();
      cleanup.push(() => fake.close());
      const harness = await createTestHarness({ authMode: 'demo' });
      cleanup.push(harness.close);
      const client = new TestClient(harness.baseUrl);
      await loginDemo(client, 'alex');
      const provider = await client.post<ProvidersState>('/api/providers', {
        name: 'Live myBlog Model',
        baseUrl: fake.baseUrl,
        apiKey: 'sk-live-test-placeholder',
        models: ['live-test-model'],
        defaultModel: 'live-test-model',
      });
      expect(provider.status).toBe(201);

      const specText = await readFile(MYBLOG_SPEC, 'utf8');
      const connectorResponse = await client.post<{ connector: ConnectorView }>('/api/connectors', {
        name: `myBlog Live ${suffix}`,
        description: 'Live integration against the local myBlog service.',
        baseUrl: MYBLOG_BASE,
        authType: 'bearer',
        credential: token,
        specText,
      });
      expect(connectorResponse.status).toBe(201);
      assertNoSecret(connectorResponse.data, token);
      const connector = connectorResponse.data.connector;
      expect(connector.hasCredential).toBe(true);
      expect(connector.document.title).toBe('myBlog Blog API (test fixture)');

      const getArticleCapability = connector.capabilities.find(
        (capability) =>
          capability.method === 'GET' && capability.path === '/api/blog/article/{postsId}',
      );
      const updateCapability = connector.capabilities.find(
        (capability) => capability.method === 'POST' && capability.path === '/api/blog/update',
      );
      if (!getArticleCapability || !updateCapability) {
        throw new Error('The myBlog article capabilities were not imported.');
      }
      expect(updateCapability.enabled).toBe(false);
      expect(updateCapability.verifyCapabilityName).toBe(getArticleCapability.name);

      const enabled = await client.patch<{ connector: ConnectorView }>(
        `/api/connectors/${connector.id}/capabilities/${updateCapability.id}`,
        { enabled: true },
      );
      expect(enabled.status).toBe(200);

      const connectionTest = await client.post<ConnectorTestResult>(
        `/api/connectors/${connector.id}/test`,
      );
      expect(connectionTest.status).toBe(200);
      expect(connectionTest.data).toMatchObject({ ok: true, status: 200 });
      expect(connectionTest.data.capabilityName).toBe('gettags');

      fake.enqueue(
        toolCallsSseReply([
          {
            id: 'call_live_read',
            name: getArticleCapability.toolName,
            arguments: { postsId: articleId },
          },
        ]),
        toolCallsSseReply([
          {
            id: 'call_live_update',
            name: updateCapability.toolName,
            arguments: { postsId: articleId, title: updatedTitle },
          },
        ]),
        textSseReply(['Updated the article title and verified the read-back.']),
      );

      let runId = '';
      let readPreview = '';
      let writePreview: ToolCallView['preview'];
      let writeResult = '';
      let approvals = 0;
      const result = await streamChatAs(
        client,
        {
          message: `Rename myBlog article ${articleId} to "${updatedTitle}".`,
          reasoning: { enabled: false, effort: 'medium' },
        },
        async (event: ChatStreamEvent) => {
          if (event.type === 'run_started') runId = event.runId;
          if (event.type === 'tool_call' && event.toolCall.name === updateCapability.toolName) {
            if (event.toolCall.preview) writePreview = event.toolCall.preview;
          }
          if (event.type === 'tool_result') {
            if (event.resultPreview?.includes('"postsId"')) readPreview = event.resultPreview;
            if (event.resultPreview?.includes('"writeCompleted"')) {
              writeResult = event.resultPreview;
            }
          }
          if (event.type === 'approval_required') {
            // Approval must be requested before the article changes.
            const stillOriginal = await myBlog(token, `/api/blog/article/${articleId}`);
            expect((stillOriginal.data as { title: string }).title).toBe(originalTitle);
            approvals += 1;
            const response = await client.post(`/api/runs/${runId}/approvals/${event.approvalId}`, {
              approved: true,
            });
            expect(response.status).toBe(200);
          }
        },
      );

      expect(approvals).toBe(1);
      expect(readPreview).toContain(originalTitle);
      expect(writePreview?.fields).toEqual([
        { field: 'title', before: originalTitle, after: updatedTitle, oldValueAvailable: true },
      ]);
      expect(writePreview).toMatchObject({
        readBackCapabilityName: getArticleCapability.name,
        verifiedFields: ['title'],
        unverifiedFields: [],
        rollbackAvailable: true,
        rollbackReason: null,
      });
      assertNoSecret(writePreview, token);
      expect(writeResult).toContain('"verification":{"status":"verified"');
      expect(writeResult).toContain('"rollback":{"available":true');
      assertNoSecret(writeResult, token);

      const updatedDetail = await myBlog(token, `/api/blog/article/${articleId}`);
      expect((updatedDetail.data as { title: string }).title).toBe(updatedTitle);

      const changes = await client.get<{
        connectors: ConnectorView[];
        changes: ConnectorChangeView[];
      }>('/api/connectors');
      expect(changes.status).toBe(200);
      assertNoSecret(changes.data, token);
      expect(changes.data.changes).toHaveLength(1);
      const change = changes.data.changes[0];
      expect(change).toMatchObject({
        connectorId: connector.id,
        capabilityName: updateCapability.name,
        status: 'verified',
        rollbackAvailable: true,
        source: 'agent',
        verification: { status: 'verified' },
        fields: [
          {
            field: 'title',
            before: originalTitle,
            after: updatedTitle,
            oldValueAvailable: true,
          },
        ],
      });

      const rolledBack = await client.post<{ change: ConnectorChangeView }>(
        `/api/connectors/changes/${change.id}/rollback`,
      );
      expect(rolledBack.status).toBe(200);
      expect(rolledBack.data.change).toMatchObject({
        status: 'rolled_back',
        rollbackAvailable: false,
        rollbackReason: 'rolled-back',
        verification: { status: 'verified' },
      });
      const restored = await myBlog(token, `/api/blog/article/${articleId}`);
      expect((restored.data as { title: string }).title).toBe(originalTitle);

      const done = result.events.find(
        (event): event is Extract<ChatStreamEvent, { type: 'done' }> => event.type === 'done',
      );
      expect(done?.message.content).toBe('Updated the article title and verified the read-back.');
    } finally {
      if (articleId !== null && admin) {
        await admin.deleteTestArticle(articleId, originalTitle);
        expect(await admin.hasArticle(articleId)).toBe(false);
        const afterDelete = await myBlog(token, `/api/blog/article/${articleId}`);
        expect(afterDelete.success).toBe(false);
      }
    }

    const after = await myBlog(token, '/api/blog/articles?page=1&pageSize=1');
    expect((after.data as { total: number }).total).toBe(initialTotal);
  }, 60_000);
});
