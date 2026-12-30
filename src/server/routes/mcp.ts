import { Router } from 'express';
import { requireUser } from '../auth/middleware';
import {
  builtinToolApprovalSchema,
  mcpServerInputSchema,
  mcpServerPatchSchema,
  mcpTestSchema,
} from '../mcp/schemas';
import type { AppServices } from '../services';
import { parseInput, requireUuid } from '../validation';

export function createMcpRouter(services: AppServices): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    res.json({
      servers: await context.mcp.list(),
      builtin: context.mcp.builtinView(),
    });
  });

  router.post('/test', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    const input = parseInput(mcpTestSchema, req.body);
    res.json(await context.mcp.test(input));
  });

  router.patch('/builtin/tools/:toolName', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    const input = parseInput(builtinToolApprovalSchema, req.body);
    res.json({
      builtin: await context.mcp.setBuiltinToolApproval(
        String(req.params.toolName),
        input.requiresApproval,
      ),
    });
  });

  router.post('/', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    const input = parseInput(mcpServerInputSchema, req.body);
    res.status(201).json({ server: await context.mcp.save(null, input) });
  });

  router.put('/:id', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    const id = requireUuid(String(req.params.id), 'MCP_NOT_FOUND', 'MCP server not found.');
    const input = parseInput(mcpServerInputSchema, req.body);
    res.json({ server: await context.mcp.save(id, input) });
  });

  router.patch('/:id', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    const id = requireUuid(String(req.params.id), 'MCP_NOT_FOUND', 'MCP server not found.');
    const input = parseInput(mcpServerPatchSchema, req.body);
    res.json({ server: await context.mcp.patch(id, input) });
  });

  router.delete('/:id', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    const id = requireUuid(String(req.params.id), 'MCP_NOT_FOUND', 'MCP server not found.');
    await context.mcp.remove(id);
    res.status(204).end();
  });

  router.post('/:id/reconnect', async (req, res) => {
    const context = await services.contexts.forUser(requireUser(req));
    const id = requireUuid(String(req.params.id), 'MCP_NOT_FOUND', 'MCP server not found.');
    res.json({ server: await context.mcp.reconnect(id) });
  });

  return router;
}
