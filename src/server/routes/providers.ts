import { Router } from 'express';
import { requireUser } from '../auth/middleware';
import {
  providerCreateSchema,
  providerDraftSchema,
  providerSelectionSchema,
  providerUpdateSchema,
} from '../providers/store';
import type { AppServices } from '../services';
import { parseInput, requireUuid } from '../validation';

export function createProvidersRouter(services: AppServices): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const user = requireUser(req);
    const context = await services.contexts.forUser(user);
    res.json(await context.providers.getState());
  });

  router.post('/', async (req, res) => {
    const user = requireUser(req);
    const context = await services.contexts.forUser(user);
    const input = parseInput(providerCreateSchema, req.body);
    res.status(201).json(await context.providers.create(input));
  });

  router.put('/selection', async (req, res) => {
    const user = requireUser(req);
    const context = await services.contexts.forUser(user);
    const { providerId, model } = parseInput(providerSelectionSchema, req.body);
    res.json(await context.providers.select(providerId, model));
  });

  router.post('/test', async (req, res) => {
    const user = requireUser(req);
    const context = await services.contexts.forUser(user);
    const input = parseInput(providerDraftSchema, req.body);
    res.json(await context.providers.testDraft(input));
  });

  router.put('/:id', async (req, res) => {
    const user = requireUser(req);
    const context = await services.contexts.forUser(user);
    const id = requireUuid(
      String(req.params.id),
      'PROVIDER_NOT_FOUND',
      'Model provider not found.',
    );
    const input = parseInput(providerUpdateSchema, req.body);
    res.json(await context.providers.update(id, input));
  });

  router.delete('/:id', async (req, res) => {
    const user = requireUser(req);
    const context = await services.contexts.forUser(user);
    const id = requireUuid(
      String(req.params.id),
      'PROVIDER_NOT_FOUND',
      'Model provider not found.',
    );
    res.json(await context.providers.remove(id));
  });

  return router;
}
