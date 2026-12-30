import { Router, type Response } from 'express';
import { z } from 'zod';
import type { AuthConfig, DeviceFlowPollResult, PublicUser } from '../../shared/types';
import { AppError } from '../errors';
import {
  clearSessionCookie,
  createRequireAuth,
  requireUser,
  sessionTokenFromRequest,
  setSessionCookie,
} from '../auth/middleware';
import { publicUser } from '../auth/user-store';
import { saveStoredGitHubClientId } from '../auth/config-store';
import { getAuthConfig, type AppServices } from '../services';
import { parseInput } from '../validation';
import {
  GITHUB_CLIENT_ID_MAX_LENGTH,
  isValidGitHubClientId,
  normalizeGitHubClientId,
} from '../../shared/auth-config';

const pollSchema = z.object({ flowId: z.string().uuid() }).strict();
const demoLoginSchema = z.object({ profile: z.string().min(1).max(40) }).strict();
const githubSetupSchema = z
  .object({
    clientId: z
      .string()
      .max(GITHUB_CLIENT_ID_MAX_LENGTH * 2)
      .transform((value) => normalizeGitHubClientId(value))
      .refine((value) => isValidGitHubClientId(value)),
  })
  .strict();

export function createAuthRouter(services: AppServices): Router {
  const router = Router();
  const requireAuth = createRequireAuth(services.sessions, services.users);
  const authConfig = (): AuthConfig => getAuthConfig(services);

  const issueSession = async (res: Response, user: PublicUser): Promise<AuthConfig> => {
    const session = await services.sessions.create(user.id);
    setSessionCookie(res, session.token, session.expiresAt, services.config.cookieSecure);
    return authConfig();
  };

  router.get('/config', (_req, res) => {
    res.json(authConfig());
  });

  router.put('/github/config', async (req, res) => {
    if (services.config.authMode !== 'github') {
      throw new AppError(
        'GITHUB_SETUP_UNAVAILABLE',
        403,
        'GitHub sign-in setup is not available in preview mode.',
      );
    }
    if (services.config.github.clientId) {
      throw new AppError('GITHUB_ALREADY_CONFIGURED', 409, 'GitHub sign-in is already configured.');
    }
    const { clientId } = parseInput(githubSetupSchema, req.body);
    try {
      await saveStoredGitHubClientId(services.config.dataDir, clientId);
    } catch (error) {
      console.warn(
        `[auth] Could not save GitHub sign-in settings: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      throw new AppError(
        'AUTH_CONFIG_WRITE_FAILED',
        500,
        'Could not save GitHub sign-in settings.',
      );
    }
    services.config.github.clientId = clientId;
    services.github.configure(clientId);
    res.json(authConfig());
  });

  router.post('/github/start', async (_req, res) => {
    if (!authConfig().githubEnabled) {
      throw new AppError('GITHUB_NOT_CONFIGURED', 503, 'GitHub sign-in is not configured.');
    }
    res.json(await services.github.start());
  });

  router.post('/github/poll', async (req, res) => {
    if (!authConfig().githubEnabled) {
      throw new AppError('GITHUB_NOT_CONFIGURED', 503, 'GitHub sign-in is not configured.');
    }
    const { flowId } = parseInput(pollSchema, req.body);
    const outcome = await services.github.poll(flowId);
    if (outcome.status === 'authenticated') {
      const user = await services.users.upsertGitHub(outcome.profile);
      const config = await issueSession(res, publicUser(user));
      const result: DeviceFlowPollResult = {
        status: 'authenticated',
        user: publicUser(user),
        authConfig: config,
      };
      res.json(result);
      return;
    }
    const result: DeviceFlowPollResult =
      outcome.status === 'slow_down'
        ? { status: 'slow_down', interval: outcome.interval }
        : { status: outcome.status };
    res.json(result);
  });

  router.post('/demo', async (req, res) => {
    const config = authConfig();
    if (!config.demoEnabled) {
      throw new AppError('DEMO_DISABLED', 403, 'Preview sign-in is disabled.');
    }
    const { profile: profileKey } = parseInput(demoLoginSchema, req.body);
    const profile = services.config.demoProfiles.find((item) => item.key === profileKey);
    if (!profile) throw new AppError('VALIDATION_ERROR', 400, 'Unknown preview profile.');
    const user = await services.users.upsertDemo(profile);
    const updatedConfig = await issueSession(res, publicUser(user));
    res.json({ user: publicUser(user), authConfig: updatedConfig });
  });

  router.get('/me', requireAuth, (req, res) => {
    const user = requireUser(req);
    res.json({ user: publicUser(user), authConfig: authConfig() });
  });

  router.post('/logout', requireAuth, async (req, res) => {
    await services.sessions.revoke(sessionTokenFromRequest(req));
    clearSessionCookie(res, services.config.cookieSecure);
    res.status(204).end();
  });

  return router;
}
