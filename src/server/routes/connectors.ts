import { Router } from 'express';
import { z } from 'zod';
import { LIMITS } from '../../shared/constants';
import {
  connectorCapabilityToggleSchema,
  connectorCreateSchema,
  connectorEnabledSchema,
  connectorUpdateSchema,
} from '../connectors/store';
import { generateConnectorSpec } from '../connectors/generator';
import { importOpenApiDocument, toConnectorSpecPreview } from '../connectors/openapi';
import { AppError } from '../errors';
import type { AppServices } from '../services';
import { parseInput, requireUuid } from '../validation';
import { LOCAL_ACTOR } from '../workspace';

const connectorInspectSchema = z.object({
  specText: z.string().trim().min(1).max(LIMITS.connectorSpecChars),
});

const connectorSourceSchema = z.object({
  name: z.string().trim().min(1).max(300),
  content: z.string().min(1).max(LIMITS.connectorSourceFileChars),
});

const connectorGenerateSchema = z.object({
  sources: z.array(connectorSourceSchema).min(1).max(LIMITS.connectorSourceFiles),
  instructions: z.string().trim().max(LIMITS.connectorSourceInstructionsChars).optional(),
});

export function createConnectorsRouter(services: AppServices): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const context = services.workspace;
    res.json({
      connectors: await context.connectors.listViews(),
      changes: await context.connectorService.listChanges(),
    });
  });

  router.get('/changes', async (_req, res) => {
    const context = services.workspace;
    res.json({ changes: await context.connectorService.listChanges() });
  });

  router.post('/changes/:changeId/rollback', async (req, res) => {
    const context = services.workspace;
    const changeId = requireUuid(
      String(req.params.changeId),
      'CONNECTOR_CHANGE_NOT_FOUND',
      'Connector change not found.',
    );
    const change = await context.connectorService.rollbackChange(changeId, {
      ...LOCAL_ACTOR,
      source: 'ui',
    });
    res.json({ change });
  });

  router.post('/inspect', async (req, res) => {
    const input = parseInput(connectorInspectSchema, req.body);
    const document = importOpenApiDocument(input.specText);
    res.json({ preview: toConnectorSpecPreview(document) });
  });

  router.post('/generate', async (req, res) => {
    const input = parseInput(connectorGenerateSchema, req.body);
    const totalChars = input.sources.reduce((sum, source) => sum + source.content.length, 0);
    if (totalChars > LIMITS.connectorSourceChars) {
      throw new AppError(
        'CONNECTOR_SOURCE_TOO_LARGE',
        400,
        `The source documents exceed ${LIMITS.connectorSourceChars} characters in total.`,
      );
    }
    const active = await services.workspace.providers.getActive();
    if (!active) {
      throw new AppError('MODEL_NOT_CONFIGURED', 400, 'No model provider is configured.');
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, LIMITS.connectorAiTimeoutMs);
    timer.unref?.();
    const onClose = (): void => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);
    try {
      const draft = await generateConnectorSpec({
        provider: active.provider,
        model: active.model,
        sources: input.sources,
        instructions: input.instructions ?? '',
        signal: controller.signal,
      });
      res.json({ draft });
    } catch (error) {
      if (controller.signal.aborted) {
        if (timedOut) {
          throw new AppError('MODEL_TIMEOUT', 504, 'The model analysis did not finish in time.');
        }
        return;
      }
      throw error;
    } finally {
      clearTimeout(timer);
      res.off('close', onClose);
    }
  });

  router.post('/', async (req, res) => {
    const context = services.workspace;
    const input = parseInput(connectorCreateSchema, req.body);
    res.status(201).json({ connector: await context.connectors.create(input) });
  });

  router.put('/:id', async (req, res) => {
    const context = services.workspace;
    const id = requireUuid(String(req.params.id), 'CONNECTOR_NOT_FOUND', 'Connector not found.');
    const input = parseInput(connectorUpdateSchema, req.body);
    res.json({ connector: await context.connectors.update(id, input) });
  });

  router.patch('/:id', async (req, res) => {
    const context = services.workspace;
    const id = requireUuid(String(req.params.id), 'CONNECTOR_NOT_FOUND', 'Connector not found.');
    const { enabled } = parseInput(connectorEnabledSchema, req.body);
    res.json({ connector: await context.connectors.setEnabled(id, enabled) });
  });

  router.patch('/:id/capabilities/:capabilityId', async (req, res) => {
    const context = services.workspace;
    const id = requireUuid(String(req.params.id), 'CONNECTOR_NOT_FOUND', 'Connector not found.');
    const capabilityId = requireUuid(
      String(req.params.capabilityId),
      'CONNECTOR_CAPABILITY_NOT_FOUND',
      'Connector capability not found.',
    );
    const { enabled } = parseInput(connectorCapabilityToggleSchema, req.body);
    res.json({
      connector: await context.connectors.setCapabilityEnabled(id, capabilityId, enabled),
    });
  });

  router.post('/:id/test', async (req, res) => {
    const context = services.workspace;
    const id = requireUuid(String(req.params.id), 'CONNECTOR_NOT_FOUND', 'Connector not found.');
    res.json(await context.connectorService.testConnection(id));
  });

  router.delete('/:id', async (req, res) => {
    const context = services.workspace;
    const id = requireUuid(String(req.params.id), 'CONNECTOR_NOT_FOUND', 'Connector not found.');
    await context.connectors.remove(id);
    res.status(204).end();
  });

  return router;
}
