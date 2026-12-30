import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ModelTestResult, ProvidersState } from '../../src/shared/types';
import { FakeOpenAI, jsonReply } from '../helpers/fake-openai';
import { TestClient, loginDemo } from '../helpers/http';
import { createTestHarness, type TestHarness } from '../helpers/test-app';

const SECRET = 'sk-provider-secret-987654';

describe('model providers', () => {
  let fake: FakeOpenAI;
  let harness: TestHarness;
  let client: TestClient;

  beforeEach(async () => {
    fake = await new FakeOpenAI().start();
    harness = await createTestHarness({ authMode: 'demo' });
    client = new TestClient(harness.baseUrl);
    await loginDemo(client);
  });

  afterEach(async () => {
    await harness.close();
    await fake.close();
  });

  const createPayload = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    name: 'Fake Provider',
    baseUrl: fake.baseUrl,
    apiKey: SECRET,
    models: ['fake-model', 'second-model'],
    defaultModel: 'fake-model',
    ...overrides,
  });

  it('creates, lists, tests, edits, and deletes providers without ever returning API keys', async () => {
    const empty = await client.get<ProvidersState>('/api/providers');
    expect(empty.status).toBe(200);
    expect(empty.data).toEqual({ providers: [], activeProviderId: null, activeModel: null });

    const created = await client.post<ProvidersState>('/api/providers', createPayload());
    expect(created.status).toBe(201);
    expect(created.text).not.toContain(SECRET);
    expect(created.text).not.toContain('"apiKey"');
    expect(created.data.providers).toHaveLength(1);
    expect(created.data.providers[0]).toMatchObject({
      name: 'Fake Provider',
      baseUrl: fake.baseUrl,
      models: ['fake-model', 'second-model'],
      defaultModel: 'fake-model',
      hasApiKey: true,
    });
    expect(created.data.activeProviderId).toBe(created.data.providers[0].id);
    expect(created.data.activeModel).toBe('fake-model');

    const id = created.data.providers[0].id;
    const draftTest = await client.post<ModelTestResult>('/api/providers/test', {
      id,
      name: 'Fake Provider',
      baseUrl: fake.baseUrl,
      models: ['fake-model'],
      defaultModel: 'fake-model',
    });
    expect(draftTest.status).toBe(200);
    expect(draftTest.data.ok).toBe(true);
    expect(fake.requests.at(-1)?.authorization).toBe(`Bearer ${SECRET}`);
    expect(fake.requests.at(-1)?.body).toMatchObject({
      model: 'fake-model',
      stream: false,
      max_tokens: 1,
    });

    const updated = await client.put<ProvidersState>(`/api/providers/${id}`, {
      name: 'Renamed Provider',
      baseUrl: fake.baseUrl,
      models: ['second-model', 'third-model'],
      defaultModel: 'second-model',
    });
    expect(updated.status).toBe(200);
    expect(updated.text).not.toContain(SECRET);
    expect(updated.data.providers[0]).toMatchObject({
      name: 'Renamed Provider',
      hasApiKey: true,
      defaultModel: 'second-model',
    });
    expect(updated.data.activeModel).toBe('second-model');

    const retest = await client.post<ModelTestResult>('/api/providers/test', {
      id,
      name: 'Renamed Provider',
      baseUrl: fake.baseUrl,
      models: ['second-model'],
      defaultModel: 'second-model',
    });
    expect(retest.data.ok).toBe(true);
    expect(fake.requests.at(-1)?.authorization).toBe(`Bearer ${SECRET}`);

    const cleared = await client.put<ProvidersState>(`/api/providers/${id}`, {
      name: 'Renamed Provider',
      baseUrl: fake.baseUrl,
      clearApiKey: true,
      models: ['second-model'],
      defaultModel: 'second-model',
    });
    expect(cleared.status).toBe(200);
    expect(cleared.data.providers[0].hasApiKey).toBe(false);
    const withoutKey = await client.post<ModelTestResult>('/api/providers/test', {
      id,
      name: 'Renamed Provider',
      baseUrl: fake.baseUrl,
      models: ['second-model'],
      defaultModel: 'second-model',
    });
    expect(withoutKey.data.ok).toBe(true);
    expect(fake.requests.at(-1)?.authorization).toBeUndefined();

    const file = await readFile(
      path.join(harness.dataDir, 'users', 'demo-alex', 'providers.json'),
      'utf8',
    );
    expect(file).not.toContain(SECRET);

    const removed = await client.delete<ProvidersState>(`/api/providers/${id}`);
    expect(removed.status).toBe(200);
    expect(removed.data).toEqual({ providers: [], activeProviderId: null, activeModel: null });
  });

  it('persists keys on disk and redacts upstream errors during connection tests', async () => {
    const created = await client.post<ProvidersState>('/api/providers', createPayload());
    const id = created.data.providers[0].id;
    const file = await readFile(
      path.join(harness.dataDir, 'users', 'demo-alex', 'providers.json'),
      'utf8',
    );
    expect(file).toContain(SECRET);

    fake.enqueue({
      kind: 'json',
      status: 401,
      body: { error: { message: `rejected credential ${SECRET}` } },
    });
    const failed = await client.post<ModelTestResult>('/api/providers/test', {
      id,
      name: 'Fake Provider',
      baseUrl: fake.baseUrl,
      models: ['fake-model'],
      defaultModel: 'fake-model',
    });
    expect(failed.status).toBe(200);
    expect(failed.data.ok).toBe(false);
    expect(failed.data.detail).toContain('HTTP 401');
    expect(failed.data.detail).not.toContain(SECRET);
    expect(failed.data.detail).toContain('***');

    fake.enqueue(jsonReply('pong'));
    const withNewKey = await client.put<ProvidersState>(`/api/providers/${id}`, {
      name: 'Fake Provider',
      baseUrl: fake.baseUrl,
      apiKey: 'sk-replacement-key',
      models: ['fake-model'],
      defaultModel: 'fake-model',
    });
    expect(withNewKey.status).toBe(200);
    const saved = await readFile(
      path.join(harness.dataDir, 'users', 'demo-alex', 'providers.json'),
      'utf8',
    );
    expect(saved).toContain('sk-replacement-key');
    expect(saved).not.toContain(SECRET);
  });

  it('validates inputs, rejects duplicates, and normalizes provider selection on delete', async () => {
    const invalidUrl = await client.post(
      '/api/providers',
      createPayload({ baseUrl: 'ftp://example.test' }),
    );
    expect(invalidUrl.status).toBe(400);
    const badDefault = await client.post(
      '/api/providers',
      createPayload({ defaultModel: 'not-in-list' }),
    );
    expect(badDefault.status).toBe(400);
    const noModels = await client.post('/api/providers', createPayload({ models: [] }));
    expect(noModels.status).toBe(400);
    const badKeyType = await client.post('/api/providers', createPayload({ apiKey: 123 }));
    expect(badKeyType.status).toBe(400);

    const first = await client.post<ProvidersState>('/api/providers', createPayload());
    const duplicate = await client.post<{ error: { code: string } }>(
      '/api/providers',
      createPayload({ name: '  fake provider ' }),
    );
    expect(duplicate.status).toBe(409);
    expect(duplicate.data.error.code).toBe('PROVIDER_NAME_TAKEN');

    const second = await client.post<ProvidersState>(
      '/api/providers',
      createPayload({
        name: 'Second Provider',
        models: ['model-b', 'model-c'],
        defaultModel: 'model-b',
      }),
    );
    expect(second.data.providers).toHaveLength(2);
    const firstId = first.data.providers[0].id;
    const secondId = second.data.providers.find(
      (provider) => provider.name === 'Second Provider',
    )!.id;
    expect(second.data.activeProviderId).toBe(firstId);

    const selected = await client.put<ProvidersState>('/api/providers/selection', {
      providerId: secondId,
      model: 'model-c',
    });
    expect(selected.status).toBe(200);
    expect(selected.data.activeProviderId).toBe(secondId);
    expect(selected.data.activeModel).toBe('model-c');

    const badModel = await client.put<{ error: { code: string } }>('/api/providers/selection', {
      providerId: secondId,
      model: 'missing-model',
    });
    expect(badModel.status).toBe(404);
    expect(badModel.data.error.code).toBe('MODEL_NOT_FOUND');

    const afterDelete = await client.delete<ProvidersState>(`/api/providers/${secondId}`);
    expect(afterDelete.status).toBe(200);
    expect(afterDelete.data.activeProviderId).toBe(firstId);
    expect(afterDelete.data.activeModel).toBe('fake-model');
    const missing = await client.delete<{ error: { code: string } }>(`/api/providers/${secondId}`);
    expect(missing.status).toBe(404);
    expect(missing.data.error.code).toBe('PROVIDER_NOT_FOUND');
    const notUuid = await client.delete<{ error: { code: string } }>('/api/providers/not-a-uuid');
    expect(notUuid.status).toBe(404);
    expect(notUuid.data.error.code).toBe('PROVIDER_NOT_FOUND');
  });
});
