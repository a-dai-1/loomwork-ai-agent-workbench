import { Router, type Response } from 'express';
import { z } from 'zod';
import type {
  AuthConfig,
  DeviceFlowPollResult,
  GoogleLoginPollResult,
  PublicUser,
} from '../../shared/types';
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

function googleCallbackPage(kind: 'success' | 'cancelled' | 'invalid' | 'error'): string {
  const copy =
    kind === 'success'
      ? {
          accent: '#34d399',
          title: 'Google 登录成功',
          body: '可以关闭此窗口并返回 LoomWork。',
          english: 'You can close this tab and return to LoomWork.',
        }
      : kind === 'cancelled'
        ? {
            accent: '#fbbf24',
            title: '已取消 Google 登录',
            body: '可以关闭此窗口并返回 LoomWork 重试。',
            english: 'You can close this tab and try again in LoomWork.',
          }
        : kind === 'invalid'
          ? {
              accent: '#f87171',
              title: '登录请求无效或已过期',
              body: '请回到 LoomWork 重新点击 Chrome 登录。',
              english: 'Return to LoomWork and start Chrome sign-in again.',
            }
          : {
              accent: '#f87171',
              title: 'Google 登录未完成',
              body: 'Google 授权或账号信息读取失败，请回到 LoomWork 重试。',
              english:
                'Google authorization or profile lookup failed. Return to LoomWork and retry.',
            };
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${copy.title} · LoomWork</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #12121e; color: #e0e0e0; font-family: "Segoe UI", "Microsoft YaHei", sans-serif; }
  main { width: min(440px, calc(100vw - 40px)); padding: 30px; border: 1px solid rgba(255,255,255,.12); border-radius: 16px; background: #1c1c2c; box-shadow: 0 24px 60px rgba(0,0,0,.45); }
  h1 { margin: 0 0 12px; font-size: 21px; color: #f5f5fa; }
  p { margin: 8px 0 0; line-height: 1.65; color: #b8b8c8; }
  .en { color: #7b7b8f; font-size: 13px; }
  .dot { width: 12px; height: 12px; margin-bottom: 18px; border-radius: 50%; background: ${copy.accent}; box-shadow: 0 0 18px ${copy.accent}; }
</style>
</head>
<body><main><div class="dot"></div><h1>${copy.title}</h1><p>${copy.body}</p><p class="en">${copy.english}</p></main></body>
</html>`;
}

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

  router.post('/google/start', async (req, res) => {
    if (!authConfig().googleEnabled) {
      throw new AppError('GOOGLE_NOT_CONFIGURED', 503, 'Google sign-in is not configured.');
    }
    const requestOrigin = `${req.protocol}://${req.get('host')}`;
    res.json(await services.google.start(services.config.appOrigin ?? requestOrigin));
  });

  router.get('/google/callback', async (req, res) => {
    const outcome = await services.google.handleCallback({
      state: req.query.state,
      code: req.query.code,
      error: req.query.error,
    });
    res.status(outcome.httpStatus);
    res.type('html');
    res.setHeader('Cache-Control', 'no-store');
    res.send(googleCallbackPage(outcome.kind));
  });

  router.post('/google/poll', async (req, res) => {
    if (!authConfig().googleEnabled) {
      throw new AppError('GOOGLE_NOT_CONFIGURED', 503, 'Google sign-in is not configured.');
    }
    const { flowId } = parseInput(pollSchema, req.body);
    const outcome = services.google.poll(flowId);
    if (outcome.status === 'authenticated') {
      const user = await services.users.upsertGoogle(outcome.profile);
      const config = await issueSession(res, publicUser(user));
      const result: GoogleLoginPollResult = {
        status: 'authenticated',
        user: publicUser(user),
        authConfig: config,
      };
      res.json(result);
      return;
    }
    const result: GoogleLoginPollResult =
      outcome.status === 'pending'
        ? { status: 'pending' }
        : outcome.status === 'denied'
          ? { status: 'denied' }
          : outcome.status === 'error'
            ? { status: 'error' }
            : { status: 'expired' };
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
