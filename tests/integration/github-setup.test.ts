import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/server/config';
import { FakeGitHub, type FakeGitHubUser } from '../helpers/fake-github';
import { TestClient } from '../helpers/http';
import { createTestHarness, type TestHarness } from '../helpers/test-app';

const CLIENT_ID = 'setup-client-id-12345';
const ALICE: FakeGitHubUser = {
  id: 333333,
  login: 'setup-alice',
  name: 'Setup Alice',
  avatar_url: 'https://avatars.githubusercontent.com/u/333333',
};

describe('GitHub sign-in setup from the login page', () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      await closers.pop()?.();
    }
  });

  async function setupHarness(
    authMode: 'github' | 'demo',
    fake: FakeGitHub,
    clientId = '',
  ): Promise<TestHarness> {
    const harness = await createTestHarness({
      authMode,
      github: { clientId, oauthBase: fake.baseUrl, apiBase: fake.baseUrl },
    });
    closers.push(harness.close);
    return harness;
  }

  it('saves the Client ID to auth-config.json and enables Device Flow immediately', async () => {
    const fake = await new FakeGitHub().start();
    closers.push(() => fake.close());
    const harness = await setupHarness('github', fake);
    const client = new TestClient(harness.baseUrl);

    const before = await client.get<{
      githubEnabled: boolean;
      googleEnabled: boolean;
      demoEnabled: boolean;
      demoProfiles: unknown[];
    }>('/api/auth/config');
    expect(before.status).toBe(200);
    expect(before.data).toEqual({
      githubEnabled: false,
      googleEnabled: false,
      demoEnabled: false,
      demoProfiles: [],
    });
    const startBefore = await client.post<{ error: { code: string } }>('/api/auth/github/start');
    expect(startBefore.status).toBe(503);
    expect(startBefore.data.error.code).toBe('GITHUB_NOT_CONFIGURED');

    const saved = await client.put<{
      githubEnabled: boolean;
      googleEnabled: boolean;
      demoEnabled: boolean;
      demoProfiles: unknown[];
    }>('/api/auth/github/config', { clientId: `  ${CLIENT_ID}  ` });
    expect(saved.status).toBe(200);
    expect(saved.data).toEqual({
      githubEnabled: true,
      googleEnabled: false,
      demoEnabled: false,
      demoProfiles: [],
    });
    expect(saved.text).not.toContain(CLIENT_ID);

    const stored = JSON.parse(
      await readFile(path.join(harness.dataDir, 'auth-config.json'), 'utf8'),
    ) as unknown;
    expect(stored).toEqual({
      schemaVersion: 1,
      github: { clientId: CLIENT_ID },
    });

    fake.queue.push(ALICE);
    const start = await client.post<{ flowId: string }>('/api/auth/github/start');
    expect(start.status).toBe(200);
    expect(fake.lastDeviceForm?.get('client_id')).toBe(CLIENT_ID);
    const poll = await client.post<{ status: string; user: { id: string; login: string } }>(
      '/api/auth/github/poll',
      { flowId: start.data.flowId },
    );
    expect(poll.status).toBe(200);
    expect(poll.data.status).toBe('authenticated');
    expect(poll.data.user).toMatchObject({ id: 'github:333333', login: 'setup-alice' });

    const reloaded = loadConfig({ WORKLOOM_DATA_DIR: harness.dataDir });
    expect(reloaded.github.clientId).toBe(CLIENT_ID);
    const envOverride = loadConfig({
      WORKLOOM_DATA_DIR: harness.dataDir,
      GITHUB_CLIENT_ID: 'env-client-id-12345',
    });
    expect(envOverride.github.clientId).toBe('env-client-id-12345');

    const secondSave = await client.put<{ error: { code: string } }>('/api/auth/github/config', {
      clientId: 'another-client-id',
    });
    expect(secondSave.status).toBe(409);
    expect(secondSave.data.error.code).toBe('GITHUB_ALREADY_CONFIGURED');
    const storedAfter = JSON.parse(
      await readFile(path.join(harness.dataDir, 'auth-config.json'), 'utf8'),
    ) as unknown;
    expect(storedAfter).toEqual({
      schemaVersion: 1,
      github: { clientId: CLIENT_ID },
    });
  });

  it('rejects invalid input, extra fields, and setup when GitHub is already configured or in preview mode', async () => {
    const fake = await new FakeGitHub().start();
    closers.push(() => fake.close());
    const harness = await setupHarness('github', fake);
    const client = new TestClient(harness.baseUrl);

    for (const body of [
      { clientId: '' },
      { clientId: '   ' },
      { clientId: 'abc' },
      { clientId: 'bad id!' },
      { clientId: 'a'.repeat(129) },
      { clientId: 'valid-client-id', extra: true },
      {},
    ]) {
      const response = await client.put<{ error: { code: string } }>(
        '/api/auth/github/config',
        body,
      );
      expect(response.status).toBe(400);
      expect(response.data.error.code).toBe('VALIDATION_ERROR');
      expect(response.text).not.toContain('valid-client-id');
    }
    expect(
      (await client.get<{ githubEnabled: boolean }>('/api/auth/config')).data.githubEnabled,
    ).toBe(false);
    await expect(
      readFile(path.join(harness.dataDir, 'auth-config.json'), 'utf8'),
    ).rejects.toThrow();

    const preconfigured = await setupHarness('github', fake, 'existing-client-id');
    const preconfiguredClient = new TestClient(preconfigured.baseUrl);
    const blocked = await preconfiguredClient.put<{ error: { code: string } }>(
      '/api/auth/github/config',
      { clientId: 'another-client-id' },
    );
    expect(blocked.status).toBe(409);
    expect(blocked.data.error.code).toBe('GITHUB_ALREADY_CONFIGURED');
    await expect(
      readFile(path.join(preconfigured.dataDir, 'auth-config.json'), 'utf8'),
    ).rejects.toThrow();

    const demo = await setupHarness('demo', fake, '');
    const demoClient = new TestClient(demo.baseUrl);
    const demoBlocked = await demoClient.put<{ error: { code: string } }>(
      '/api/auth/github/config',
      { clientId: 'demo-client-id' },
    );
    expect(demoBlocked.status).toBe(403);
    expect(demoBlocked.data.error.code).toBe('GITHUB_SETUP_UNAVAILABLE');
    expect(
      (await demoClient.get<{ githubEnabled: boolean }>('/api/auth/config')).data.githubEnabled,
    ).toBe(false);
  });

  it('ignores corrupt or unsupported auth-config.json files at startup', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'loomwork-auth-config-'));
    try {
      const file = path.join(dataDir, 'auth-config.json');
      await writeFile(file, '{not json', 'utf8');
      expect(loadConfig({ WORKLOOM_DATA_DIR: dataDir }).github.clientId).toBe('');

      await writeFile(
        file,
        JSON.stringify({ schemaVersion: 2, github: { clientId: 'file-client-id' } }),
        'utf8',
      );
      expect(loadConfig({ WORKLOOM_DATA_DIR: dataDir }).github.clientId).toBe('');

      await writeFile(
        file,
        JSON.stringify({ schemaVersion: 1, github: { clientId: 'bad id!' } }),
        'utf8',
      );
      expect(loadConfig({ WORKLOOM_DATA_DIR: dataDir }).github.clientId).toBe('');

      await writeFile(
        file,
        JSON.stringify({ schemaVersion: 1, github: { clientId: '  file-client-id  ' } }),
        'utf8',
      );
      expect(loadConfig({ WORKLOOM_DATA_DIR: dataDir }).github.clientId).toBe('file-client-id');
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});
