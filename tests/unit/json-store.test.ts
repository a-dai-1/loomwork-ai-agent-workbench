import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readJsonFile, writeJsonAtomic } from '../../src/server/storage/json-store';
import { legacyUserDataRoot, safeJoin, workspaceDataRoot } from '../../src/server/storage/paths';

const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'loomwork-store-'));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('atomic JSON storage', () => {
  it('returns a fresh fallback for a missing file and round-trips JSON', async () => {
    const dir = await tempDir();
    const file = path.join(dir, 'state.json');
    const first = await readJsonFile(file, () => ({ items: [] as string[] }));
    expect(first).toEqual({ items: [] });
    first.items.push('mutated');
    const second = await readJsonFile(file, () => ({ items: [] as string[] }));
    expect(second).toEqual({ items: [] });

    await writeJsonAtomic(file, { items: ['one', 'two'], nested: { ok: true } });
    expect(await readJsonFile(file, () => null)).toEqual({
      items: ['one', 'two'],
      nested: { ok: true },
    });
    const files = await readdir(dir);
    expect(files).toEqual(['state.json']);
  });

  it('surfaces corrupt JSON without overwriting the original file', async () => {
    const dir = await tempDir();
    const file = path.join(dir, 'broken.json');
    await writeFile(file, '{ broken', 'utf8');
    await expect(readJsonFile(file, () => ({ ok: true }))).rejects.toThrow(/Corrupt JSON/);
    expect(await readFile(file, 'utf8')).toBe('{ broken');
  });
});

describe('data path guards', () => {
  it('rejects traversal and invalid storage keys', () => {
    expect(() => safeJoin('C:/data/users/gh-1', '..', 'gh-2', 'providers.json')).toThrow(/escapes/);
    expect(() => legacyUserDataRoot('C:/data', '../gh-2')).toThrow(/Invalid legacy storage key/);
    expect(() => legacyUserDataRoot('C:/data', 'gh-123456')).not.toThrow();
    expect(() => legacyUserDataRoot('C:/data', 'demo-alex')).not.toThrow();
    expect(() => legacyUserDataRoot('C:/data', 'gh-abc')).toThrow(/Invalid legacy storage key/);
    expect(workspaceDataRoot('C:/data')).toBe(path.join(path.resolve('C:/data'), 'workspace'));
  });
});
