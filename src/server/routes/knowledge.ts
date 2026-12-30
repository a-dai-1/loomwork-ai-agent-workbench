import { Router } from 'express';
import type { KnowledgeStatus } from '../../shared/types';

export function createKnowledgeRouter(): Router {
  const router = Router();

  // v0.1 deliberately ships the navigation entry and contract only. Ingestion,
  // indexing, and memory tools are tracked in the roadmap and workbench plan.
  router.get('/', (_req, res) => {
    const status: KnowledgeStatus = { status: 'planned', available: false };
    res.json(status);
  });

  return router;
}
