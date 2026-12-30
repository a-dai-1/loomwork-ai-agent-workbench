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
 * A local stand-in for GitHub's Device Flow, token, and /user endpoints.
 * It rejects requests that omit the headers or form fields real GitHub needs,
 * so the smoke tests also catch regressions in the server's upstream contract.
 */
export function createFakeGitHub({
  clientId,
  pendingPolls = 0,
  token = 'fake-access-token-424242',
  userCode = 'ABCD-1234',
  user = { id: 424242, login: 'octo-smoke', name: 'Octo Smoke', avatar_url: null },
} = {}) {
  if (!clientId) throw new Error('createFakeGitHub requires a clientId');
  const state = {
    baseUrl: '',
    deviceStarts: 0,
    tokenPolls: 0,
    userRequests: 0,
    deviceAccept: '',
    tokenForm: null,
    userAuthorization: '',
  };
  const pendingByCode = new Map();

  const server = createServer(async (req, res) => {
    try {
      const requestUrl = new URL(req.url ?? '/', state.baseUrl);
      const accept = String(req.headers.accept ?? '');
      const userAgent = String(req.headers['user-agent'] ?? '');

      if (req.method === 'POST' && requestUrl.pathname === '/login/device/code') {
        state.deviceStarts += 1;
        state.deviceAccept = accept;
        const form = new URLSearchParams(await readBody(req));
        if (
          !accept.includes('application/json') ||
          !String(req.headers['content-type'] ?? '').startsWith(
            'application/x-www-form-urlencoded',
          ) ||
          !userAgent.startsWith('LoomWork/') ||
          form.get('client_id') !== clientId ||
          form.get('scope') !== 'read:user'
        ) {
          sendJson(res, 400, { error: 'invalid_device_request' });
          return;
        }
        const sequence = state.deviceStarts;
        const deviceCode = `smoke-device-code-${sequence}`;
        pendingByCode.set(deviceCode, pendingPolls);
        sendJson(res, 200, {
          device_code: deviceCode,
          user_code: userCode,
          verification_uri: `${state.baseUrl}/login/device`,
          expires_in: 900,
          interval: 0,
        });
        return;
      }

      if (req.method === 'POST' && requestUrl.pathname === '/login/oauth/access_token') {
        state.tokenPolls += 1;
        const form = new URLSearchParams(await readBody(req));
        state.tokenForm = form;
        if (
          !accept.includes('application/json') ||
          !userAgent.startsWith('LoomWork/') ||
          form.get('client_id') !== clientId ||
          form.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:device_code'
        ) {
          sendJson(res, 400, { error: 'invalid_token_request' });
          return;
        }
        const deviceCode = form.get('device_code') ?? '';
        const remaining = pendingByCode.get(deviceCode);
        if (remaining === undefined) {
          sendJson(res, 400, { error: 'invalid_grant' });
          return;
        }
        if (remaining > 0) {
          pendingByCode.set(deviceCode, remaining - 1);
          sendJson(res, 200, { error: 'authorization_pending' });
          return;
        }
        pendingByCode.delete(deviceCode);
        sendJson(res, 200, { access_token: token, token_type: 'bearer', scope: 'read:user' });
        return;
      }

      if (req.method === 'GET' && requestUrl.pathname === '/user') {
        state.userRequests += 1;
        state.userAuthorization = String(req.headers.authorization ?? '');
        if (
          state.userAuthorization !== `Bearer ${token}` ||
          !accept.includes('application/vnd.github+json') ||
          !req.headers['x-github-api-version'] ||
          !userAgent.startsWith('LoomWork/')
        ) {
          sendJson(res, 401, { message: 'Bad credentials' });
          return;
        }
        sendJson(res, 200, user);
        return;
      }

      sendJson(res, 404, { message: 'Not found' });
    } catch (error) {
      if (!res.headersSent) sendJson(res, 500, { error: 'fake_github_error' });
      res.end(JSON.stringify({ error: 'fake_github_error', detail: String(error) }));
    }
  });

  return { server, state, token, userCode };
}
