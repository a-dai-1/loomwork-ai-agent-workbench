import { describe, expect, it } from 'vitest';
import { isAllowedRendererPermission, isTrustedAppUrl } from '../../src/electron/security-policy';
import {
  isBlockedHttpHost,
  isBlockedHttpTarget,
  isBlockedIpAddress,
  normalizeHostname,
} from '../../src/server/utils';

describe('HTTP target boundary helpers', () => {
  it('normalizes trailing dots and blocks known metadata hostnames', () => {
    expect(normalizeHostname('Metadata.Google.Internal..')).toBe('metadata.google.internal');
    expect(isBlockedHttpHost('metadata.google.internal')).toBe(true);
    expect(isBlockedHttpHost('metadata.google.internal.')).toBe(true);
    expect(isBlockedHttpHost('metadata.google.internal..')).toBe(true);
    expect(isBlockedHttpHost('metadata.goog.')).toBe(true);
    expect(isBlockedHttpHost('api.metadata.google.internal.')).toBe(true);
    expect(isBlockedHttpHost('metadata.google.internal.example.')).toBe(false);
    expect(isBlockedHttpHost('example.com.')).toBe(false);
  });

  it('blocks link-local and cloud metadata IPs but keeps private and loopback targets', () => {
    for (const address of [
      '169.254.169.254',
      '169.254.170.2',
      '100.100.100.200',
      '192.0.0.192',
      'fe80::1',
      'fd00:ec2::254',
      'fd00:ec2::23',
      '::ffff:169.254.169.254',
    ]) {
      expect(isBlockedIpAddress(address), address).toBe(true);
    }
    for (const address of [
      '127.0.0.1',
      '10.1.2.3',
      '192.168.1.10',
      '::1',
      'fd12:3456::1',
      '2001:4860:4860::8888',
    ]) {
      expect(isBlockedIpAddress(address), address).toBe(false);
    }
  });

  it('checks every DNS answer so an alias cannot bypass the hostname guard', async () => {
    const blockedAlias = await isBlockedHttpTarget('metadata.proxy.example', async () => [
      { address: '93.184.216.34' },
      { address: '169.254.169.254' },
    ]);
    expect(blockedAlias).toBe(true);
    const allowedAlias = await isBlockedHttpTarget('api.example', async () => [
      { address: '93.184.216.34' },
    ]);
    expect(allowedAlias).toBe(false);
    const trailingDot = await isBlockedHttpTarget('metadata.google.internal.', async () => [
      { address: '93.184.216.34' },
    ]);
    expect(trailingDot).toBe(true);
  });

  it('falls through to the normal request error path when DNS fails', async () => {
    const blocked = await isBlockedHttpTarget('does-not-resolve.example', async () => {
      throw new Error('ENOTFOUND');
    });
    expect(blocked).toBe(false);
  });
});

describe('Electron renderer security policy', () => {
  it('grants only clipboard writes from the trusted app origin', () => {
    const appUrl = 'http://127.0.0.1:4567/';
    const requestingUrl = 'http://127.0.0.1:4567/chat';
    expect(isAllowedRendererPermission('clipboard-sanitized-write', requestingUrl, appUrl)).toBe(
      true,
    );
    expect(isAllowedRendererPermission('clipboard-read', requestingUrl, appUrl)).toBe(false);
    expect(isAllowedRendererPermission('media', requestingUrl, appUrl)).toBe(false);
    expect(
      isAllowedRendererPermission('clipboard-sanitized-write', 'http://127.0.0.1:9999/', appUrl),
    ).toBe(false);
    expect(
      isAllowedRendererPermission('clipboard-sanitized-write', 'http://localhost:4567/', appUrl),
    ).toBe(false);
    expect(isAllowedRendererPermission('clipboard-sanitized-write', undefined, appUrl)).toBe(false);
    expect(isTrustedAppUrl(undefined, appUrl)).toBe(false);
  });
});
