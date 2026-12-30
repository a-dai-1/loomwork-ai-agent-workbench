import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export interface FakeGitHubUser {
  id: number;
  login: string;
  name: string;
  avatar_url?: string;
}

interface DeviceRecord {
  user: FakeGitHubUser;
  sequence: number;
  pendingRemaining: number;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

/** A local stand-in for GitHub's Device Flow and /user endpoints. */
export class FakeGitHub {
  readonly server: Server;
  baseUrl = '';
  pendingPolls = 0;
  queue: FakeGitHubUser[] = [];
  startCount = 0;
  pollCount = 0;
  userCount = 0;
  lastDeviceForm: URLSearchParams | null = null;
  lastTokenForm: URLSearchParams | null = null;
  private readonly devices = new Map<string, DeviceRecord>();
  private readonly tokens = new Map<string, FakeGitHubUser>();

  constructor() {
    this.server = createServer((req, res) => {
      void this.handle(req, res).catch((error: unknown) => {
        sendJson(res, 500, { error: 'fake_github_error', detail: String(error) });
      });
    });
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    const address = this.server.address();
    if (!address || typeof address === 'string') throw new Error('Fake GitHub failed to listen');
    this.baseUrl = `http://127.0.0.1:${address.port}`;
    return this;
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', this.baseUrl);
    if (req.method === 'POST' && url.pathname === '/login/device/code') {
      this.startCount += 1;
      this.lastDeviceForm = new URLSearchParams(await readBody(req));
      const sequence = this.startCount;
      const user = this.queue.shift() ?? {
        id: 10000 + sequence,
        login: `tester${sequence}`,
        name: 'Test User',
      };
      const deviceCode = `device-code-${sequence}`;
      this.devices.set(deviceCode, {
        user,
        sequence,
        pendingRemaining: this.pendingPolls,
      });
      sendJson(res, 200, {
        device_code: deviceCode,
        user_code: `TEST-${sequence}`,
        verification_uri: `${this.baseUrl}/login/device`,
        expires_in: 900,
        interval: 0,
      });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/login/oauth/access_token') {
      this.pollCount += 1;
      const form = new URLSearchParams(await readBody(req));
      this.lastTokenForm = form;
      const deviceCode = form.get('device_code') ?? '';
      const device = this.devices.get(deviceCode);
      if (!device) {
        sendJson(res, 200, { error: 'invalid_grant' });
        return;
      }
      if (device.pendingRemaining > 0) {
        device.pendingRemaining -= 1;
        sendJson(res, 200, { error: 'authorization_pending' });
        return;
      }
      const token = `fake-access-token-${device.sequence}`;
      this.tokens.set(token, device.user);
      this.devices.delete(deviceCode);
      sendJson(res, 200, { access_token: token, token_type: 'bearer', scope: 'read:user' });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/user') {
      this.userCount += 1;
      const auth = req.headers.authorization ?? '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      const user = this.tokens.get(token);
      if (!user) {
        sendJson(res, 401, { message: 'Bad credentials' });
        return;
      }
      sendJson(res, 200, user);
      return;
    }
    sendJson(res, 404, { message: 'Not found' });
  }
}
