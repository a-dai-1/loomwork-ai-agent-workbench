import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { enUS } from '../../src/client/locales/en-US';
import { zhCN } from '../../src/client/locales/zh-CN';

function flatten(value: unknown, prefix = ''): Record<string, string> {
  const result: Record<string, string> = {};
  if (typeof value === 'string') {
    result[prefix] = value;
    return result;
  }
  if (typeof value !== 'object' || value === null) return result;
  for (const [key, child] of Object.entries(value)) {
    Object.assign(result, flatten(child, prefix ? `${prefix}.${key}` : key));
  }
  return result;
}

describe('internationalization dictionaries', () => {
  const zh = flatten(zhCN);
  const en = flatten(enUS);

  it('contain exactly the same keys in both languages', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
  });

  it('contain no empty translations', () => {
    for (const [key, value] of [...Object.entries(zh), ...Object.entries(en)]) {
      expect(value.trim(), key).not.toBe('');
    }
    expect(Object.keys(zh).length).toBeGreaterThan(180);
  });

  it('use the required placeholder set consistently', () => {
    const placeholders = (value: string): string[] =>
      [...value.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).sort();
    for (const key of Object.keys(zh)) {
      expect(placeholders(en[key]), key).toEqual(placeholders(zh[key]));
    }
  });

  it('do not rely on localStorage or sessionStorage in client code', async () => {
    const clientRoot = path.resolve('src/client');
    const entries = await readdir(clientRoot, { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !/\.(ts|tsx)$/.test(entry.name)) continue;
      const filePath = path.join(entry.parentPath, entry.name);
      const text = await readFile(filePath, 'utf8');
      expect(text, filePath).not.toMatch(/\blocalStorage\b|\bsessionStorage\b/);
    }
  });
});
