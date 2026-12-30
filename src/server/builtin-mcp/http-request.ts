import { APP_NAME, APP_VERSION } from '../../shared/constants';
import { isBlockedHttpTarget, isHttpUrl } from '../utils';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const;
type HttpMethod = (typeof METHODS)[number];

const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_TIMEOUT_MS = 60_000;
const MAX_BODY_CHARS = 5_000;
const MAX_RESPONSE_BYTES = 400_000;
const MAX_REQUEST_CHARS = 500_000;
const MAX_HEADERS = 50;
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const FORBIDDEN_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
  'expect',
]);
const SENSITIVE_NAME_PATTERN =
  /authorization|proxy-authorization|cookie|set-cookie|token|secret|api[-_]?key|password|passwd/i;

export interface HttpRequestInput {
  method?: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  json?: Record<string, unknown>;
  timeoutMs?: number;
}

function sensitiveName(name: string): boolean {
  return SENSITIVE_NAME_PATTERN.test(name);
}

function redactJsonValue(value: unknown, depth = 0): unknown {
  if (depth > 12) return '***';
  if (Array.isArray(value)) return value.map((item) => redactJsonValue(item, depth + 1));
  if (typeof value === 'object' && value !== null) {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      output[key] = sensitiveName(key) ? '***' : redactJsonValue(item, depth + 1);
    }
    return output;
  }
  return value;
}

/** Safe copy for approval views and chat history; the real arguments are never persisted. */
export function redactHttpArguments(args: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...args };
  if (typeof args.url === 'string') {
    try {
      const url = new URL(args.url);
      let changed = false;
      for (const key of [...url.searchParams.keys()]) {
        if (sensitiveName(key)) {
          url.searchParams.set(key, '***');
          changed = true;
        }
      }
      if (changed) copy.url = url.toString();
    } catch {
      // Leave malformed URLs untouched for the user to review.
    }
  }
  if (args.headers && typeof args.headers === 'object' && !Array.isArray(args.headers)) {
    const headers: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(args.headers as Record<string, unknown>)) {
      headers[key] = sensitiveName(key) ? '***' : value;
    }
    copy.headers = headers;
  }
  if (args.json !== undefined) copy.json = redactJsonValue(args.json);
  return copy;
}

async function readBoundedText(response: Response): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`The response exceeded the ${MAX_RESPONSE_BYTES}-byte limit.`);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

function validateHeaders(input: unknown): Record<string, string> {
  if (input === undefined) return {};
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('headers must be an object of string values.');
  }
  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length > MAX_HEADERS) throw new Error(`At most ${MAX_HEADERS} headers are allowed.`);
  const result: Record<string, string> = {};
  for (const [rawName, rawValue] of entries) {
    const name = rawName.trim();
    if (
      !name ||
      name.length > 100 ||
      !HEADER_NAME_PATTERN.test(name) ||
      ['__proto__', 'constructor', 'prototype'].includes(name.toLowerCase())
    ) {
      throw new Error(`Invalid header name: ${name.slice(0, 80)}`);
    }
    if (FORBIDDEN_HEADERS.has(name.toLowerCase())) {
      throw new Error(`Header "${name}" is managed by the HTTP client and cannot be set.`);
    }
    if (typeof rawValue !== 'string' || rawValue.length > 8_000) {
      throw new Error(`Header "${name}" must be a string of at most 8000 characters.`);
    }
    if (/[\r\n\0]/.test(rawValue)) {
      throw new Error(`Header "${name}" contains an invalid newline or control character.`);
    }
    result[name] = rawValue;
  }
  return result;
}

function normalizeTimeout(value: unknown): number {
  if (value === undefined) return DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(value) || (value as number) < 1_000 || (value as number) > MAX_TIMEOUT_MS) {
    throw new Error(`timeoutMs must be an integer between 1000 and ${MAX_TIMEOUT_MS}.`);
  }
  return value as number;
}

/** Perform one approved, non-redirecting HTTP request for the built-in MCP. */
export async function performHttpRequest(
  input: HttpRequestInput,
): Promise<Record<string, unknown>> {
  const rawMethod = String(input.method ?? 'GET').toUpperCase();
  if (!(METHODS as readonly string[]).includes(rawMethod)) {
    throw new Error(`Unsupported HTTP method: ${rawMethod}`);
  }
  const method = rawMethod as HttpMethod;
  if (typeof input.url !== 'string' || input.url.length > 8_000 || !isHttpUrl(input.url)) {
    throw new Error('url must be an http(s) URL without embedded credentials.');
  }
  const url = new URL(input.url);
  if (await isBlockedHttpTarget(url.hostname)) {
    throw new Error('Link-local and cloud metadata hosts are not allowed.');
  }
  const headers = validateHeaders(input.headers);
  if (input.body !== undefined && input.json !== undefined) {
    throw new Error('Provide either body or json, not both.');
  }
  if (input.body !== undefined && typeof input.body !== 'string') {
    throw new Error('body must be a string.');
  }
  if (
    input.json !== undefined &&
    (typeof input.json !== 'object' || input.json === null || Array.isArray(input.json))
  ) {
    throw new Error('json must be a JSON object.');
  }
  if (
    (input.body !== undefined || input.json !== undefined) &&
    (method === 'GET' || method === 'HEAD')
  ) {
    throw new Error('GET and HEAD requests cannot include a body.');
  }
  if (
    (typeof input.body === 'string' && input.body.length > MAX_REQUEST_CHARS) ||
    (input.json !== undefined && JSON.stringify(input.json).length > MAX_REQUEST_CHARS)
  ) {
    throw new Error(`The request body exceeds the ${MAX_REQUEST_CHARS}-character limit.`);
  }

  let payload: string | undefined;
  if (input.json !== undefined) {
    payload = JSON.stringify(input.json);
    if (!Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json';
    }
  } else if (typeof input.body === 'string') {
    payload = input.body;
  }
  if (!Object.keys(headers).some((name) => name.toLowerCase() === 'user-agent')) {
    headers['User-Agent'] = `${APP_NAME}/${APP_VERSION}`;
  }
  const timeoutMs = normalizeTimeout(input.timeoutMs);

  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: payload,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    text = await readBoundedText(response);
  } catch (error) {
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new Error(`The request to ${url.host} timed out after ${timeoutMs} ms.`);
    }
    const code = (error as { cause?: { code?: unknown } } | undefined)?.cause?.code;
    throw new Error(`Could not reach ${url.host}${typeof code === 'string' ? ` (${code})` : ''}.`);
  }

  const contentType = (response.headers.get('content-type') ?? '').split(';', 1)[0].trim();
  const isJson = /json/i.test(contentType);
  const textLike =
    !contentType ||
    /^text\//i.test(contentType) ||
    /json|xml|javascript|x-www-form-urlencoded|graphql|yaml|csv/i.test(contentType);
  const binary = !textLike || text.includes('\0');
  let body: unknown = null;
  let truncated = false;
  let totalChars = 0;
  if (!binary) {
    totalChars = text.length;
    let parsed: unknown = undefined;
    let parsedText = '';
    if (isJson || /^\s*(?:\{|\[)/.test(text)) {
      try {
        parsed = JSON.parse(text);
        parsedText = JSON.stringify(parsed) ?? '';
      } catch {
        parsed = undefined;
      }
    }
    if (parsed !== undefined && parsedText.length <= MAX_BODY_CHARS) {
      body = parsed;
    } else {
      body = text.slice(0, MAX_BODY_CHARS);
      truncated = parsed !== undefined ? true : text.length > MAX_BODY_CHARS;
    }
  }
  return {
    ok: response.status >= 200 && response.status < 300,
    status: response.status,
    contentType: contentType || null,
    ...(binary ? { binary: true } : { body, truncated, totalChars }),
    ...(response.headers.get('location') ? { location: response.headers.get('location') } : {}),
    ...(response.headers.get('retry-after')
      ? { retryAfter: response.headers.get('retry-after') }
      : {}),
    note: 'Redirects are not followed. Inspect status and location, then make a new request if needed.',
  };
}
