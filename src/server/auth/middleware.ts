import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { AppError } from '../errors';
import { parseCookies } from '../utils';
import { SESSION_COOKIE, type SessionStore } from './session-store';
import type { UserRecord, UserStore } from './user-store';

export function setSessionCookie(
  res: Response,
  token: string,
  expiresAt: string,
  secure: boolean,
): void {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    expires: new Date(expiresAt),
  });
}

export function clearSessionCookie(res: Response, secure: boolean): void {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
  });
}

export function sessionTokenFromRequest(req: Request): string | undefined {
  return parseCookies(req.headers.cookie)[SESSION_COOKIE];
}

export function createRequireAuth(sessions: SessionStore, users: UserStore): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = sessionTokenFromRequest(req);
      const userId = await sessions.resolve(token);
      if (!userId) throw new AppError('AUTH_REQUIRED', 401, 'Authentication is required.');
      const user = await users.getById(userId);
      if (!user) throw new AppError('AUTH_REQUIRED', 401, 'Authentication is required.');
      req.user = user;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireUser(req: Request): UserRecord {
  if (!req.user) throw new AppError('AUTH_REQUIRED', 401, 'Authentication is required.');
  return req.user;
}
