import { describe, expect, it } from 'vitest';
import {
  isAllowedGoogleAuthUrl,
  isAllowedRendererPermission,
  isTrustedAppUrl,
} from '../../src/electron/security-policy';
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
  it('allows Google authorization only on the official origin or configured test base', () => {
    const authPath = '/o/oauth2/v2/auth?client_id=x';
    expect(isAllowedGoogleAuthUrl(`https://accounts.google.com${authPath}`)).toBe(true);
    expect(isAllowedGoogleAuthUrl(`https://accounts.google.com.evil.test${authPath}`)).toBe(false);
    expect(isAllowedGoogleAuthUrl(`https://evil.test${authPath}`)).toBe(false);
    expect(isAllowedGoogleAuthUrl('https://accounts.google.com/other')).toBe(false);
    expect(isAllowedGoogleAuthUrl(`http://127.0.0.1:43123${authPath}`)).toBe(false);
    expect(
      isAllowedGoogleAuthUrl(`http://127.0.0.1:43123${authPath}`, 'http://127.0.0.1:43123'),
    ).toBe(true);
    expect(isAllowedGoogleAuthUrl('javascript:alert(1)', 'http://127.0.0.1:43123')).toBe(false);
    expect(isAllowedGoogleAuthUrl(`https://user@accounts.google.com${authPath}`)).toBe(false);
  });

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
