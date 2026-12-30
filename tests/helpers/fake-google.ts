import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export interface FakeGoogleUser {
  sub: string;
  email: string;
  name: string;
  picture?: string;
}

interface PendingCode {
  redirectUri: string;
  codeChallenge: string;
  user: FakeGoogleUser;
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

/** A local stand-in for Google's OAuth authorization, token, and userinfo endpoints. */
export class FakeGoogle {
  readonly server: Server;
  baseUrl = '';
  readonly clientId: string;
  readonly clientSecret: string | null;
  readonly queue: FakeGoogleUser[] = [];
  authorizationRequests = 0;
  tokenRequests = 0;
  userinfoRequests = 0;
  lastAuthParams: URLSearchParams | null = null;
  lastTokenForm: URLSearchParams | null = null;
  lastUserinfoAuthorization = '';
  nextAuthorizationError: string | null = null;
  failNextToken = false;
  private readonly codes = new Map<string, PendingCode>();
  private readonly tokens = new Map<string, FakeGoogleUser>();
  private sequence = 0;

  constructor(options: { clientId: string; clientSecret?: string }) {
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret ?? null;
    this.server = createServer((req, res) => {
      void this.handle(req, res).catch(() => {
        if (!res.headersSent) sendJson(res, 500, { error: 'fake_google_error' });
        else res.end();
      });
    });
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    const address = this.server.address();
    if (!address || typeof address === 'string') throw new Error('Fake Google failed to listen');
    this.baseUrl = `http://127.0.0.1:${address.port}`;
    return this;
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private defaultUser(): FakeGoogleUser {
    return {
      sub: '100000000000000000001',
      email: 'chrome.tester@example.test',
      name: 'Chrome Tester',
    };
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', this.baseUrl);
    if (req.method === 'GET' && url.pathname === '/o/oauth2/v2/auth') {
      this.authorizationRequests += 1;
      const params = url.searchParams;
      this.lastAuthParams = params;
      if (
        params.get('client_id') !== this.clientId ||
        params.get('response_type') !== 'code' ||
        params.get('code_challenge_method') !== 'S256' ||
        !params.get('code_challenge') ||
        !params.get('state') ||
        !params.get('redirect_uri') ||
        !(params.get('scope') ?? '').includes('openid')
      ) {
        sendJson(res, 400, { error: 'invalid_authorization_request' });
        return;
      }
      const redirectUri = params.get('redirect_uri') ?? '';
      const state = params.get('state') ?? '';
      const location = new URL(redirectUri);
      if (this.nextAuthorizationError) {
        location.searchParams.set('error', this.nextAuthorizationError);
        location.searchParams.set('state', state);
        this.nextAuthorizationError = null;
        res.writeHead(302, { Location: location.toString() });
        res.end();
        return;
      }
      const code = `google-auth-code-${++this.sequence}`;
      const codeChallenge = params.get('code_challenge') ?? '';
      const user = this.queue.shift() ?? this.defaultUser();
      this.codes.set(code, { redirectUri, codeChallenge, user });
      location.searchParams.set('code', code);
      location.searchParams.set('state', state);
      res.writeHead(302, { Location: location.toString() });
      res.end();
      return;
    }

    if (req.method === 'POST' && url.pathname === '/token') {
      this.tokenRequests += 1;
      const form = new URLSearchParams(await readBody(req));
      this.lastTokenForm = form;
      const code = form.get('code') ?? '';
      const pending = this.codes.get(code);
      const verifier = form.get('code_verifier') ?? '';
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      const secretOk =
        this.clientSecret === null || form.get('client_secret') === this.clientSecret;
      if (
        !pending ||
        form.get('client_id') !== this.clientId ||
        form.get('grant_type') !== 'authorization_code' ||
        form.get('redirect_uri') !== pending.redirectUri ||
        !verifier ||
        challenge !== pending.codeChallenge ||
        !secretOk ||
        this.failNextToken
      ) {
        this.failNextToken = false;
        sendJson(res, 400, { error: 'invalid_grant' });
        return;
      }
      this.codes.delete(code);
      const token = `fake-google-access-token-${this.tokenRequests}`;
      this.tokens.set(token, pending.user);
      sendJson(res, 200, {
        access_token: token,
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'openid email profile',
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/v1/userinfo') {
      this.userinfoRequests += 1;
      const authorization = String(req.headers.authorization ?? '');
      this.lastUserinfoAuthorization = authorization;
      const accept = String(req.headers.accept ?? '');
      const userAgent = String(req.headers['user-agent'] ?? '');
      const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
      const user = this.tokens.get(token);
      if (!user || !accept.includes('application/json') || !userAgent.startsWith('LoomWork/')) {
        sendJson(res, 401, { error: 'invalid_token' });
        return;
      }
      sendJson(res, 200, user);
      return;
    }

    sendJson(res, 404, { error: 'not_found' });
  }
}
