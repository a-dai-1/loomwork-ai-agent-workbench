import type { ChatStreamEvent, ReasoningSettings } from '@shared/types';

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, message = '') {
    super(message || code);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
}

export const API_TIMEOUT_MS = 60_000;

function timeoutError(): ApiError {
  return new ApiError('REQUEST_TIMEOUT', 504, 'The local service did not respond in time.');
}

function notifyUnauthorized(path: string): void {
  if (path.startsWith('/auth/')) return;
  const host = globalThis as { dispatchEvent?: (event: Event) => boolean };
  if (typeof host.dispatchEvent !== 'function') return;
  host.dispatchEvent(new Event('workloom:unauthorized'));
}

async function toApiError(response: Response): Promise<ApiError> {
  let code = 'UNKNOWN';
  let message = '';
  try {
    const payload = (await response.json()) as { error?: { code?: unknown; message?: unknown } };
    if (typeof payload.error?.code === 'string') code = payload.error.code;
    if (typeof payload.error?.message === 'string') message = payload.error.message;
  } catch {
    // Keep the generic code for non-JSON failures.
  }
  return new ApiError(code, response.status, message);
}

function headersFor(hasBody: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (hasBody) headers['Content-Type'] = 'application/json';
  return headers;
}

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const method = options.method ?? (options.body !== undefined ? 'POST' : 'GET');
  const timeoutSignal = AbortSignal.timeout(API_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: headersFor(options.body !== undefined),
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (timeoutSignal.aborted) throw timeoutError();
    throw error;
  }
  if (!response.ok) {
    const error = await toApiError(response);
    if (timeoutSignal.aborted && !options.signal?.aborted) throw timeoutError();
    if (response.status === 401) notifyUnauthorized(path);
    throw error;
  }
  if (response.status === 204) return undefined as T;
  try {
    return (await response.json()) as T;
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (timeoutSignal.aborted) throw timeoutError();
    throw error;
  }
}

export interface ChatStreamRequest {
  conversationId?: string;
  message: string;
  reasoning: ReasoningSettings;
}

/** POST /api/chat and dispatch newline-delimited JSON events as they arrive. */
export async function streamChat(
  body: ChatStreamRequest,
  onEvent: (event: ChatStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const response = await fetch('/api/chat', {
    method: 'POST',
    credentials: 'same-origin',
    headers: headersFor(true),
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    const error = await toApiError(response);
    if (response.status === 401) notifyUnauthorized('/chat');
    throw error;
  }
  if (!response.body) throw new ApiError('STREAM_FAILED', 502, 'Response body is empty.');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const consumeLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      onEvent(JSON.parse(trimmed) as ChatStreamEvent);
    } catch {
      throw new ApiError('STREAM_FAILED', 502, 'Invalid stream event.');
    }
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let lineBreak = buffer.indexOf('\n');
    while (lineBreak >= 0) {
      consumeLine(buffer.slice(0, lineBreak));
      buffer = buffer.slice(lineBreak + 1);
      lineBreak = buffer.indexOf('\n');
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) consumeLine(buffer);
}

export async function resolveApproval(
  runId: string,
  approvalId: string,
  approved: boolean,
): Promise<void> {
  await api(`/runs/${encodeURIComponent(runId)}/approvals/${encodeURIComponent(approvalId)}`, {
    method: 'POST',
    body: { approved },
  });
}

export async function cancelRun(runId: string): Promise<void> {
  await api(`/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' });
}
