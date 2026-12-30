import { Router } from 'express';
import { z } from 'zod';
import { LIMITS } from '../../shared/constants';
import { requireUser } from '../auth/middleware';
import { AppError } from '../errors';
import type { AppServices } from '../services';
import { parseInput, requireUuid } from '../validation';

const renameSchema = z
  .object({ title: z.string().trim().min(1).max(LIMITS.conversationTitleChars) })
  .strict();

export function createConversationsRouter(services: AppServices): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    res.json({ conversations: await context.conversations.list() });
  });

  router.get('/:id', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    const id = requireUuid(
      String(req.params.id),
      'CONVERSATION_NOT_FOUND',
      'Conversation not found.',
    );
    res.json(await context.conversations.getDetail(id));
  });

  router.patch('/:id', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    const id = requireUuid(
      String(req.params.id),
      'CONVERSATION_NOT_FOUND',
      'Conversation not found.',
    );
    const { title } = parseInput(renameSchema, req.body);
    res.json({ conversation: await context.conversations.rename(id, title) });
  });

  router.delete('/:id', async (req, res) => {
    const user = requireUser(req);
    const context = await services.contexts.forUser(user);
    const id = requireUuid(
      String(req.params.id),
      'CONVERSATION_NOT_FOUND',
      'Conversation not found.',
    );
    if (services.registry.hasActiveConversation(user.id, id)) {
      throw new AppError('CONVERSATION_BUSY', 409, 'The conversation is currently running.');
    }
    await context.conversations.remove(id);
    res.status(204).end();
  });

  return router;
}
