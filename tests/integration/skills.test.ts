import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Skill } from '../../src/shared/types';
import { TestClient, loginDemo } from '../helpers/http';
import { createTestHarness } from '../helpers/test-app';

async function setup(): Promise<{
  harness: Awaited<ReturnType<typeof createTestHarness>>;
  client: TestClient;
  close: () => Promise<void>;
}> {
  const harness = await createTestHarness({ authMode: 'demo' });
  const client = new TestClient(harness.baseUrl);
  await loginDemo(client, 'alex');
  return { harness, client, close: harness.close };
}

describe('skills', () => {
  it('starts empty, never seeds default skills, and ignores legacy builtin records', async () => {
    const { harness, client, close } = await setup();
    try {
      const first = await client.get<{ skills: Skill[] }>('/api/skills');
      expect(first.status).toBe(200);
      expect(first.data.skills).toEqual([]);

      const userDir = path.join(harness.dataDir, 'users', 'demo-alex');
      await mkdir(userDir, { recursive: true });
      await writeFile(
        path.join(userDir, 'skills.json'),
        JSON.stringify({
          version: 1,
          seeded: true,
          skills: [
            {
              id: 'legacy-builtin',
              name: 'meeting-brief',
              title: 'Meeting brief',
              description: 'Legacy built-in skill',
              content: '# Meeting brief',
              enabled: true,
              source: 'builtin',
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
          ],
        }),
      );
      const afterLegacy = await client.get<{ skills: Skill[] }>('/api/skills');
      expect(afterLegacy.status).toBe(200);
      expect(afterLegacy.data.skills).toEqual([]);
    } finally {
      await close();
    }
  });

  it('supports create, update, toggle, validation, and per-user isolation', async () => {
    const { harness, client, close } = await setup();
    try {
      const payload = {
        name: 'contract-review',
        title: 'Contract review',
        description: 'Review a contract and flag risky clauses.',
        content: '# Contract review\n\n1. Read the document.\n2. Flag risks.',
        enabled: true,
      };
      const created = await client.post<{ skill: Skill }>('/api/skills', payload);
      expect(created.status).toBe(201);
      expect(created.data.skill).toMatchObject({
        ...payload,
        source: 'custom',
      });
      const id = created.data.skill.id;

      const duplicate = await client.post<{ error: { code: string } }>('/api/skills', payload);
      expect(duplicate.status).toBe(409);
      expect(duplicate.data.error.code).toBe('SKILL_NAME_TAKEN');

      const badName = await client.post('/api/skills', { ...payload, name: 'Bad Name' });
      expect(badName.status).toBe(400);
      const emptyContent = await client.post('/api/skills', {
        ...payload,
        name: 'empty-one',
        content: '   ',
      });
      expect(emptyContent.status).toBe(400);
      const tooLong = await client.post('/api/skills', {
        ...payload,
        name: 'too-long',
        content: 'x'.repeat(12_001),
      });
      expect(tooLong.status).toBe(400);
      const emptyUpdate = await client.put('/api/skills/' + id, {});
      expect(emptyUpdate.status).toBe(400);

      const updated = await client.put<{ skill: Skill }>(`/api/skills/${id}`, {
        title: 'Contract review v2',
        description: 'Line one\nline two',
        enabled: false,
      });
      expect(updated.status).toBe(200);
      expect(updated.data.skill).toMatchObject({
        name: 'contract-review',
        title: 'Contract review v2',
        description: 'Line one line two',
        enabled: false,
        source: 'custom',
      });
      expect(updated.data.skill.content).toContain('# Contract review');

      const other = new TestClient(harness.baseUrl);
      await loginDemo(other, 'maya');
      const forbidden = await other.delete<{ error: { code: string } }>(`/api/skills/${id}`);
      expect(forbidden.status).toBe(404);
      expect(forbidden.data.error.code).toBe('SKILL_NOT_FOUND');
      expect((await other.get<{ skills: Skill[] }>('/api/skills')).data.skills).toEqual([]);

      expect((await client.delete(`/api/skills/${id}`)).status).toBe(204);
      const gone = await client.put<{ error: { code: string } }>(`/api/skills/${id}`, {
        enabled: true,
      });
      expect(gone.status).toBe(404);
      expect(gone.data.error.code).toBe('SKILL_NOT_FOUND');
    } finally {
      await close();
    }
  });
});
