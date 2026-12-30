import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ModelRequestError, streamCompletion } from '../../src/server/chat/openai';
import { FakeOpenAI, sseFrames, textSseReply } from '../helpers/fake-openai';

describe('OpenAI-compatible stream parsing', () => {
  let fake: FakeOpenAI;

  beforeEach(async () => {
    fake = await new FakeOpenAI().start();
  });

  afterEach(async () => {
    await fake.close();
  });

  it('parses fragmented SSE with reasoning, content, and incremental tool calls', async () => {
    const frames = sseFrames(
      [
        { reasoning_content: 'Think ' },
        { thinking: 'more' },
        { content: 'Hel' },
        { content: 'lo' },
        {
          tool_calls: [
            {
              index: 0,
              id: 'call_1',
              type: 'function',
              function: { name: 'echo', arguments: '{"te' },
            },
          ],
        },
        { tool_calls: [{ index: 0, function: { arguments: 'xt":"hi"}' } }] },
        {
          tool_calls: [
            {
              index: 1,
              id: 'call_2',
              type: 'function',
              function: { name: 'count_words', arguments: '{"text":"a b"}' },
            },
          ],
        },
      ],
      'tool_calls',
    ).join('');
    const rawChunks: string[] = [];
    let cursor = 0;
    const sizes = [1, 2, 5, 3, 17, 11, 29, 7];
    let sizeIndex = 0;
    while (cursor < frames.length) {
      const size = sizes[sizeIndex % sizes.length];
      rawChunks.push(frames.slice(cursor, cursor + size));
      cursor += size;
      sizeIndex += 1;
    }
    fake.enqueue({ kind: 'sse', rawChunks });

    const content: string[] = [];
    const thinking: string[] = [];
    const result = await streamCompletion({
      baseUrl: fake.baseUrl,
      apiKey: 'test-key',
      model: 'test-model',
      messages: [{ role: 'user', content: 'hi' }],
      signal: new AbortController().signal,
      onContent: (delta) => content.push(delta),
      onThinking: (delta) => thinking.push(delta),
    });

    expect(content.join('')).toBe('Hello');
    expect(thinking.join('')).toBe('Think more');
    expect(result.content).toBe('Hello');
    expect(result.thinking).toBe('Think more');
    expect(result.finishReason).toBe('tool_calls');
    expect(result.toolCalls).toEqual([
      {
        id: 'call_1',
        type: 'function',
        function: { name: 'echo', arguments: '{"text":"hi"}' },
      },
      {
        id: 'call_2',
        type: 'function',
        function: { name: 'count_words', arguments: '{"text":"a b"}' },
      },
    ]);
    expect(fake.requests[0].authorization).toBe('Bearer test-key');
    expect(fake.requests[0].body.stream).toBe(true);
  });

  it('accepts a non-streaming JSON response and invokes callbacks once', async () => {
    fake.enqueue({
      kind: 'json',
      body: {
        choices: [
          {
            message: {
              role: 'assistant',
              content: 'Answer',
              reasoning_content: 'Because',
              tool_calls: [
                {
                  id: 'call_json',
                  type: 'function',
                  function: { name: 'echo', arguments: '{"text":"ok"}' },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      },
    });
    const content: string[] = [];
    const result = await streamCompletion({
      baseUrl: fake.baseUrl,
      apiKey: '',
      model: 'test-model',
      messages: [{ role: 'user', content: 'hi' }],
      signal: new AbortController().signal,
      onContent: (delta) => content.push(delta),
    });
    expect(content).toEqual(['Answer']);
    expect(result.thinking).toBe('Because');
    expect(result.toolCalls[0].function.arguments).toBe('{"text":"ok"}');
    expect(fake.requests[0].authorization).toBeUndefined();
  });

  it('parses JSON that arrives without an event-stream content type', async () => {
    fake.enqueue({
      kind: 'sse',
      rawChunks: [
        JSON.stringify({
          choices: [{ message: { content: 'Sneaky JSON' }, finish_reason: 'stop' }],
        }),
      ],
    });
    const result = await streamCompletion({
      baseUrl: fake.baseUrl,
      apiKey: '',
      model: 'test-model',
      messages: [{ role: 'user', content: 'hi' }],
      signal: new AbortController().signal,
    });
    expect(result.content).toBe('Sneaky JSON');
  });

  it('retries once without reasoning_effort when a provider returns HTTP 400', async () => {
    fake.enqueue(
      { kind: 'json', status: 400, body: { error: { message: 'unknown reasoning_effort' } } },
      textSseReply(['ok']),
    );
    const result = await streamCompletion({
      baseUrl: fake.baseUrl,
      apiKey: '',
      model: 'test-model',
      messages: [{ role: 'user', content: 'hi' }],
      reasoningEffort: 'high',
      signal: new AbortController().signal,
    });
    expect(result.content).toBe('ok');
    expect(fake.requests).toHaveLength(2);
    expect(fake.requests[0].body.reasoning_effort).toBe('high');
    expect(fake.requests[1].body).not.toHaveProperty('reasoning_effort');
  });

  it('fails a stalled model stream after the idle timeout', async () => {
    let releaseHold!: () => void;
    const hold = new Promise<void>((resolve) => {
      releaseHold = resolve;
    });
    fake.enqueue({
      kind: 'sse-hold',
      rawChunks: ['data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'],
      hold,
    });
    const started = Date.now();
    try {
      await expect(
        streamCompletion({
          baseUrl: fake.baseUrl,
          apiKey: '',
          model: 'test-model',
          messages: [{ role: 'user', content: 'hi' }],
          signal: new AbortController().signal,
          idleTimeoutMs: 80,
        }),
      ).rejects.toSatisfy((error: unknown) => {
        expect(error).toBeInstanceOf(ModelRequestError);
        expect((error as ModelRequestError).code).toBe('MODEL_TIMEOUT');
        expect((error as Error).message).toContain('did not respond');
        return true;
      });
      expect(Date.now() - started).toBeLessThan(3_000);
    } finally {
      releaseHold();
    }
  });

  it('redacts API keys from upstream errors and surfaces stream error events', async () => {
    fake.enqueue({
      kind: 'json',
      status: 401,
      body: { error: { message: 'bad key sk-very-secret-value' } },
    });
    await expect(
      streamCompletion({
        baseUrl: fake.baseUrl,
        apiKey: 'sk-very-secret-value',
        model: 'test-model',
        messages: [{ role: 'user', content: 'hi' }],
        signal: new AbortController().signal,
      }),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(ModelRequestError);
      const message = (error as Error).message;
      expect(message).toContain('HTTP 401');
      expect(message).not.toContain('sk-very-secret-value');
      expect(message).toContain('***');
      return true;
    });

    fake.enqueue({
      kind: 'sse',
      rawChunks: [
        `data: ${JSON.stringify({ error: { message: 'stream failed with sk-very-secret-value' } })}\n\n`,
      ],
    });
    await expect(
      streamCompletion({
        baseUrl: fake.baseUrl,
        apiKey: 'sk-very-secret-value',
        model: 'test-model',
        messages: [{ role: 'user', content: 'hi' }],
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(/model stream returned an error/i);
  });
});
