import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export interface FakeItem {
  id: number;
  title: string;
  note?: string;
}

export interface FakeUpstreamCall {
  method: string;
  path: string;
  authorization: string | undefined;
  apiKey: string | undefined;
  body: unknown;
}

const BEARER_TOKEN = 'test-connector-token';
const HEADER_TOKEN = 'test-header-token';

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return {};
  return JSON.parse(text) as unknown;
}

function send(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

/**
 * A small upstream service for connector gateway tests. It follows the same
 * response/authentication conventions as myBlog: HTTP 200 with success:false is
 * a business failure, and protected routes rely on Authorization: Bearer.
 */
export class FakeConnectorApi {
  readonly items = new Map<number, FakeItem>();
  readonly calls: FakeUpstreamCall[] = [];
  baseUrl = '';
  /** Return HTTP 500 with success:false on the next update. */
  failNextWrite = false;
  /** Return HTTP 200 with success:false on updates. */
  failBusiness = false;
  /** Omit the title property from read-back responses. */
  hideTitleOnRead = false;
  /** Store titles in lower case to simulate a transformed write result. */
  lowercaseOnWrite = false;

  private server: Server | null = null;

  constructor() {
    this.items.set(1, { id: 1, title: 'Original title', note: 'Original note' });
    this.items.set(2, { id: 2, title: 'Second title', note: 'Second note' });
  }

  async start(): Promise<this> {
    this.server = createServer((req, res) => {
      void this.handle(req, res).catch(() => {
        if (!res.headersSent) send(res, 500, { success: false, message: 'Fake upstream error' });
        else res.end();
      });
    });
    const server = this.server;
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = this.server.address();
    if (!address || typeof address === 'string') throw new Error('Fake upstream did not start.');
    this.baseUrl = `http://127.0.0.1:${address.port}`;
    return this;
  }

  async close(): Promise<void> {
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  updates(): FakeUpstreamCall[] {
    return this.calls.filter(
      (call) => call.method === 'POST' && /^\/items\/\d+\/update$/.test(call.path),
    );
  }

  private authorized(req: IncomingMessage): boolean {
    return (
      req.headers.authorization === `Bearer ${BEARER_TOKEN}` ||
      req.headers['x-api-key'] === HEADER_TOKEN
    );
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const method = req.method ?? 'GET';
    const body = method === 'GET' || method === 'HEAD' ? undefined : await readJson(req);
    this.calls.push({
      method,
      path: url.pathname,
      authorization: req.headers.authorization,
      apiKey: typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'] : undefined,
      body,
    });

    const itemMatch = /^\/items\/(\d+)$/.exec(url.pathname);
    const updateMatch = /^\/items\/(\d+)\/update$/.exec(url.pathname);

    if (method === 'GET' && url.pathname === '/redirect') {
      res.writeHead(302, {
        Location: 'http://169.254.169.254/latest/meta-data/',
        'Content-Type': 'text/plain',
      });
      res.end('Redirecting');
      return;
    }

    if (method === 'GET' && url.pathname === '/items') {
      if (!this.authorized(req)) {
        send(res, 200, { success: false, message: 'Unauthorized', code: 401 });
        return;
      }
      send(res, 200, {
        success: true,
        data: { items: [...this.items.values()], total: this.items.size },
      });
      return;
    }

    if (method === 'GET' && itemMatch) {
      if (!this.authorized(req)) {
        send(res, 200, { success: false, message: 'Unauthorized', code: 401 });
        return;
      }
      const item = this.items.get(Number(itemMatch[1]));
      if (!item) {
        send(res, 200, { success: false, message: 'Item not found', code: 404 });
        return;
      }
      send(res, 200, {
        success: true,
        data: this.hideTitleOnRead ? { id: item.id, note: item.note } : { ...item },
      });
      return;
    }

    if (method === 'POST' && updateMatch) {
      if (!this.authorized(req)) {
        send(res, 401, { success: false, message: 'Unauthorized' });
        return;
      }
      if (this.failNextWrite) {
        this.failNextWrite = false;
        send(res, 500, { success: false, message: 'Simulated upstream failure' });
        return;
      }
      if (this.failBusiness) {
        send(res, 200, { success: false, message: 'Simulated business validation failure' });
        return;
      }
      const item = this.items.get(Number(updateMatch[1]));
      if (!item) {
        send(res, 200, { success: false, message: 'Item not found', code: 404 });
        return;
      }
      const payload = body as Record<string, unknown>;
      if (typeof payload.title === 'string') {
        item.title = this.lowercaseOnWrite ? payload.title.toLowerCase() : payload.title;
      }
      if (typeof payload.note === 'string') item.note = payload.note;
      send(res, 200, { success: true, message: 'Item updated', data: null });
      return;
    }

    send(res, 404, { success: false, message: 'Unknown fake upstream route' });
  }
}

export const FAKE_API_TOKENS = { BEARER_TOKEN, HEADER_TOKEN };

/** OpenAPI test document for the fake items service. */
export function fakeItemsSpec(baseUrl: string): string {
  return JSON.stringify({
    openapi: '3.0.3',
    info: { title: 'Fake Items API', version: '1.0.0' },
    servers: [{ url: baseUrl }],
    paths: {
      '/items': {
        get: {
          operationId: 'listItems',
          summary: 'List items',
          description: 'List every item. Requires authentication.',
          responses: { '200': { description: 'Items' } },
        },
      },
      '/items/{id}': {
        get: {
          operationId: 'getItem',
          summary: 'Get one item',
          description: 'Read a single item by its numeric id.',
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'integer', minimum: 1 },
              description: 'Item id',
            },
          ],
          responses: { '200': { description: 'Item' } },
        },
      },
      '/items/{id}/update': {
        post: {
          operationId: 'updateItem',
          summary: 'Update an item',
          description: 'Partially update an item title or note.',
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'integer', minimum: 1 },
              description: 'Item id',
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    title: { type: 'string', minLength: 1, maxLength: 120 },
                    note: { type: 'string', maxLength: 200 },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'Updated' } },
        },
      },
    },
  });
}
