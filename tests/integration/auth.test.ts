import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeGitHub, type FakeGitHubUser } from '../helpers/fake-github';
import { TestClient } from '../helpers/http';
import { createTestHarness, type TestHarness } from '../helpers/test-app';

const ALICE: FakeGitHubUser = {
  id: 111111,
  login: 'alice',
  name: 'Alice Example',
  avatar_url: 'https://avatars.githubusercontent.com/u/111111',
};
const BOB: FakeGitHubUser = { id: 222222, login: 'bob', name: 'Bob Example' };

const PROVIDER = {
  name: 'Alice Provider',
  baseUrl: 'https://models.example.test/v1',
  apiKey: 'sk-alice-secret-value-123',
  models: ['model-a'],
  defaultModel: 'model-a',
};

async function loginWithGitHub(
  harness: TestHarness,
  fake: FakeGitHub,
  client: TestClient,
  user: FakeGitHubUser,
): Promise<Record<string, unknown>> {
  fake.queue.push(user);
  const start = await client.post<{ flowId: string; userCode: string }>('/api/auth/github/start');
  expect(start.status).toBe(200);
  const poll = await client.post<Record<string, unknown>>('/api/auth/github/poll', {
    flowId: start.data.flowId,
  });
  expect(poll.status).toBe(200);
  expect(poll.data.status).toBe('authenticated');
  expect(harness.baseUrl).toContain('127.0.0.1');
  return poll.data;
}

describe('GitHub identity and local sessions', () => {
  let fake: FakeGitHub;
  let harness: TestHarness;

  beforeEach(async () => {
    fake = await new FakeGitHub().start();
    harness = await createTestHarness({
      authMode: 'github',
      github: { oauthBase: fake.baseUrl, apiBase: fake.baseUrl },
    });
  });

  afterEach(async () => {
    await harness.close();
    await fake.close();
  });

  it('completes Device Flow, handles pending polls, and stores only token hashes', async () => {
    const client = new TestClient(harness.baseUrl);
    const config = await client.get<{
      githubEnabled: boolean;
      demoEnabled: boolean;
      demoProfiles: unknown[];
    }>('/api/auth/config');
    expect(config.status).toBe(200);
    expect(config.data).toEqual({
      githubEnabled: true,
      googleEnabled: false,
      demoEnabled: false,
      demoProfiles: [],
    });
    expect(config.text).not.toContain('test-client-id');

    fake.queue.push(ALICE);
    fake.pendingPolls = 1;
    const start = await client.post<Record<string, unknown>>('/api/auth/github/start');
    expect(start.status).toBe(200);
    expect(start.data).toMatchObject({
      userCode: 'TEST-1',
      expiresIn: 900,
      interval: 0,
    });
    expect(start.data.flowId).toMatch(/^[0-9a-f-]{36}$/);
    expect(start.data).not.toHaveProperty('device_code');
    expect(start.text).not.toContain('device-code-1');
    expect(fake.lastDeviceForm?.get('client_id')).toBe('test-client-id');
    expect(fake.lastDeviceForm?.get('scope')).toBe('read:user');
    expect(fake.lastDeviceForm?.has('client_secret')).toBe(false);

    const pending = await client.post<{ status: string }>('/api/auth/github/poll', {
      flowId: start.data.flowId,
    });
    expect(pending.status).toBe(200);
    expect(pending.data).toEqual({ status: 'pending' });
    expect(pending.headers.getSetCookie()).toHaveLength(0);

    const done = await client.post<{
      status: string;
      user: { id: string; login: string; name: string; provider: string };
      authConfig: { githubEnabled: boolean };
    }>('/api/auth/github/poll', { flowId: start.data.flowId });
    expect(done.status).toBe(200);
    expect(done.data.status).toBe('authenticated');
    expect(done.data.user).toMatchObject({
      id: 'github:111111',
      login: 'alice',
      name: 'Alice Example',
      provider: 'github',
    });
    expect(done.data.authConfig.githubEnabled).toBe(true);
    const setCookie = done.headers.getSetCookie().join('; ');
    expect(setCookie).toContain('workloom_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/');
    expect(done.text).not.toContain('fake-access-token-1');
    const rawToken = setCookie.match(/workloom_session=([^;]+)/)?.[1] ?? '';
    expect(rawToken.length).toBeGreaterThan(30);

    const sessionsFile = await readFile(path.join(harness.dataDir, 'sessions.json'), 'utf8');
    expect(sessionsFile).not.toContain(rawToken);
    expect(sessionsFile).not.toContain('fake-access-token-1');
    expect(sessionsFile).toContain('tokenHash');

    const me = await client.get<{ user: { id: string } }>('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.data.user.id).toBe('github:111111');
    expect((await client.get('/api/providers')).status).toBe(200);

    const replay = await client.post<{ status: string }>('/api/auth/github/poll', {
      flowId: start.data.flowId,
    });
    expect(replay.data).toEqual({ status: 'expired' });
    expect(fake.pollCount).toBe(2);
    expect(fake.userCount).toBe(1);
    expect(fake.lastTokenForm?.get('grant_type')).toBe(
      'urn:ietf:params:oauth:grant-type:device_code',
    );
    expect(fake.lastTokenForm?.has('client_secret')).toBe(false);
    expect(fake.lastDeviceForm?.get('scope')).not.toContain('email');

    const logout = await client.post('/api/auth/logout');
    expect(logout.status).toBe(204);
    const afterLogout = await client.get<{ error: { code: string } }>('/api/providers');
    expect(afterLogout.status).toBe(401);
    expect(afterLogout.data.error.code).toBe('AUTH_REQUIRED');
  });

  it('keeps providers isolated by GitHub numeric id and survives a username rename', async () => {
    const aliceClient = new TestClient(harness.baseUrl);
    const bobClient = new TestClient(harness.baseUrl);
    await loginWithGitHub(harness, fake, aliceClient, ALICE);
    await loginWithGitHub(harness, fake, bobClient, BOB);

    const created = await aliceClient.post<{
      providers: Array<{ id: string; hasApiKey: boolean; apiKey?: string }>;
      activeProviderId: string;
    }>('/api/providers', PROVIDER);
    expect(created.status).toBe(201);
    expect(created.text).not.toContain(PROVIDER.apiKey);
    expect(created.text).not.toContain('"apiKey"');
    expect(created.data.providers[0].hasApiKey).toBe(true);
    const providerId = created.data.providers[0].id;

    const bobProviders = await bobClient.get<{ providers: unknown[] }>('/api/providers');
    expect(bobProviders.status).toBe(200);
    expect(bobProviders.data.providers).toEqual([]);
    const bobDelete = await bobClient.delete<{ error: { code: string } }>(
      `/api/providers/${providerId}`,
    );
    expect(bobDelete.status).toBe(404);
    expect(bobDelete.data.error.code).toBe('PROVIDER_NOT_FOUND');
    const bobUpdate = await bobClient.put<{ error: { code: string } }>(
      `/api/providers/${providerId}`,
      { ...PROVIDER, name: 'Stolen', apiKey: undefined },
    );
    expect(bobUpdate.status).toBe(404);
    expect(
      (await bobClient.get<{ providers: unknown[] }>('/api/providers')).data.providers,
    ).toEqual([]);

    const userDirs = await readdir(path.join(harness.dataDir, 'users'));
    expect(userDirs.sort()).toEqual(['gh-111111', 'gh-222222']);
    const aliceFile = await readFile(
      path.join(harness.dataDir, 'users', 'gh-111111', 'providers.json'),
      'utf8',
    );
    expect(aliceFile).toContain(PROVIDER.apiKey);
    await expect(
      readFile(path.join(harness.dataDir, 'users', 'gh-222222', 'providers.json'), 'utf8'),
    ).rejects.toThrow();

    await aliceClient.post('/api/auth/logout');
    const renamed = new TestClient(harness.baseUrl);
    await loginWithGitHub(harness, fake, renamed, {
      ...ALICE,
      login: 'alice-renamed',
      name: 'Alice New',
    });
    const afterRename = await renamed.get<{
      providers: Array<{ id: string; hasApiKey: boolean }>;
    }>('/api/providers');
    expect(afterRename.status).toBe(200);
    expect(afterRename.data.providers.map((provider) => provider.id)).toEqual([providerId]);
    expect(afterRename.data.providers[0].hasApiKey).toBe(true);
    const me = await renamed.get<{ user: { id: string; login: string; name: string } }>(
      '/api/auth/me',
    );
    expect(me.data.user).toMatchObject({
      id: 'github:111111',
      login: 'alice-renamed',
      name: 'Alice New',
    });
  });

  it('requires authentication and rejects cross-site mutations and oversized bodies', async () => {
    const anonymous = new TestClient(harness.baseUrl);
    const providers = await anonymous.get<{ error: { code: string } }>('/api/providers');
    expect(providers.status).toBe(401);
    expect(providers.data.error.code).toBe('AUTH_REQUIRED');
    expect((await anonymous.get('/api/auth/me')).status).toBe(401);
    expect((await anonymous.post('/api/auth/logout')).status).toBe(401);
    expect((await anonymous.get('/api/health')).status).toBe(200);

    const client = new TestClient(harness.baseUrl);
    await loginWithGitHub(harness, fake, client, ALICE);

    const crossOrigin = await client.post<{ error: { code: string } }>('/api/providers', PROVIDER, {
      Origin: 'http://evil.example',
    });
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.data.error.code).toBe('CSRF_REJECTED');

    const crossSite = await client.post<{ error: { code: string } }>('/api/providers', PROVIDER, {
      'Sec-Fetch-Site': 'cross-site',
    });
    expect(crossSite.status).toBe(403);
    expect(crossSite.data.error.code).toBe('CSRF_REJECTED');

    const sameOrigin = await client.post('/api/providers', PROVIDER, {
      Origin: harness.baseUrl,
      'Sec-Fetch-Site': 'same-origin',
    });
    expect(sameOrigin.status).toBe(201);

    const huge = await client.post<{ error: { code: string } }>('/api/providers', {
      ...PROVIDER,
      name: 'x'.repeat(1_200_000),
    });
    expect(huge.status).toBe(413);
    expect(huge.data.error.code).toBe('PAYLOAD_TOO_LARGE');

    const rawBadJson = await fetch(`${harness.baseUrl}/api/providers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: client.cookieHeader(),
      },
      body: '{not json',
    });
    expect(rawBadJson.status).toBe(400);
    expect(((await rawBadJson.json()) as { error: { code: string } }).error.code).toBe(
      'VALIDATION_ERROR',
    );
  });
});

describe('explicit preview mode', () => {
  it('disables GitHub, isolates demo profiles, and does not seed skills', async () => {
    const fake = await new FakeGitHub().start();
    const harness = await createTestHarness({ authMode: 'demo' });
    try {
      const anonymous = new TestClient(harness.baseUrl);
      const config = await anonymous.get<{
        githubEnabled: boolean;
        googleEnabled: boolean;
        demoEnabled: boolean;
        demoProfiles: Array<{ key: string }>;
      }>('/api/auth/config');
      expect(config.data.githubEnabled).toBe(false);
      expect(config.data.googleEnabled).toBe(false);
      expect(config.data.demoEnabled).toBe(true);
      expect(config.data.demoProfiles.map((profile) => profile.key)).toEqual(['alex', 'maya']);
      const githubStart = await anonymous.post<{ error: { code: string } }>(
        '/api/auth/github/start',
      );
      expect(githubStart.status).toBe(503);
      expect(githubStart.data.error.code).toBe('GITHUB_NOT_CONFIGURED');
      const googleStart = await anonymous.post<{ error: { code: string } }>(
        '/api/auth/google/start',
      );
      expect(googleStart.status).toBe(503);
      expect(googleStart.data.error.code).toBe('GOOGLE_NOT_CONFIGURED');

      const alex = new TestClient(harness.baseUrl);
      const login = await alex.post<{ user: { id: string; provider: string } }>('/api/auth/demo', {
        profile: 'alex',
      });
      expect(login.status).toBe(200);
      expect(login.data.user).toMatchObject({ id: 'demo:alex', provider: 'demo' });
      const zhSkills = await alex.get<{ skills: Array<{ title: string }> }>('/api/skills');
      expect(zhSkills.data.skills).toEqual([]);

      const maya = new TestClient(harness.baseUrl);
      await maya.post('/api/auth/demo', { profile: 'maya' });
      const mayaSkills = await maya.get<{ skills: Array<{ title: string }> }>('/api/skills');
      expect(mayaSkills.data.skills).toEqual([]);

      const badProfile = await anonymous.post<{ error: { code: string } }>('/api/auth/demo', {
        profile: 'mallory',
      });
      expect(badProfile.status).toBe(400);
      expect(badProfile.data.error.code).toBe('VALIDATION_ERROR');

      const dirs = await readdir(path.join(harness.dataDir, 'users'));
      expect(dirs.sort()).toEqual(['demo-alex', 'demo-maya']);
      expect(fake.startCount).toBe(0);
    } finally {
      await harness.close();
      await fake.close();
    }
  });
});
