import type { ChatStreamEvent } from '../../src/shared/types';

export interface TestResponse<T = unknown> {
  status: number;
  headers: Headers;
  data: T;
  text: string;
}

export class TestClient {
  private readonly cookies = new Map<string, string>();

  constructor(readonly baseUrl: string) {}

  cookieHeader(): string {
    return [...this.cookies.entries()].map(([key, value]) => `${key}=${value}`).join('; ');
  }

  private absorbCookies(headers: Headers): void {
    const values =
      typeof headers.getSetCookie === 'function'
        ? headers.getSetCookie()
        : [headers.get('set-cookie')].filter((value): value is string => Boolean(value));
    for (const raw of values) {
      const pair = raw.split(';', 1)[0] ?? '';
      const index = pair.indexOf('=');
      if (index <= 0) continue;
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      if (!value) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async request<T = unknown>(
    method: string,
    path: string,
    options: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<TestResponse<T>> {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const cookie = this.cookieHeader();
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    this.absorbCookies(response.headers);
    const text = await response.text();
    let data: unknown = undefined;
    if ((response.headers.get('content-type') ?? '').includes('application/json')) {
      try {
        data = JSON.parse(text);
      } catch {
        data = undefined;
      }
    }
    return { status: response.status, headers: response.headers, data: data as T, text };
  }

  get<T = unknown>(path: string, headers?: Record<string, string>): Promise<TestResponse<T>> {
    return this.request<T>('GET', path, { headers });
  }

  post<T = unknown>(
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<TestResponse<T>> {
    return this.request<T>('POST', path, { body: body ?? {}, headers });
  }

  put<T = unknown>(
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<TestResponse<T>> {
    return this.request<T>('PUT', path, { body: body ?? {}, headers });
  }

  patch<T = unknown>(
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<TestResponse<T>> {
    return this.request<T>('PATCH', path, { body: body ?? {}, headers });
  }

  delete<T = unknown>(path: string, headers?: Record<string, string>): Promise<TestResponse<T>> {
    return this.request<T>('DELETE', path, { headers });
  }
}

export async function readNdjson(
  response: Response,
  onEvent?: (event: ChatStreamEvent) => void | Promise<void>,
): Promise<ChatStreamEvent[]> {
  if (!response.body) throw new Error('Missing response body');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const events: ChatStreamEvent[] = [];

  const consume = async (line: string): Promise<void> => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const event = JSON.parse(trimmed) as ChatStreamEvent;
    events.push(event);
    if (onEvent) await onEvent(event);
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      await consume(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) await consume(buffer);
  return events;
}

export async function streamChatAs(
  client: TestClient,
  body: Record<string, unknown>,
  onEvent?: (event: ChatStreamEvent) => void | Promise<void>,
): Promise<{ status: number; events: ChatStreamEvent[]; text: string }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const cookie = client.cookieHeader();
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(`${client.baseUrl}/api/chat`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const text = await response.text();
    return { status: response.status, events: [], text };
  }
  const events = await readNdjson(response, onEvent);
  return { status: response.status, events, text: '' };
}

export async function loginDemo(client: TestClient, profile = 'alex'): Promise<void> {
  const result = await client.post('/api/auth/demo', { profile });
  if (result.status !== 200) throw new Error(`Demo login failed: ${result.status} ${result.text}`);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
