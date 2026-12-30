import { randomUUID } from 'node:crypto';
import { APP_NAME, APP_VERSION } from '../../shared/constants';
import type { DeviceFlowStart } from '../../shared/types';
import { AppError } from '../errors';
import type { GitHubOAuthConfig } from '../config';
import { errorMessage, truncateText } from '../utils';

export interface GitHubProfile {
  githubId: string;
  login: string;
  name: string;
  avatarUrl: string | null;
}

export type GitHubPollOutcome =
  | { status: 'pending' }
  | { status: 'slow_down'; interval: number }
  | { status: 'expired' }
  | { status: 'denied' }
  | { status: 'authenticated'; profile: GitHubProfile };

interface DeviceFlowRecord {
  deviceCode: string;
  interval: number;
  expiresAt: number;
}

interface DeviceCodeResponse {
  device_code?: unknown;
  user_code?: unknown;
  verification_uri?: unknown;
  expires_in?: unknown;
  interval?: unknown;
  error?: unknown;
  error_description?: unknown;
}

interface TokenResponse {
  access_token?: unknown;
  token_type?: unknown;
  scope?: unknown;
  error?: unknown;
  error_description?: unknown;
  interval?: unknown;
}

const GITHUB_TIMEOUT_MS = 15_000;
const MAX_ACTIVE_FLOWS = 100;

function formBody(values: Record<string, string>): URLSearchParams {
  return new URLSearchParams(values);
}

function validHttpsOrHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export class GitHubOAuthService {
  private readonly flows = new Map<string, DeviceFlowRecord>();

  constructor(private readonly config: GitHubOAuthConfig) {}

  get enabled(): boolean {
    return this.config.clientId.length > 0;
  }

  configure(clientId: string): void {
    this.config.clientId = clientId;
  }

  private async postForm(url: string, body: URLSearchParams): Promise<Response> {
    try {
      return await fetch(url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': `${APP_NAME}/${APP_VERSION}`,
        },
        body,
        signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
      });
    } catch (error) {
      console.warn(`[auth] GitHub request failed: ${errorMessage(error)}`);
      throw new AppError('UPSTREAM_UNAVAILABLE', 502, 'GitHub is unavailable.');
    }
  }

  private pruneFlows(now: number): void {
    for (const [flowId, flow] of this.flows) {
      if (flow.expiresAt <= now) this.flows.delete(flowId);
    }
    while (this.flows.size >= MAX_ACTIVE_FLOWS) {
      const oldest = this.flows.keys().next().value as string | undefined;
      if (!oldest) break;
      this.flows.delete(oldest);
    }
  }

  async start(): Promise<DeviceFlowStart> {
    if (!this.enabled) {
      throw new AppError('GITHUB_NOT_CONFIGURED', 503, 'GitHub sign-in is not configured.');
    }
    const response = await this.postForm(
      `${this.config.oauthBase}/login/device/code`,
      formBody({ client_id: this.config.clientId, scope: 'read:user' }),
    );
    let payload: DeviceCodeResponse;
    try {
      payload = (await response.json()) as DeviceCodeResponse;
    } catch {
      throw new AppError('UPSTREAM_UNAVAILABLE', 502, 'GitHub returned an invalid response.');
    }
    if (!response.ok || typeof payload.device_code !== 'string' || payload.error) {
      console.warn(
        `[auth] GitHub device code request failed (status ${response.status}, error ${String(payload.error ?? 'unknown')})`,
      );
      throw new AppError('UPSTREAM_UNAVAILABLE', 502, 'GitHub device authorization failed.');
    }

    const userCode = typeof payload.user_code === 'string' ? payload.user_code : '';
    const verificationUri =
      typeof payload.verification_uri === 'string' ? payload.verification_uri : '';
    const expiresIn =
      typeof payload.expires_in === 'number' && payload.expires_in > 0
        ? Math.floor(payload.expires_in)
        : 900;
    const interval =
      typeof payload.interval === 'number' && payload.interval >= 0
        ? Math.floor(payload.interval)
        : 5;
    if (
      !userCode ||
      !verificationUri ||
      !validHttpsOrHttpUrl(verificationUri) ||
      !payload.device_code
    ) {
      throw new AppError('UPSTREAM_UNAVAILABLE', 502, 'GitHub returned an invalid device flow.');
    }

    const now = Date.now();
    this.pruneFlows(now);
    const flowId = randomUUID();
    this.flows.set(flowId, {
      deviceCode: payload.device_code,
      interval,
      expiresAt: now + expiresIn * 1000,
    });
    return { flowId, userCode, verificationUri, expiresIn, interval };
  }

  async poll(flowId: string): Promise<GitHubPollOutcome> {
    const flow = this.flows.get(flowId);
    if (!flow) return { status: 'expired' };
    if (flow.expiresAt <= Date.now()) {
      this.flows.delete(flowId);
      return { status: 'expired' };
    }

    const response = await this.postForm(
      `${this.config.oauthBase}/login/oauth/access_token`,
      formBody({
        client_id: this.config.clientId,
        device_code: flow.deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
    );
    let payload: TokenResponse;
    try {
      payload = (await response.json()) as TokenResponse;
    } catch {
      throw new AppError('UPSTREAM_UNAVAILABLE', 502, 'GitHub returned an invalid response.');
    }

    if (typeof payload.error === 'string') {
      if (payload.error === 'authorization_pending') return { status: 'pending' };
      if (payload.error === 'slow_down') {
        const interval =
          typeof payload.interval === 'number' && payload.interval > flow.interval
            ? Math.floor(payload.interval)
            : flow.interval + 5;
        flow.interval = interval;
        return { status: 'slow_down', interval };
      }
      if (payload.error === 'expired_token') {
        this.flows.delete(flowId);
        return { status: 'expired' };
      }
      if (payload.error === 'access_denied') {
        this.flows.delete(flowId);
        return { status: 'denied' };
      }
      console.warn(`[auth] GitHub token endpoint returned error: ${payload.error}`);
      throw new AppError('OAUTH_ERROR', 400, 'GitHub authorization failed.');
    }

    if (!response.ok || typeof payload.access_token !== 'string' || !payload.access_token) {
      console.warn(`[auth] GitHub token exchange failed (status ${response.status})`);
      throw new AppError('UPSTREAM_UNAVAILABLE', 502, 'GitHub token exchange failed.');
    }

    // The flow is single-use and the GitHub access token is kept in memory only
    // for the profile lookup below.
    this.flows.delete(flowId);
    const profile = await this.fetchProfile(payload.access_token);
    return { status: 'authenticated', profile };
  }

  private async fetchProfile(accessToken: string): Promise<GitHubProfile> {
    let response: Response;
    try {
      response = await fetch(`${this.config.apiBase}/user`, {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${accessToken}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': `${APP_NAME}/${APP_VERSION}`,
        },
        signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
      });
    } catch (error) {
      console.warn(`[auth] GitHub profile request failed: ${errorMessage(error)}`);
      throw new AppError('UPSTREAM_UNAVAILABLE', 502, 'GitHub profile is unavailable.');
    }
    if (!response.ok) {
      console.warn(`[auth] GitHub profile request failed (status ${response.status})`);
      throw new AppError('UPSTREAM_UNAVAILABLE', 502, 'GitHub profile is unavailable.');
    }

    let data: Record<string, unknown>;
    try {
      data = (await response.json()) as Record<string, unknown>;
    } catch {
      throw new AppError('UPSTREAM_UNAVAILABLE', 502, 'GitHub returned an invalid profile.');
    }
    const rawId = data.id;
    const githubId =
      typeof rawId === 'number' && Number.isSafeInteger(rawId) && rawId > 0
        ? String(rawId)
        : typeof rawId === 'string' && /^\d{1,30}$/.test(rawId)
          ? rawId
          : '';
    const login = typeof data.login === 'string' ? data.login.trim().slice(0, 100) : '';
    if (!githubId || !login) {
      throw new AppError('UPSTREAM_UNAVAILABLE', 502, 'GitHub returned an invalid profile.');
    }
    const rawName = typeof data.name === 'string' ? data.name.trim() : '';
    const avatar =
      typeof data.avatar_url === 'string' && validHttpsOrHttpUrl(data.avatar_url)
        ? data.avatar_url
        : null;
    return {
      githubId,
      login,
      name: truncateText(rawName || login, 100),
      avatarUrl: avatar,
    };
  }
}
