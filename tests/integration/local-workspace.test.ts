import { access, mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProvidersState, Skill } from '../../src/shared/types';
import { ensureLocalWorkspace } from '../../src/server/workspace';
import { TestClient } from '../helpers/http';
import { createTestHarness } from '../helpers/test-app';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function tempDataDir(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'loomwork-local-workspace-'));
  tempDirs.push(directory);
  return directory;
}

function legacyProviders(name: string, id: string): string {
  return JSON.stringify({
    version: 1,
    providers: [
      {
        id,
        name,
        baseUrl: 'http://127.0.0.1:9/v1',
        apiKey: `sk-${id}`,
        models: ['local-model'],
        defaultModel: 'local-model',
        createdAt: '2026-12-29T00:00:00.000Z',
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
    ],
    activeProviderId: id,
    activeModel: 'local-model',
  });
}

describe('single local workspace', () => {
  it('opens without sign-in and shares providers and skills across local clients', async () => {
    const harness = await createTestHarness();
    try {
      const first = new TestClient(harness.baseUrl);
      expect((await first.get('/api/health')).status).toBe(200);
      expect((await first.get('/api/auth/config')).status).toBe(404);
      expect((await first.get('/api/auth/me')).status).toBe(404);
      expect((await first.post('/api/auth/demo', { profile: 'alex' })).status).toBe(404);

      const initial = await first.get<ProvidersState>('/api/providers');
      expect(initial.status).toBe(200);
      expect(initial.data.providers).toEqual([]);

      const created = await first.post<ProvidersState>('/api/providers', {
        name: 'Local provider',
        baseUrl: 'http://127.0.0.1:9/v1',
        apiKey: 'sk-local-secret',
        models: ['local-model'],
        defaultModel: 'local-model',
      });
      expect(created.status).toBe(201);
      expect(created.text).not.toContain('sk-local-secret');

      const second = new TestClient(harness.baseUrl);
      const shared = await second.get<ProvidersState>('/api/providers');
      expect(shared.status).toBe(200);
      expect(shared.data.providers.map((provider) => provider.name)).toEqual(['Local provider']);

      const createdSkill = await first.post<{ skill: Skill }>('/api/skills', {
        name: 'local-skill',
        title: 'Local skill',
        description: 'Shared local skill',
        content: '# Local skill',
        enabled: true,
      });
      expect(createdSkill.status).toBe(201);
      const sharedSkills = await second.get<{ skills: Skill[] }>('/api/skills');
      expect(sharedSkills.data.skills.map((skill) => skill.name)).toEqual(['local-skill']);

      const stored = JSON.parse(
        await readFile(path.join(harness.dataDir, 'workspace', 'providers.json'), 'utf8'),
      ) as { providers: Array<{ apiKey: string }> };
      expect(stored.providers[0].apiKey).toBe('sk-local-secret');
      await expect(access(path.join(harness.dataDir, 'users'))).rejects.toThrow();
      await expect(access(path.join(harness.dataDir, 'sessions.json'))).rejects.toThrow();
      await expect(access(path.join(harness.dataDir, 'auth-config.json'))).rejects.toThrow();
    } finally {
      await harness.close();
    }
  });

  it('migrates the most recently used legacy profile and keeps the original files', async () => {
    const dataDir = await tempDataDir();
    const olderRoot = path.join(dataDir, 'users', 'gh-111111');
    const latestRoot = path.join(dataDir, 'users', 'gh-222222');
    await mkdir(path.join(olderRoot, 'workspace'), { recursive: true });
    await mkdir(path.join(latestRoot, 'workspace', 'notes'), { recursive: true });
    await writeFile(
      path.join(olderRoot, 'providers.json'),
      legacyProviders('Older provider', '11111111-1111-4111-8111-111111111111'),
      'utf8',
    );
    await writeFile(
      path.join(latestRoot, 'providers.json'),
      legacyProviders('Latest provider', '22222222-2222-4222-8222-222222222222'),
      'utf8',
    );
    await writeFile(
      path.join(latestRoot, 'workspace', 'notes', 'hello.txt'),
      'legacy file',
      'utf8',
    );
    await writeFile(
      path.join(dataDir, 'users.json'),
      JSON.stringify({
        version: 1,
        users: [
          { storageKey: 'gh-111111', lastLoginAt: '2026-12-29T08:00:00.000Z' },
          { storageKey: 'gh-222222', lastLoginAt: '2026-12-30T08:00:00.000Z' },
        ],
      }),
      'utf8',
    );

    const harness = await createTestHarness({ dataDir, cleanup: true });
    try {
      const client = new TestClient(harness.baseUrl);
      const state = await client.get<ProvidersState>('/api/providers');
      expect(state.status).toBe(200);
      expect(state.data.providers.map((provider) => provider.name)).toEqual(['Latest provider']);
      expect(state.data.providers[0].hasApiKey).toBe(true);
      expect(
        await readFile(path.join(dataDir, 'workspace', 'workspace', 'notes', 'hello.txt'), 'utf8'),
      ).toBe('legacy file');
      expect(await readFile(path.join(olderRoot, 'providers.json'), 'utf8')).toContain(
        'Older provider',
      );
      expect(await readFile(path.join(latestRoot, 'providers.json'), 'utf8')).toContain(
        'Latest provider',
      );
      expect(
        (await readdir(dataDir)).some((name) => name.startsWith('.workspace-migrating-')),
      ).toBe(false);
    } finally {
      await harness.close();
    }
  });

  it('does not overwrite an existing workspace and falls back to directory recency', async () => {
    const dataDir = await tempDataDir();
    await mkdir(path.join(dataDir, 'users', 'gh-1'), { recursive: true });
    await mkdir(path.join(dataDir, 'users', 'gh-2'), { recursive: true });
    await writeFile(path.join(dataDir, 'users', 'gh-1', 'providers.json'), 'older', 'utf8');
    await writeFile(path.join(dataDir, 'users', 'gh-2', 'providers.json'), 'newer', 'utf8');
    await writeFile(path.join(dataDir, 'users.json'), '{corrupt', 'utf8');
    const older = new Date('2026-12-28T00:00:00.000Z');
    const newer = new Date('2026-12-30T00:00:00.000Z');
    await utimes(path.join(dataDir, 'users', 'gh-1'), older, older);
    await utimes(path.join(dataDir, 'users', 'gh-2'), newer, newer);

    const first = await ensureLocalWorkspace(dataDir);
    expect(first.migratedFrom).toBe('gh-2');
    expect(await readFile(path.join(first.root, 'providers.json'), 'utf8')).toBe('newer');

    await writeFile(path.join(first.root, 'providers.json'), 'current workspace', 'utf8');
    const second = await ensureLocalWorkspace(dataDir);
    expect(second.migratedFrom).toBeNull();
    expect(await readFile(path.join(first.root, 'providers.json'), 'utf8')).toBe(
      'current workspace',
    );
    expect(await readFile(path.join(dataDir, 'users', 'gh-1', 'providers.json'), 'utf8')).toBe(
      'older',
    );
  });
});
