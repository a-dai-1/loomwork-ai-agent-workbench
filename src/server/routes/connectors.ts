import { Router } from 'express';
import { requireUser } from '../auth/middleware';
import {
  connectorCapabilityToggleSchema,
  connectorCreateSchema,
  connectorEnabledSchema,
  connectorUpdateSchema,
} from '../connectors/store';
import type { AppServices } from '../services';
import { parseInput, requireUuid } from '../validation';

export function createConnectorsRouter(services: AppServices): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    res.json({
      connectors: await context.connectors.listViews(),
      changes: await context.connectorService.listChanges(),
    });
  });

  router.get('/changes', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    res.json({ changes: await context.connectorService.listChanges() });
  });

  router.post('/changes/:changeId/rollback', async (req, res) => {
    const user = requireUser(req);
    const context = await services.contexts.forUser(user);
    const changeId = requireUuid(
      String(req.params.changeId),
      'CONNECTOR_CHANGE_NOT_FOUND',
      'Connector change not found.',
    );
    const change = await context.connectorService.rollbackChange(changeId, {
      id: user.id,
      name: user.name,
      source: 'ui',
    });
    res.json({ change });
  });

  router.post('/', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    const input = parseInput(connectorCreateSchema, req.body);
    res.status(201).json({ connector: await context.connectors.create(input) });
  });

  router.put('/:id', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    const id = requireUuid(String(req.params.id), 'CONNECTOR_NOT_FOUND', 'Connector not found.');
    const input = parseInput(connectorUpdateSchema, req.body);
    res.json({ connector: await context.connectors.update(id, input) });
  });

  router.patch('/:id', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    const id = requireUuid(String(req.params.id), 'CONNECTOR_NOT_FOUND', 'Connector not found.');
    const { enabled } = parseInput(connectorEnabledSchema, req.body);
    res.json({ connector: await context.connectors.setEnabled(id, enabled) });
  });

  router.patch('/:id/capabilities/:capabilityId', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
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
    const context = await services.contexts.forUser(requireUser(req));
    const id = requireUuid(String(req.params.id), 'CONNECTOR_NOT_FOUND', 'Connector not found.');
    res.json(await context.connectorService.testConnection(id));
  });

  router.delete('/:id', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    const id = requireUuid(String(req.params.id), 'CONNECTOR_NOT_FOUND', 'Connector not found.');
    await context.connectors.remove(id);
    res.status(204).end();
  });

  return router;
}
