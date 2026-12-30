import type { NextFunction, Request, Response } from 'express';

export class AppError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

function looksLikeBodyParserError(error: unknown): {
  type?: string;
  status?: number;
} {
  if (typeof error !== 'object' || error === null) return {};
  const candidate = error as { type?: unknown; status?: unknown };
  return {
    type: typeof candidate.type === 'string' ? candidate.type : undefined,
    status: typeof candidate.status === 'number' ? candidate.status : undefined,
  };
}

/** Express error middleware. Never returns stack traces or raw internal errors. */
export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (isAppError(error)) {
    res.status(error.status).json({ error: { code: error.code, message: error.message } });
    return;
  }

  const parser = looksLikeBodyParserError(error);
  if (parser.type === 'entity.too.large' || parser.status === 413) {
    res.status(413).json({
      error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large.' },
    });
    return;
  }
  if (parser.type === 'entity.parse.failed') {
    res.status(400).json({
      error: { code: 'VALIDATION_ERROR', message: 'Request body must be valid JSON.' },
    });
    return;
  }

  console.error('[server] Unhandled error:', error instanceof Error ? error.message : 'unknown');
  res
    .status(500)
    .json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected server error occurred.' } });
}

export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Resource not found.' } });
}
