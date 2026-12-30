import { randomUUID } from 'node:crypto';
import type { ReasoningEffort } from '../../shared/types';
import { resolveChatEndpoint } from '../providers/store';
import { errorMessage, redactSecrets, truncateText } from '../utils';

export interface OpenAiToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
}

export interface OpenAiToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface CompletionStreamOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: OpenAiMessage[];
  tools?: OpenAiToolDefinition[];
  reasoningEffort?: ReasoningEffort;
  signal: AbortSignal;
  /** Maximum silence between response headers and chunks. Defaults to 60 seconds. */
  idleTimeoutMs?: number;
  onContent?: (delta: string) => void;
  onThinking?: (delta: string) => void;
}

export interface CompletionStreamResult {
  content: string;
  thinking: string;
  toolCalls: OpenAiToolCall[];
  finishReason: string | null;
}

export class ModelRequestError extends Error {
  readonly status: number | undefined;
  readonly code: 'MODEL_REQUEST_FAILED' | 'MODEL_TIMEOUT';

  constructor(
    message: string,
    status?: number,
    code: 'MODEL_REQUEST_FAILED' | 'MODEL_TIMEOUT' = 'MODEL_REQUEST_FAILED',
  ) {
    super(message);
    this.name = 'ModelRequestError';
    this.status = status;
    this.code = code;
  }
}

export const MODEL_IDLE_TIMEOUT_MS = 60_000;

interface PartialToolCall {
  id: string;
  name: string;
  arguments: string;
}

function generateCallId(index: number): string {
  return `call_${index}_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
}

function textFromContent(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  const parts: string[] = [];
  for (const part of value) {
    if (typeof part !== 'object' || part === null) continue;
    const item = part as Record<string, unknown>;
    if (typeof item.text === 'string') parts.push(item.text);
  }
  return parts.join('');
}

function parseToolCall(raw: unknown, index: number): OpenAiToolCall | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const item = raw as Record<string, unknown>;
  const fn = (item.function ?? {}) as Record<string, unknown>;
  const name = typeof fn.name === 'string' ? fn.name : '';
  if (!name) return null;
  let args = '';
  if (typeof fn.arguments === 'string') args = fn.arguments;
  else if (fn.arguments !== undefined) {
    try {
      args = JSON.stringify(fn.arguments);
    } catch {
      args = '{}';
    }
  }
  return {
    id: typeof item.id === 'string' && item.id ? item.id : generateCallId(index),
    type: 'function',
    function: { name, arguments: args },
  };
}

function applyDelta(
  delta: Record<string, unknown>,
  state: { content: string; thinking: string },
  toolCalls: Map<number, PartialToolCall>,
  callbacks: { onContent?: (delta: string) => void; onThinking?: (delta: string) => void },
): void {
  const reasoning = delta.reasoning_content ?? delta.thinking;
  if (typeof reasoning === 'string' && reasoning) {
    state.thinking += reasoning;
    callbacks.onThinking?.(reasoning);
  }
  const content = textFromContent(delta.content);
  if (content) {
    state.content += content;
    callbacks.onContent?.(content);
  }
  if (Array.isArray(delta.tool_calls)) {
    for (const rawPart of delta.tool_calls) {
      if (typeof rawPart !== 'object' || rawPart === null) continue;
      const part = rawPart as Record<string, unknown>;
      const index =
        typeof part.index === 'number' && Number.isInteger(part.index) && part.index >= 0
          ? part.index
          : toolCalls.size;
      const target = toolCalls.get(index) ?? { id: '', name: '', arguments: '' };
      if (typeof part.id === 'string' && part.id) target.id = part.id;
      if (typeof part.function === 'object' && part.function !== null) {
        const fn = part.function as Record<string, unknown>;
        if (typeof fn.name === 'string' && fn.name) target.name += fn.name;
        if (typeof fn.arguments === 'string' && fn.arguments) target.arguments += fn.arguments;
        else if (fn.arguments !== undefined && typeof fn.arguments !== 'string') {
          try {
            target.arguments += JSON.stringify(fn.arguments);
          } catch {
            // Ignore non-serializable argument fragments.
          }
        }
      }
      toolCalls.set(index, target);
    }
  }
}

function finalizeToolCalls(toolCalls: Map<number, PartialToolCall>): OpenAiToolCall[] {
  return [...toolCalls.entries()]
    .sort(([a], [b]) => a - b)
    .filter(([, call]) => call.name.length > 0)
    .map(([index, call]) => ({
      id: call.id || generateCallId(index),
      type: 'function' as const,
      function: { name: call.name, arguments: call.arguments || '{}' },
    }));
}

export async function streamCompletion(
  options: CompletionStreamOptions,
): Promise<CompletionStreamResult> {
  const {
    baseUrl,
    apiKey,
    model,
    messages,
    tools,
    reasoningEffort,
    signal,
    idleTimeoutMs = MODEL_IDLE_TIMEOUT_MS,
  } = options;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream, application/json',
  };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const baseBody: Record<string, unknown> = {
    model,
    messages,
    stream: true,
  };
  if (tools && tools.length > 0) {
    baseBody.tools = tools;
    baseBody.tool_choice = 'auto';
  }
  if (reasoningEffort) baseBody.reasoning_effort = reasoningEffort;

  const endpoint = resolveChatEndpoint(baseUrl);
  const timeoutController = new AbortController();
  const requestSignal = AbortSignal.any([signal, timeoutController.signal]);
  let timedOut = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const clearIdleTimer = (): void => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };
  const armIdleTimer = (): void => {
    clearIdleTimer();
    if (!Number.isFinite(idleTimeoutMs) || idleTimeoutMs <= 0) return;
    idleTimer = setTimeout(() => {
      timedOut = true;
      timeoutController.abort();
    }, idleTimeoutMs);
    idleTimer.unref?.();
  };
  const timeoutMessage = (): string => {
    const seconds = Math.max(1, Math.round(idleTimeoutMs / 1000));
    return `The model provider did not respond for ${seconds} seconds.`;
  };
  const timedOutError = (): ModelRequestError =>
    new ModelRequestError(timeoutMessage(), undefined, 'MODEL_TIMEOUT');
  const post = (payload: Record<string, unknown>): Promise<Response> => {
    armIdleTimer();
    return fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: requestSignal,
    });
  };

  try {
    let response: Response;
    try {
      response = await post(baseBody);
      if (!response.ok && response.status === 400 && 'reasoning_effort' in baseBody) {
        await response.arrayBuffer().catch(() => undefined);
        const fallbackBody = { ...baseBody };
        delete fallbackBody.reasoning_effort;
        response = await post(fallbackBody);
      }
    } catch (error) {
      if (signal.aborted) throw error;
      if (timedOut) throw timedOutError();
      throw new ModelRequestError(`Could not reach the model provider: ${errorMessage(error)}`);
    }

    if (!response.ok) {
      const raw = await response.text().catch(() => '');
      const detail = truncateText(redactSecrets(raw.replace(/\s+/g, ' ').trim(), [apiKey]), 600);
      throw new ModelRequestError(
        `Model request failed (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
        response.status,
      );
    }
    if (!response.body)
      throw new ModelRequestError('The model provider returned an empty response.');

    const state = { content: '', thinking: '' };
    const toolCalls = new Map<number, PartialToolCall>();
    let finishReason: string | null = null;

    const consumePayload = (rawPayload: string): void => {
      const payload = rawPayload.trim();
      if (!payload || payload === '[DONE]') return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(payload);
      } catch {
        return;
      }
      if (typeof parsed !== 'object' || parsed === null) return;
      const data = parsed as {
        choices?: Array<{
          delta?: Record<string, unknown>;
          finish_reason?: string | null;
        }>;
        error?: { message?: unknown };
      };
      if (data.error) {
        const message =
          typeof data.error.message === 'string' ? data.error.message : 'Unknown stream error';
        throw new ModelRequestError(
          `The model stream returned an error: ${truncateText(redactSecrets(message, [apiKey]), 400)}`,
        );
      }
      const choice = data.choices?.[0];
      if (!choice) return;
      if (choice.delta && typeof choice.delta === 'object') {
        applyDelta(choice.delta, state, toolCalls, {
          onContent: options.onContent,
          onThinking: options.onThinking,
        });
      }
      if (typeof choice.finish_reason === 'string') finishReason = choice.finish_reason;
    };

    const consumeJsonMessage = (payload: unknown): void => {
      if (typeof payload !== 'object' || payload === null) return;
      const data = payload as {
        choices?: Array<{
          message?: Record<string, unknown>;
          delta?: Record<string, unknown>;
          finish_reason?: string | null;
        }>;
        error?: { message?: unknown };
      };
      if (data.error) {
        const message =
          typeof data.error.message === 'string' ? data.error.message : 'Unknown response error';
        throw new ModelRequestError(
          `The model returned an error: ${truncateText(redactSecrets(message, [apiKey]), 400)}`,
        );
      }
      const choice = data.choices?.[0];
      if (!choice) return;
      if (choice.finish_reason) finishReason = choice.finish_reason;
      const message = choice.message ?? choice.delta;
      if (!message) return;
      const reasoning = message.reasoning_content ?? message.thinking;
      if (typeof reasoning === 'string' && reasoning) {
        state.thinking += reasoning;
        options.onThinking?.(reasoning);
      }
      const content = textFromContent(message.content);
      if (content) {
        state.content += content;
        options.onContent?.(content);
      }
      if (Array.isArray(message.tool_calls)) {
        (message.tool_calls as unknown[]).forEach((raw, index) => {
          const call = parseToolCall(raw, index);
          if (!call) return;
          toolCalls.set(index, {
            id: call.id,
            name: call.function.name,
            arguments: call.function.arguments,
          });
        });
      }
    };

    armIdleTimer();
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (contentType.includes('application/json')) {
      let parsed: unknown;
      try {
        parsed = await response.json();
      } catch (error) {
        if (signal.aborted) throw error;
        if (timedOut) throw timedOutError();
        throw new ModelRequestError('The model provider returned an invalid JSON response.');
      }
      consumeJsonMessage(parsed);
      return {
        content: state.content,
        thinking: state.thinking,
        toolCalls: finalizeToolCalls(toolCalls),
        finishReason,
      };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let sawData = false;

    const consumeBlock = (block: string): void => {
      const dataLines: string[] = [];
      for (const line of block.split(/\r?\n/)) {
        if (!line.startsWith('data:')) continue;
        const value = line.slice(5);
        dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
      }
      if (dataLines.length === 0) return;
      sawData = true;
      consumePayload(dataLines.join('\n'));
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        armIdleTimer();
        buffer += decoder.decode(value, { stream: true });
        let match = /\r?\n\r?\n/.exec(buffer);
        while (match) {
          consumeBlock(buffer.slice(0, match.index));
          buffer = buffer.slice(match.index + match[0].length);
          match = /\r?\n\r?\n/.exec(buffer);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        if (!sawData && buffer.trim().startsWith('{')) {
          try {
            consumeJsonMessage(JSON.parse(buffer));
          } catch (error) {
            if (error instanceof ModelRequestError) throw error;
            consumeBlock(buffer);
          }
        } else {
          consumeBlock(buffer);
        }
      }
    } catch (error) {
      if (signal.aborted || error instanceof ModelRequestError) throw error;
      if (timedOut) throw timedOutError();
      throw new ModelRequestError(
        `The model stream was interrupted: ${truncateText(redactSecrets(errorMessage(error), [apiKey]), 300)}`,
      );
    }

    return {
      content: state.content,
      thinking: state.thinking,
      toolCalls: finalizeToolCalls(toolCalls),
      finishReason,
    };
  } finally {
    clearIdleTimer();
  }
}
