import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeGoogle, type FakeGoogleUser } from '../helpers/fake-google';
import { TestClient } from '../helpers/http';
import { createTestHarness, type TestHarness } from '../helpers/test-app';

const CLIENT_ID = 'google-test-client-id';
const CHROME_USER: FakeGoogleUser = {
  sub: '100000000000000000001',
  email: 'chrome.tester@example.test',
  name: 'Chrome Tester',
  picture: 'https://lh3.googleusercontent.com/a/test-avatar',
};

async function authorize(authUrl: string): Promise<Response> {
  const auth = await fetch(authUrl, { redirect: 'manual' });
  expect(auth.status).toBe(302);
  const callbackUrl = auth.headers.get('location') ?? '';
  expect(callbackUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/auth\/google\/callback\?/);
  return fetch(callbackUrl);
}

async function loginWithGoogle(
  fake: FakeGoogle,
  client: TestClient,
  user: FakeGoogleUser,
): Promise<Record<string, unknown>> {
  fake.queue.push(user);
  const start = await client.post<{ flowId: string; authUrl: string }>('/api/auth/google/start');
  expect(start.status).toBe(200);
  const callback = await authorize(start.data.authUrl);
  expect(callback.status).toBe(200);
  const poll = await client.post<Record<string, unknown>>('/api/auth/google/poll', {
    flowId: start.data.flowId,
  });
  expect(poll.status).toBe(200);
  expect(poll.data.status).toBe('authenticated');
  return poll.data;
}

describe('Google OAuth sign-in via system browser', () => {
  let fake: FakeGoogle;
  let harness: TestHarness;

  beforeEach(async () => {
    fake = await new FakeGoogle({ clientId: CLIENT_ID }).start();
    harness = await createTestHarness({
      authMode: 'github',
      google: {
        clientId: CLIENT_ID,
        authBase: fake.baseUrl,
        tokenBase: fake.baseUrl,
        userinfoBase: fake.baseUrl,
      },
    });
  });

  afterEach(async () => {
    await harness.close();
    await fake.close();
  });

  it('completes Authorization Code + PKCE, creates a local session, and never persists tokens', async () => {
    const client = new TestClient(harness.baseUrl);
    const config = await client.get<{
      githubEnabled: boolean;
      googleEnabled: boolean;
      demoEnabled: boolean;
      demoProfiles: unknown[];
    }>('/api/auth/config');
    expect(config.status).toBe(200);
    expect(config.data).toEqual({
      githubEnabled: true,
      googleEnabled: true,
      demoEnabled: false,
      demoProfiles: [],
    });
    expect(config.text).not.toContain(CLIENT_ID);

    fake.queue.push(CHROME_USER);
    const start = await client.post<{
      flowId: string;
      authUrl: string;
      expiresIn: number;
      interval: number;
      waitTimeoutMs: number;
    }>('/api/auth/google/start');
    expect(start.status).toBe(200);
    expect(start.data.flowId).toMatch(/^[0-9a-f-]{36}$/);
    expect(start.data.expiresIn).toBe(600);
    expect(start.data.interval).toBe(1);
    expect(start.data.waitTimeoutMs).toBe(120_000);
    expect(start.text).not.toContain('client_secret');
    expect(fake.authorizationRequests).toBe(0);

    const authUrl = new URL(start.data.authUrl);
    expect(`${authUrl.origin}${authUrl.pathname}`).toBe(`${fake.baseUrl}/o/oauth2/v2/auth`);
    expect(authUrl.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(authUrl.searchParams.get('redirect_uri')).toBe(
      `${harness.baseUrl}/api/auth/google/callback`,
    );
    expect(authUrl.searchParams.get('response_type')).toBe('code');
    expect(authUrl.searchParams.get('scope')).toBe('openid email profile');
    expect(authUrl.searchParams.get('prompt')).toBe('select_account');
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
    const challenge = authUrl.searchParams.get('code_challenge') ?? '';
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(authUrl.searchParams.has('client_secret')).toBe(false);

    const pending = await client.post<{ status: string }>('/api/auth/google/poll', {
      flowId: start.data.flowId,
    });
    expect(pending.status).toBe(200);
    expect(pending.data).toEqual({ status: 'pending' });
    expect(pending.headers.getSetCookie()).toHaveLength(0);

    const callback = await authorize(start.data.authUrl);
    expect(callback.status).toBe(200);
    const callbackHtml = await callback.text();
    expect(callbackHtml).toContain('Google 登录成功');
    expect(callbackHtml).not.toContain('fake-google-access-token');
    expect(callback.headers.getSetCookie()).toHaveLength(0);
    expect(fake.authorizationRequests).toBe(1);
    expect(fake.tokenRequests).toBe(1);
    expect(fake.userinfoRequests).toBe(1);
    expect(fake.lastAuthParams?.get('state')).toBeTruthy();
    expect(fake.lastTokenForm?.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(
      createHash('sha256')
        .update(fake.lastTokenForm?.get('code_verifier') ?? '')
        .digest('base64url'),
    ).toBe(challenge);
    expect(fake.lastTokenForm?.get('redirect_uri')).toBe(
      `${harness.baseUrl}/api/auth/google/callback`,
    );
    expect(fake.lastTokenForm?.get('client_id')).toBe(CLIENT_ID);
    expect(fake.lastTokenForm?.has('client_secret')).toBe(false);
    expect(fake.lastUserinfoAuthorization).toMatch(/^Bearer fake-google-access-token-\d+$/);

    const done = await client.post<{
      status: string;
      user: { id: string; provider: string; login: string; name: string; avatarUrl: string };
      authConfig: { githubEnabled: boolean; googleEnabled: boolean };
    }>('/api/auth/google/poll', { flowId: start.data.flowId });
    expect(done.status).toBe(200);
    expect(done.data.status).toBe('authenticated');
    expect(done.data.user).toMatchObject({
      id: `google:${CHROME_USER.sub}`,
      provider: 'google',
      login: CHROME_USER.email,
      name: CHROME_USER.name,
      avatarUrl: CHROME_USER.picture,
    });
    expect(done.data.authConfig).toMatchObject({ githubEnabled: true, googleEnabled: true });
    const setCookie = done.headers.getSetCookie().join('; ');
    expect(setCookie).toContain('workloom_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/');
    expect(done.text).not.toContain('fake-google-access-token');

    const sessionsFile = await readFile(path.join(harness.dataDir, 'sessions.json'), 'utf8');
    expect(sessionsFile).not.toContain('fake-google-access-token');
    expect((await client.get('/api/providers')).status).toBe(200);
    const usersFile = await readFile(path.join(harness.dataDir, 'users.json'), 'utf8');
    expect(usersFile).toContain(`google:${CHROME_USER.sub}`);
    expect(usersFile).toContain(`"storageKey": "google-${CHROME_USER.sub}"`);

    const replay = await client.post<{ status: string }>('/api/auth/google/poll', {
      flowId: start.data.flowId,
    });
    expect(replay.data).toEqual({ status: 'expired' });
    const logout = await client.post('/api/auth/logout');
    expect(logout.status).toBe(204);
    expect((await client.get('/api/providers')).status).toBe(401);
  });

  it('supports an optional desktop client secret without exposing it to the browser', async () => {
    const secret = 'desktop-client-secret-value';
    const secretFake = await new FakeGoogle({ clientId: CLIENT_ID, clientSecret: secret }).start();
    const secretHarness = await createTestHarness({
      authMode: 'github',
      github: { clientId: '' },
      google: {
        clientId: CLIENT_ID,
        clientSecret: secret,
        authBase: secretFake.baseUrl,
        tokenBase: secretFake.baseUrl,
        userinfoBase: secretFake.baseUrl,
      },
    });
    try {
      const client = new TestClient(secretHarness.baseUrl);
      const config = await client.get<{ githubEnabled: boolean; googleEnabled: boolean }>(
        '/api/auth/config',
      );
      expect(config.data).toMatchObject({ githubEnabled: false, googleEnabled: true });
      expect(config.text).not.toContain(secret);
      secretFake.queue.push(CHROME_USER);
      const start = await client.post<{ flowId: string; authUrl: string }>(
        '/api/auth/google/start',
      );
      expect(start.text).not.toContain(secret);
      expect(new URL(start.data.authUrl).searchParams.has('client_secret')).toBe(false);
      expect((await authorize(start.data.authUrl)).status).toBe(200);
      const done = await client.post<{ status: string }>('/api/auth/google/poll', {
        flowId: start.data.flowId,
      });
      expect(done.data.status).toBe('authenticated');
      expect(secretFake.lastTokenForm?.get('client_secret')).toBe(secret);
      expect(done.text).not.toContain(secret);
    } finally {
      await secretHarness.close();
      await secretFake.close();
    }
  });

  it('handles denial, invalid state, and token exchange failure without creating a session', async () => {
    const client = new TestClient(harness.baseUrl);

    fake.queue.push(CHROME_USER);
    const deniedStart = await client.post<{ flowId: string; authUrl: string }>(
      '/api/auth/google/start',
    );
    fake.nextAuthorizationError = 'access_denied';
    const deniedCallback = await authorize(deniedStart.data.authUrl);
    expect(deniedCallback.status).toBe(200);
    expect(await deniedCallback.text()).toContain('已取消 Google 登录');
    const deniedPoll = await client.post<{ status: string }>('/api/auth/google/poll', {
      flowId: deniedStart.data.flowId,
    });
    expect(deniedPoll.data).toEqual({ status: 'denied' });
    expect(deniedPoll.headers.getSetCookie()).toHaveLength(0);
    const deniedReplay = await client.post<{ status: string }>('/api/auth/google/poll', {
      flowId: deniedStart.data.flowId,
    });
    expect(deniedReplay.data).toEqual({ status: 'expired' });

    fake.queue.push(CHROME_USER);
    const failedStart = await client.post<{ flowId: string; authUrl: string }>(
      '/api/auth/google/start',
    );
    fake.failNextToken = true;
    const failedCallback = await authorize(failedStart.data.authUrl);
    expect(failedCallback.status).toBe(502);
    expect(await failedCallback.text()).toContain('Google 登录未完成');
    const failedPoll = await client.post<{ status: string }>('/api/auth/google/poll', {
      flowId: failedStart.data.flowId,
    });
    expect(failedPoll.data).toEqual({ status: 'error' });
    expect(failedPoll.headers.getSetCookie()).toHaveLength(0);

    const forged = await fetch(
      `${harness.baseUrl}/api/auth/google/callback?state=not-a-real-state&code=fake`,
    );
    expect(forged.status).toBe(400);
    expect(await forged.text()).toContain('登录请求无效或已过期');
    expect((await client.get('/api/auth/me')).status).toBe(401);
  });

  it('isolates users by Google subject and ignores profile renames for data ownership', async () => {
    const alice = new TestClient(harness.baseUrl);
    const bob = new TestClient(harness.baseUrl);
    await loginWithGoogle(fake, alice, CHROME_USER);
    const BOB: FakeGoogleUser = {
      sub: '100000000000000000002',
      email: 'bob.google@example.test',
      name: 'Bob Google',
    };
    await loginWithGoogle(fake, bob, BOB);

    const created = await alice.post<{ providers: Array<{ id: string }> }>('/api/providers', {
      name: 'Chrome Provider',
      baseUrl: 'https://models.example.test/v1',
      models: ['model-a'],
      defaultModel: 'model-a',
    });
    expect(created.status).toBe(201);
    const providerId = created.data.providers[0].id;
    expect((await bob.get<{ providers: unknown[] }>('/api/providers')).data.providers).toEqual([]);
    expect((await bob.delete(`/api/providers/${providerId}`)).status).toBe(404);

    await alice.post('/api/auth/logout');
    const renamed = new TestClient(harness.baseUrl);
    await loginWithGoogle(fake, renamed, {
      ...CHROME_USER,
      email: 'renamed.chrome@example.test',
      name: 'Chrome Renamed',
    });
    const providers = await renamed.get<{ providers: Array<{ id: string }> }>('/api/providers');
    expect(providers.data.providers.map((provider) => provider.id)).toEqual([providerId]);
    const me = await renamed.get<{ user: { id: string; login: string; name: string } }>(
      '/api/auth/me',
    );
    expect(me.data.user).toMatchObject({
      id: `google:${CHROME_USER.sub}`,
      login: 'renamed.chrome@example.test',
      name: 'Chrome Renamed',
    });
  });
});
