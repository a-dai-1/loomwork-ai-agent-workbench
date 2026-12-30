import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export interface FakeModelRequest {
  path: string;
  body: Record<string, unknown>;
  authorization: string | undefined;
}

export type FakeModelReplyObject =
  | { kind: 'json'; status?: number; body: unknown }
  | { kind: 'sse'; status?: number; rawChunks: string[] }
  | { kind: 'sse-hold'; status?: number; rawChunks: string[]; hold: Promise<void> };

export type FakeModelHandler = (
  request: FakeModelRequest,
) => FakeModelReplyObject | Promise<FakeModelReplyObject>;

export type FakeModelReply = FakeModelReplyObject | FakeModelHandler;
export type QueuedModelReply = FakeModelReply;

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

export function sseFrames(deltas: Array<Record<string, unknown>>, finishReason = 'stop'): string[] {
  const frames = deltas.map(
    (delta) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason: null }] })}\n\n`,
  );
  frames.push(
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finishReason }] })}\n\n`,
  );
  frames.push('data: [DONE]\n\n');
  return frames;
}

export function textSseReply(chunks: string[], finishReason = 'stop'): FakeModelReplyObject {
  return {
    kind: 'sse',
    rawChunks: sseFrames(
      chunks.map((content) => ({ content })),
      finishReason,
    ),
  };
}

export function toolCallsSseReply(
  calls: Array<{ id: string; name: string; arguments: unknown }>,
  preamble = '',
): FakeModelReplyObject {
  const deltas: Array<Record<string, unknown>> = [];
  if (preamble) deltas.push({ content: preamble });
  calls.forEach((call, index) => {
    deltas.push({
      tool_calls: [
        {
          index,
          id: call.id,
          type: 'function',
          function: {
            name: call.name,
            arguments:
              typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments),
          },
        },
      ],
    });
  });
  return {
    kind: 'sse',
    rawChunks: sseFrames(deltas, 'tool_calls'),
  };
}

export function jsonReply(content = 'pong', status = 200): FakeModelReplyObject {
  return {
    kind: 'json',
    status,
    body: {
      choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
    },
  };
}

/** Local fake for OpenAI-compatible /chat/completions requests. */
export class FakeOpenAI {
  readonly server: Server;
  baseUrl = '';
  requests: FakeModelRequest[] = [];
  queue: QueuedModelReply[] = [];

  constructor() {
    this.server = createServer((req, res) => {
      void this.handle(req, res).catch((error: unknown) => {
        if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: String(error) } }));
      });
    });
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    const address = this.server.address();
    if (!address || typeof address === 'string') throw new Error('Fake model failed to listen');
    this.baseUrl = `http://127.0.0.1:${address.port}/v1`;
    return this;
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  enqueue(...replies: QueuedModelReply[]): void {
    this.queue.push(...replies);
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const raw = await readBody(req);
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      body = {};
    }
    const request: FakeModelRequest = {
      path: req.url ?? '/',
      body,
      authorization: req.headers.authorization,
    };
    this.requests.push(request);

    const next = this.queue.shift();
    const reply: FakeModelReplyObject =
      typeof next === 'function'
        ? await next(request)
        : (next ?? { kind: 'json', body: { choices: [{ message: { content: 'pong' } }] } });

    if (reply.kind === 'json') {
      res.writeHead(reply.status ?? 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reply.body));
      return;
    }

    res.writeHead(reply.status ?? 200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    for (const chunk of reply.rawChunks) res.write(chunk);
    if (reply.kind === 'sse-hold') await reply.hold;
    res.end();
  }
}
