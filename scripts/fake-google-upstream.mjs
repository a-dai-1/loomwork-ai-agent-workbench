import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

/**
 * Local stand-in for Google's authorization, token, and userinfo endpoints.
 * It auto-approves the configured account and validates PKCE and token headers.
 */
export function createFakeGoogle({
  clientId,
  clientSecret = null,
  token = 'fake-google-access-token-424242',
  user = {
    sub: '100000000000000000042',
    email: 'chrome.smoke@example.test',
    name: 'Chrome Smoke',
  },
} = {}) {
  if (!clientId) throw new Error('createFakeGoogle requires a clientId');
  const state = {
    baseUrl: '',
    autoApprove: true,
    authorizationRequests: 0,
    tokenRequests: 0,
    userinfoRequests: 0,
    lastAuthParams: null,
    lastTokenForm: null,
    lastUserinfoAuthorization: '',
  };
  const codes = new Map();
  const tokens = new Map();
  let sequence = 0;

  const server = createServer(async (req, res) => {
    try {
      const requestUrl = new URL(req.url ?? '/', state.baseUrl);
      if (req.method === 'GET' && requestUrl.pathname === '/o/oauth2/v2/auth') {
        state.authorizationRequests += 1;
        const params = requestUrl.searchParams;
        state.lastAuthParams = params;
        const redirectUri = params.get('redirect_uri') ?? '';
        const codeChallenge = params.get('code_challenge') ?? '';
        if (
          params.get('client_id') !== clientId ||
          params.get('response_type') !== 'code' ||
          params.get('code_challenge_method') !== 'S256' ||
          !codeChallenge ||
          !params.get('state') ||
          !(params.get('scope') ?? '').includes('openid')
        ) {
          sendJson(res, 400, { error: 'invalid_authorization_request' });
          return;
        }
        if (!state.autoApprove) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            '<!doctype html><meta charset="utf-8"><title>Google sign-in waiting</title><p>Waiting for approval</p>',
          );
          return;
        }
        const code = `smoke-google-code-${++sequence}`;
        codes.set(code, { redirectUri, codeChallenge });
        const location = new URL(redirectUri);
        location.searchParams.set('code', code);
        location.searchParams.set('state', params.get('state') ?? '');
        res.writeHead(302, { Location: location.toString() });
        res.end();
        return;
      }

      if (req.method === 'POST' && requestUrl.pathname === '/token') {
        state.tokenRequests += 1;
        const form = new URLSearchParams(await readBody(req));
        state.lastTokenForm = form;
        const code = form.get('code') ?? '';
        const pending = codes.get(code);
        const verifier = form.get('code_verifier') ?? '';
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        const secretOk = clientSecret === null || form.get('client_secret') === clientSecret;
        if (
          !pending ||
          form.get('client_id') !== clientId ||
          form.get('grant_type') !== 'authorization_code' ||
          form.get('redirect_uri') !== pending.redirectUri ||
          !verifier ||
          challenge !== pending.codeChallenge ||
          !secretOk
        ) {
          sendJson(res, 400, { error: 'invalid_grant' });
          return;
        }
        codes.delete(code);
        tokens.set(token, user);
        sendJson(res, 200, {
          access_token: token,
          token_type: 'Bearer',
          expires_in: 3600,
          scope: 'openid email profile',
        });
        return;
      }

      if (req.method === 'GET' && requestUrl.pathname === '/v1/userinfo') {
        state.userinfoRequests += 1;
        state.lastUserinfoAuthorization = String(req.headers.authorization ?? '');
        const accept = String(req.headers.accept ?? '');
        const userAgent = String(req.headers['user-agent'] ?? '');
        const authorization = state.lastUserinfoAuthorization;
        const tokenValue = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
        if (
          !tokens.has(tokenValue) ||
          !accept.includes('application/json') ||
          !userAgent.startsWith('LoomWork/')
        ) {
          sendJson(res, 401, { error: 'invalid_token' });
          return;
        }
        sendJson(res, 200, user);
        return;
      }

      sendJson(res, 404, { error: 'not_found' });
    } catch {
      if (!res.headersSent) sendJson(res, 500, { error: 'fake_google_error' });
      else res.end();
    }
  });

  return { server, state, token, user, clientId };
}
