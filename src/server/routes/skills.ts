import { Router } from 'express';
import { requireUser } from '../auth/middleware';
import { skillCreateSchema, skillUpdateSchema } from '../skills/store';
import type { AppServices } from '../services';
import { parseInput, requireUuid } from '../validation';

export function createSkillsRouter(services: AppServices): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    res.json({ skills: await context.skills.list() });
  });

  router.post('/', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    const input = parseInput(skillCreateSchema, req.body);
    res.status(201).json({ skill: await context.skills.create(input) });
  });

  router.put('/:id', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    const id = requireUuid(String(req.params.id), 'SKILL_NOT_FOUND', 'Skill not found.');
    const input = parseInput(skillUpdateSchema, req.body);
    res.json({ skill: await context.skills.update(id, input) });
  });

  router.delete('/:id', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    const id = requireUuid(String(req.params.id), 'SKILL_NOT_FOUND', 'Skill not found.');
    await context.skills.remove(id);
    res.status(204).end();
  });

  return router;
}
