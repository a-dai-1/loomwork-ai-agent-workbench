import { describe, expect, it } from 'vitest';
import { isLoopbackHost, loadConfig } from '../../src/server/config';

describe('local workspace configuration', () => {
  it('defaults to loopback and rejects implicit remote exposure', () => {
    expect(isLoopbackHost('127.0.0.1')).toBe(true);
    expect(isLoopbackHost('localhost')).toBe(true);
    expect(isLoopbackHost('::1')).toBe(true);
    expect(isLoopbackHost('0.0.0.0')).toBe(false);
    expect(() => loadConfig({ WORKLOOM_HOST: '0.0.0.0' })).toThrow(/loopback/);
    expect(loadConfig({}).host).toBe('127.0.0.1');
  });

  it('allows explicit remote opt-in and ignores removed sign-in settings', () => {
    const config = loadConfig({
      WORKLOOM_HOST: '0.0.0.0',
      WORKLOOM_ALLOW_REMOTE: 'true',
      WORKLOOM_DATA_DIR: 'tmp-data',
      WORKLOOM_AUTH_MODE: 'demo',
      GITHUB_CLIENT_ID: 'ignored-client-id',
    });
    expect(config.host).toBe('0.0.0.0');
    expect(config.allowedHosts).toEqual(['localhost', '127.0.0.1', '::1']);
    expect(config).not.toHaveProperty('authMode');
    expect(config).not.toHaveProperty('github');
  });
});
