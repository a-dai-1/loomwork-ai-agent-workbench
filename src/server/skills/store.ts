import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { LIMITS, SKILL_NAME_PATTERN } from '../../shared/constants';
import type { Skill } from '../../shared/types';
import { AppError } from '../errors';
import { readJsonFile, writeJsonAtomic } from '../storage/json-store';
import { Mutex } from '../storage/lock';
import { safeJoin } from '../storage/paths';
import { nowIso } from '../utils';

interface SkillsFile {
  version: 1;
  skills: Skill[];
}

function flattenDescription(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export const skillCreateSchema = z
  .object({
    name: z.string().trim().min(2).max(LIMITS.skillNameChars).regex(SKILL_NAME_PATTERN),
    title: z.string().trim().min(1).max(LIMITS.skillTitleChars),
    description: z.string().max(2_000).optional(),
    content: z.string().trim().min(1).max(LIMITS.skillContentChars),
    enabled: z.boolean().optional(),
  })
  .strict();

export const skillUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(LIMITS.skillTitleChars).optional(),
    description: z.string().max(2_000).optional(),
    content: z.string().trim().min(1).max(LIMITS.skillContentChars).optional(),
    enabled: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'At least one field must be provided.');

export type SkillCreateInput = z.infer<typeof skillCreateSchema>;
export type SkillUpdateInput = z.infer<typeof skillUpdateSchema>;

export class SkillStore {
  private readonly filePath: string;
  private readonly mutex = new Mutex();

  constructor(userRoot: string) {
    this.filePath = safeJoin(userRoot, 'skills.json');
  }

  private async read(): Promise<SkillsFile> {
    const file = await readJsonFile<SkillsFile>(this.filePath, () => ({
      version: 1,
      skills: [],
    }));
    return {
      version: 1,
      skills: Array.isArray(file.skills)
        ? file.skills.filter((skill) => skill.source !== 'builtin')
        : [],
    };
  }

  async list(): Promise<Skill[]> {
    const file = await this.read();
    return [...file.skills].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async create(input: SkillCreateInput): Promise<Skill> {
    return this.mutex.run(async () => {
      const file = await this.read();
      const name = input.name.trim().toLowerCase();
      if (file.skills.some((skill) => skill.name === name)) {
        throw new AppError('SKILL_NAME_TAKEN', 409, 'A skill with this name already exists.');
      }
      const now = nowIso();
      const skill: Skill = {
        id: randomUUID(),
        name,
        title: input.title.trim(),
        description: flattenDescription(input.description ?? '').slice(
          0,
          LIMITS.skillDescriptionChars,
        ),
        content: input.content.trim(),
        enabled: input.enabled !== false,
        source: 'custom',
        createdAt: now,
        updatedAt: now,
      };
      file.skills.push(skill);
      await writeJsonAtomic(this.filePath, file);
      return { ...skill };
    });
  }

  async update(id: string, input: SkillUpdateInput): Promise<Skill> {
    return this.mutex.run(async () => {
      const file = await this.read();
      const index = file.skills.findIndex((skill) => skill.id === id);
      if (index < 0) throw new AppError('SKILL_NOT_FOUND', 404, 'Skill not found.');
      const existing = file.skills[index];
      const updated: Skill = {
        ...existing,
        title: input.title !== undefined ? input.title.trim() : existing.title,
        description:
          input.description !== undefined
            ? flattenDescription(input.description).slice(0, LIMITS.skillDescriptionChars)
            : existing.description,
        content: input.content !== undefined ? input.content.trim() : existing.content,
        enabled: input.enabled !== undefined ? input.enabled : existing.enabled,
        updatedAt: nowIso(),
      };
      file.skills[index] = updated;
      await writeJsonAtomic(this.filePath, file);
      return { ...updated };
    });
  }

  async remove(id: string): Promise<void> {
    await this.mutex.run(async () => {
      const file = await this.read();
      const index = file.skills.findIndex((skill) => skill.id === id);
      if (index < 0) throw new AppError('SKILL_NOT_FOUND', 404, 'Skill not found.');
      file.skills.splice(index, 1);
      await writeJsonAtomic(this.filePath, file);
    });
  }
}
