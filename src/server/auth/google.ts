import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { APP_NAME, APP_VERSION } from '../../shared/constants';
import type { GoogleLoginStart } from '../../shared/types';
import type { GoogleOAuthConfig } from '../config';
import { AppError } from '../errors';
import { errorMessage, truncateText } from '../utils';

export interface GoogleProfile {
  googleId: string;
  login: string;
  name: string;
  avatarUrl: string | null;
}

export type GooglePollOutcome =
  | { status: 'pending' }
  | { status: 'denied' }
  | { status: 'expired' }
  | { status: 'error' }
  | { status: 'authenticated'; profile: GoogleProfile };

export interface GoogleCallbackResult {
  kind: 'success' | 'cancelled' | 'invalid' | 'error';
  httpStatus: number;
}

interface GoogleFlowRecord {
  flowId: string;
  state: string;
  codeVerifier: string;
  redirectUri: string;
  expiresAt: number;
  status: 'pending' | 'authenticated' | 'denied' | 'error';
  profile?: GoogleProfile;
}

const GOOGLE_TIMEOUT_MS = 15_000;
const GOOGLE_FLOW_TTL_SECONDS = 600;
const MAX_ACTIVE_FLOWS = 100;
const GOOGLE_SUB_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function validHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Google OAuth 2.0 Authorization Code flow with PKCE and a loopback callback.
 * The browser that completes consent only renders a result page; the desktop
 * app or browser tab that started the flow polls and receives its own session.
 */
export class GoogleOAuthService {
  private readonly flows = new Map<string, GoogleFlowRecord>();
  private readonly states = new Map<string, string>();

  constructor(private readonly config: GoogleOAuthConfig) {}

  get enabled(): boolean {
    return this.config.clientId.length > 0;
  }

  private prune(now: number): void {
    for (const [flowId, flow] of this.flows) {
      if (flow.expiresAt <= now) {
        this.flows.delete(flowId);
        this.states.delete(flow.state);
      }
    }
    while (this.flows.size >= MAX_ACTIVE_FLOWS) {
      const oldest = this.flows.keys().next().value as string | undefined;
      if (!oldest) break;
      const flow = this.flows.get(oldest);
      if (flow) this.states.delete(flow.state);
      this.flows.delete(oldest);
    }
  }

  private deleteFlow(flow: GoogleFlowRecord): void {
    this.flows.delete(flow.flowId);
    this.states.delete(flow.state);
  }

  async start(redirectOrigin: string): Promise<GoogleLoginStart> {
    if (!this.enabled) {
      throw new AppError('GOOGLE_NOT_CONFIGURED', 503, 'Google sign-in is not configured.');
    }
    let redirectUri: string;
    try {
      const origin = new URL(redirectOrigin);
      if (origin.protocol !== 'http:' && origin.protocol !== 'https:') throw new Error('bad');
      redirectUri = new URL('/api/auth/google/callback', origin.origin).toString();
    } catch {
      throw new AppError('VALIDATION_ERROR', 400, 'Invalid application origin.');
    }

    const now = Date.now();
    this.prune(now);
    const flowId = randomUUID();
    const state = randomBytes(24).toString('base64url');
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
    const flow: GoogleFlowRecord = {
      flowId,
      state,
      codeVerifier,
      redirectUri,
      expiresAt: now + GOOGLE_FLOW_TTL_SECONDS * 1000,
      status: 'pending',
    };
    this.flows.set(flowId, flow);
    this.states.set(state, flowId);

    const authUrl = new URL(`${this.config.authBase}/o/oauth2/v2/auth`);
    authUrl.search = new URLSearchParams({
      client_id: this.config.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    return {
      flowId,
      authUrl: authUrl.toString(),
      expiresIn: GOOGLE_FLOW_TTL_SECONDS,
      interval: 1,
      waitTimeoutMs: this.config.waitTimeoutMs,
    };
  }

  async handleCallback(input: {
    state?: unknown;
    code?: unknown;
    error?: unknown;
  }): Promise<GoogleCallbackResult> {
    const now = Date.now();
    this.prune(now);
    const state = typeof input.state === 'string' ? input.state : '';
    const flowId = state ? this.states.get(state) : undefined;
    const flow = flowId ? this.flows.get(flowId) : undefined;
    if (!flow || flow.status !== 'pending' || flow.expiresAt <= now) {
      if (flow && flow.expiresAt <= now) this.deleteFlow(flow);
      return { kind: 'invalid', httpStatus: 400 };
    }
    // A callback state is single-use regardless of the authorization outcome.
    this.states.delete(state);

    const error = typeof input.error === 'string' ? input.error : '';
    if (error) {
      flow.status = error === 'access_denied' ? 'denied' : 'error';
      return error === 'access_denied'
        ? { kind: 'cancelled', httpStatus: 200 }
        : { kind: 'error', httpStatus: 400 };
    }
    const code = typeof input.code === 'string' ? input.code.trim() : '';
    if (!code) {
      flow.status = 'error';
      return { kind: 'error', httpStatus: 400 };
    }
    try {
      const profile = await this.exchangeCode(code, flow);
      flow.status = 'authenticated';
      flow.profile = profile;
      return { kind: 'success', httpStatus: 200 };
    } catch (error) {
      flow.status = 'error';
      console.warn(
        `[auth] Google sign-in failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return { kind: 'error', httpStatus: 502 };
    }
  }

  poll(flowId: string): GooglePollOutcome {
    this.prune(Date.now());
    const flow = this.flows.get(flowId);
    if (!flow) return { status: 'expired' };
    if (flow.status === 'pending') return { status: 'pending' };
    this.deleteFlow(flow);
    if (flow.status === 'denied') return { status: 'denied' };
    if (flow.status === 'error' || !flow.profile) return { status: 'error' };
    return { status: 'authenticated', profile: flow.profile };
  }

  private async postToken(body: URLSearchParams): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await fetch(`${this.config.tokenBase}/token`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': `${APP_NAME}/${APP_VERSION}`,
        },
        body,
        signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
      });
    } catch (error) {
      console.warn(`[auth] Google token request failed: ${errorMessage(error)}`);
      throw new Error('Google token endpoint is unavailable.');
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new Error('Google returned an invalid token response.');
    }
    if (
      !response.ok ||
      typeof payload !== 'object' ||
      payload === null ||
      (payload as { error?: unknown }).error !== undefined
    ) {
      throw new Error(`Google token exchange failed (HTTP ${response.status}).`);
    }
    return payload as Record<string, unknown>;
  }

  private async fetchUserInfo(accessToken: string): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await fetch(`${this.config.userinfoBase}/v1/userinfo`, {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${accessToken}`,
          'User-Agent': `${APP_NAME}/${APP_VERSION}`,
        },
        signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
      });
    } catch (error) {
      console.warn(`[auth] Google profile request failed: ${errorMessage(error)}`);
      throw new Error('Google profile endpoint is unavailable.');
    }
    if (!response.ok) {
      throw new Error(`Google profile request failed (HTTP ${response.status}).`);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new Error('Google returned an invalid profile response.');
    }
    if (typeof payload !== 'object' || payload === null) {
      throw new Error('Google returned an invalid profile.');
    }
    return payload as Record<string, unknown>;
  }

  private async exchangeCode(code: string, flow: GoogleFlowRecord): Promise<GoogleProfile> {
    const form = new URLSearchParams({
      client_id: this.config.clientId,
      code,
      code_verifier: flow.codeVerifier,
      grant_type: 'authorization_code',
      redirect_uri: flow.redirectUri,
    });
    if (this.config.clientSecret) form.set('client_secret', this.config.clientSecret);
    const tokenPayload = await this.postToken(form);
    const accessToken = tokenPayload.access_token;
    if (typeof accessToken !== 'string' || !accessToken) {
      throw new Error('Google returned no access token.');
    }
    const data = await this.fetchUserInfo(accessToken);
    const rawId = data.sub;
    const googleId = typeof rawId === 'string' ? rawId.trim() : '';
    if (!GOOGLE_SUB_PATTERN.test(googleId)) {
      throw new Error('Google returned an invalid subject identifier.');
    }
    const email =
      typeof data.email === 'string' && data.email.trim()
        ? truncateText(data.email.trim(), 100)
        : '';
    const rawName = typeof data.name === 'string' ? data.name.trim() : '';
    return {
      googleId,
      login: email || `google-${googleId.slice(0, 20)}`,
      name: truncateText(rawName || email || 'Google user', 100),
      avatarUrl: validHttpUrl(data.picture) ? data.picture : null,
    };
  }
}
