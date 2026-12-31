import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_TIMEOUT_MS, ApiError, api } from '../../src/client/lib/api';

describe('client API request timeout', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('rejects a stalled local API request with REQUEST_TIMEOUT', async () => {
    const timeoutController = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeoutController.signal);
    const fetchMock = vi.fn(
      (_input: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          });
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const pending = api('/mcp');
    const assertion = expect(pending).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).code).toBe('REQUEST_TIMEOUT');
      expect((error as ApiError).status).toBe(504);
      return true;
    });
    await Promise.resolve();
    timeoutController.abort(new DOMException('The operation timed out.', 'TimeoutError'));
    await assertion;
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(API_TIMEOUT_MS).toBe(60_000);
  });

  it('uses a custom timeout for long-running requests', async () => {
    const timeoutSpy = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation(() => new AbortController().signal);
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      api('/connectors/generate', {
        method: 'POST',
        body: { sources: [] },
        timeoutMs: 300_000,
      }),
    ).resolves.toEqual({ ok: true });
    expect(timeoutSpy).toHaveBeenCalledWith(300_000);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
