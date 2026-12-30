import type { TFunction } from 'i18next';
import { ApiError } from './api';

export function errorCodeText(t: TFunction, code: string): string {
  return t(`errors.${code}`, { defaultValue: t('errors.UNKNOWN') });
}

export function describeError(t: TFunction, error: unknown): string {
  if (error instanceof ApiError) return errorCodeText(t, error.code);
  if (error instanceof Error && error.name === 'AbortError') return '';
  if (error instanceof Error && error.name === 'TypeError') return t('errors.NETWORK');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return t('errors.NETWORK');
  // fetch() rejects with TypeError in browsers when the local service is unreachable.
  if (error instanceof Error && /fetch|network|load failed/i.test(error.message)) {
    return t('errors.NETWORK');
  }
  return t('errors.UNKNOWN');
}
