import { describe, expect, it } from 'vitest';
import {
  parseSkillMarkdown,
  serializeSkillMarkdown,
  slugifySkillName,
} from '../../src/shared/skill-markdown';

describe('SKILL.md parsing', () => {
  it('parses frontmatter with quoted values', () => {
    const parsed = parseSkillMarkdown(
      [
        '---',
        'name: "weekly-update"',
        'title: "Weekly update: product"',
        'description: \'A concise "weekly" recap\'',
        '---',
        '',
        '# Steps',
        '',
        'Do the thing.',
      ].join('\n'),
    );
    expect(parsed).toEqual({
      name: 'weekly-update',
      title: 'Weekly update: product',
      description: 'A concise "weekly" recap',
      content: '# Steps\n\nDo the thing.',
    });
  });

  it('derives an identifier from the filename when frontmatter is absent', () => {
    const parsed = parseSkillMarkdown('Use this to review a contract.', 'Contract Review.md');
    expect(parsed).not.toBeNull();
    expect(parsed?.name).toBe('contract-review');
    expect(parsed?.title).toBe('Contract Review');
    expect(parsed?.content).toBe('Use this to review a contract.');
  });

  it('returns null for an empty instruction body', () => {
    expect(parseSkillMarkdown('---\nname: empty-skill\n---\n   \n')).toBeNull();
    expect(parseSkillMarkdown('')).toBeNull();
  });

  it('round-trips exported skills and normalizes unsafe names', () => {
    const markdown = serializeSkillMarkdown({
      name: 'meeting-brief',
      title: '会议纪要',
      description: 'Turn notes into actions.',
      content: '# 步骤\n\n1. Read.\n2. Summarize.',
    });
    const parsed = parseSkillMarkdown(markdown, 'fallback');
    expect(parsed).toEqual({
      name: 'meeting-brief',
      title: '会议纪要',
      description: 'Turn notes into actions.',
      content: '# 步骤\n\n1. Read.\n2. Summarize.',
    });
    expect(slugifySkillName('  Hello, World!!  ')).toBe('hello-world');
    expect(slugifySkillName('123 go')).toBe('skill-123-go');
    expect(slugifySkillName('周一例会')).toBe('');
    expect(slugifySkillName('resume_optimizer')).toBe('resume_optimizer');
  });
});
