import { LIMITS, SKILL_NAME_PATTERN } from './constants';

export interface ParsedSkillMarkdown {
  name: string;
  title: string;
  description: string;
  content: string;
}

/** Convert arbitrary text into a stable, model-friendly skill identifier. */
export function slugifySkillName(input: string): string {
  const base = input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, LIMITS.skillNameChars);

  if (!base) return '';
  const withPrefix = /^[a-z]/.test(base) ? base : `skill-${base}`;
  return withPrefix.length >= 2
    ? withPrefix.slice(0, LIMITS.skillNameChars)
    : `${withPrefix}-skill`;
}

function unquoteYamlScalar(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return typeof parsed === 'string' ? parsed : trimmed.slice(1, -1);
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

/**
 * Parse a SKILL.md document. Frontmatter is optional; if no identifier is
 * present, the optional fallback name (for example the uploaded file name) is
 * slugified. Returns null when the document has no instruction body.
 */
export function parseSkillMarkdown(raw: string, fallbackName = ''): ParsedSkillMarkdown | null {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  let frontmatter = '';
  let body = text;
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  if (match) {
    frontmatter = match[1];
    body = text.slice(match[0].length);
  }

  const fields: Record<string, string> = {};
  for (const line of frontmatter.split('\n')) {
    const pair = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim());
    if (!pair) continue;
    fields[pair[1].toLowerCase()] = unquoteYamlScalar(pair[2]);
  }

  const content = body.trim();
  if (!content) return null;

  const rawName = fields.name || fallbackName.replace(/\.(md|markdown|txt)$/i, '');
  const slug = slugifySkillName(rawName);
  const name = SKILL_NAME_PATTERN.test(slug) ? slug : '';
  const title = (fields.title || fields.name || rawName || name)
    .trim()
    .slice(0, LIMITS.skillTitleChars);
  const description = (fields.description || '').replace(/\s+/g, ' ').trim();

  return {
    name,
    title,
    description: description.slice(0, LIMITS.skillDescriptionChars),
    content: content.slice(0, LIMITS.skillContentChars),
  };
}

export function serializeSkillMarkdown(skill: {
  name: string;
  title: string;
  description: string;
  content: string;
}): string {
  return [
    '---',
    `name: ${skill.name}`,
    `title: ${JSON.stringify(skill.title)}`,
    `description: ${JSON.stringify(skill.description)}`,
    '---',
    '',
    skill.content.trim(),
    '',
  ].join('\n');
}
