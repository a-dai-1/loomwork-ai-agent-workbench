import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildSystemPrompt,
  INTERNAL_MCP_TOOL_POLICY,
  INTERNAL_TOOL_POLICY_MARKER,
} from '../../src/server/chat/prompt-policy';
import type { Skill } from '../../src/shared/types';

const skill: Skill = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'demo-skill',
  title: 'Demo skill',
  description: 'A small test skill.',
  content: 'Secret skill body',
  enabled: true,
  source: 'custom',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('internal MCP tool policy', () => {
  it('is injected only when MCP tools are present', () => {
    const withoutMcp = buildSystemPrompt({ skills: [], hasMcpTools: false });
    expect(withoutMcp).not.toContain(INTERNAL_TOOL_POLICY_MARKER);
    expect(withoutMcp).not.toContain('Internal tool-use policy');

    const withMcp = buildSystemPrompt({ skills: [], hasMcpTools: true });
    expect(withMcp).toContain(INTERNAL_TOOL_POLICY_MARKER);
    expect(withMcp).toContain(INTERNAL_MCP_TOOL_POLICY);
    expect(withMcp).toMatch(/never invent tool names/i);
  });

  it('lists only enabled skill metadata and never injects skill bodies', () => {
    const prompt = buildSystemPrompt({ skills: [skill], hasMcpTools: false });
    expect(prompt).toContain('demo-skill');
    expect(prompt).toContain('Demo skill');
    expect(prompt).toContain('A small test skill.');
    expect(prompt).not.toContain('Secret skill body');
    expect(prompt).toContain('load_skill');
  });

  it('does not ship the policy in any client source file', async () => {
    const clientRoot = path.resolve('src/client');
    const entries = await readdir(clientRoot, { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!/\.(ts|tsx|css|html)$/.test(entry.name)) continue;
      const filePath = path.join(entry.parentPath, entry.name);
      const text = await readFile(filePath, 'utf8');
      expect(text, filePath).not.toContain(INTERNAL_TOOL_POLICY_MARKER);
      expect(text, filePath).not.toContain('Internal tool-use policy');
    }
  });
});
