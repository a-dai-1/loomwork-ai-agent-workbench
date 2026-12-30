import { Router } from 'express';
import { z } from 'zod';
import { LIMITS } from '../../shared/constants';
import type { ChatStreamEvent } from '../../shared/types';
import { ModelRequestError } from '../chat/openai';
import { AppError } from '../errors';
import type { AppServices } from '../services';
import { parseInput, requireUuid } from '../validation';
import { LOCAL_ACTOR } from '../workspace';

const chatRequestSchema = z
  .object({
    conversationId: z.string().uuid().optional(),
    message: z.string().trim().min(1).max(LIMITS.messageChars),
    reasoning: z
      .object({
        enabled: z.boolean(),
        effort: z.enum(['low', 'medium', 'high']),
      })
      .strict()
      .optional(),
  })
  .strict();

const approvalSchema = z.object({ approved: z.boolean() }).strict();

export function createChatRouter(services: AppServices): Router {
  const router = Router();

  router.post('/chat', async (req, res) => {
    const body = parseInput(chatRequestSchema, req.body);
    const context = services.workspace;
    const run = services.registry.create();

    const writeEvent = (event: ChatStreamEvent): void => {
      if (!res.writableEnded && !res.destroyed) {
        res.write(`${JSON.stringify(event)}\n`);
      }
    };

    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    res.on('close', () => {
      if (!res.writableEnded) {
        try {
          services.registry.cancel(run.runId);
        } catch {
          // The run may have finished between the disconnect and this handler.
        }
      }
    });

    try {
      const outcome = await context.agent.run({
        conversationId: body.conversationId,
        message: body.message,
        reasoning: body.reasoning ?? { enabled: false, effort: 'medium' },
        runId: run.runId,
        signal: run.controller.signal,
        emit: writeEvent,
        requestApproval: (toolCall) =>
          services.registry.requestApproval(run.runId, toolCall, writeEvent),
        onConversation: (conversationId) =>
          services.registry.bindConversation(run.runId, conversationId),
        actor: { ...LOCAL_ACTOR, source: 'agent' },
      });

      if (outcome.message) {
        writeEvent({
          type: 'done',
          message: outcome.message,
          conversation: outcome.conversation,
        });
      } else if (outcome.aborted) {
        writeEvent({ type: 'cancelled', conversation: outcome.conversation });
      } else {
        writeEvent({
          type: 'error',
          code: 'INTERNAL_ERROR',
          message: 'The agent finished without a response.',
        });
      }
    } catch (error) {
      if (error instanceof ModelRequestError) {
        console.warn(
          `[chat] Model request failed${error.status ? ` (HTTP ${error.status})` : ''}${
            error.code === 'MODEL_TIMEOUT' ? ': provider timed out' : ''
          }.`,
        );
        writeEvent({
          type: 'error',
          code: error.code,
          message:
            error.code === 'MODEL_TIMEOUT'
              ? 'The model provider stopped responding.'
              : 'The model request failed.',
        });
      } else if (error instanceof AppError) {
        writeEvent({ type: 'error', code: error.code, message: error.message });
      } else {
        console.error(
          '[chat] Agent run failed:',
          error instanceof Error ? error.name : 'unknown error',
        );
        writeEvent({
          type: 'error',
          code: 'INTERNAL_ERROR',
          message: 'An unexpected server error occurred.',
        });
      }
    } finally {
      services.registry.finish(run.runId);
      if (!res.writableEnded) res.end();
    }
  });

  router.post('/runs/:runId/approvals/:approvalId', (req, res) => {
    const runId = requireUuid(String(req.params.runId), 'RUN_NOT_FOUND', 'Agent run not found.');
    const approvalId = requireUuid(
      String(req.params.approvalId),
      'APPROVAL_NOT_FOUND',
      'Approval request not found.',
    );
    const { approved } = parseInput(approvalSchema, req.body);
    services.registry.resolveApproval(runId, approvalId, approved);
    res.json({ ok: true });
  });

  router.post('/runs/:runId/cancel', (req, res) => {
    const runId = requireUuid(String(req.params.runId), 'RUN_NOT_FOUND', 'Agent run not found.');
    services.registry.cancel(runId);
    res.status(202).json({ ok: true });
  });

  return router;
}
