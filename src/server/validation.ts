import type { ZodTypeAny, output } from 'zod';
import { AppError } from './errors';

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function parseInput<S extends ZodTypeAny>(schema: S, value: unknown): output<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError('VALIDATION_ERROR', 400, 'Invalid request payload.');
  }
  return result.data;
}

export function requireUuid(value: string, notFoundCode: string, message: string): string {
  if (!UUID_PATTERN.test(value)) throw new AppError(notFoundCode, 404, message);
  return value;
}
