import { createHash, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const blockedAddresses = new BlockList();
blockedAddresses.addSubnet('169.254.0.0', 16, 'ipv4');
blockedAddresses.addAddress('100.100.100.200', 'ipv4');
blockedAddresses.addAddress('192.0.0.192', 'ipv4');
blockedAddresses.addSubnet('fe80::', 10, 'ipv6');
blockedAddresses.addAddress('fd00:ec2::254', 'ipv6');
blockedAddresses.addAddress('fd00:ec2::23', 'ipv6');

export function nowIso(): string {
  return new Date().toISOString();
}

export function truncateText(value: string, maxChars: number, suffix = '…'): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(0, maxChars - suffix.length))}${suffix}`;
}

/** Replace configured secret values anywhere in a diagnostic string. */
export function redactSecrets(text: string, secrets: Iterable<string>): string {
  let result = text;
  const unique = new Set<string>();
  for (const secret of secrets) {
    if (secret.length >= 3) unique.add(secret);
  }
  // Longest first avoids a shorter secret leaving a recognizable suffix behind.
  for (const secret of [...unique].sort((a, b) => b.length - a.length)) {
    result = result.split(secret).join('***');
  }
  return result;
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password
    );
  } catch {
    return false;
  }
}

/** Canonicalize a URL hostname; FQDN trailing dots must not bypass allow/deny checks. */
export function normalizeHostname(hostname: string): string {
  return hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
}

function stripIpZone(address: string): string {
  return address
    .replace(/^\[|\]$/g, '')
    .split('%', 1)[0]
    .toLowerCase();
}

/** Link-local and known cloud metadata addresses, including IPv4-mapped IPv6 forms. */
export function isBlockedIpAddress(address: string): boolean {
  const candidate = stripIpZone(address);
  const family = isIP(candidate);
  if (family === 0) return false;
  return blockedAddresses.check(candidate, family === 4 ? 'ipv4' : 'ipv6');
}

/** Reject cloud-metadata and link-local destinations for server-side HTTP requests. */
export function isBlockedHttpHost(hostname: string): boolean {
  const host = normalizeHostname(hostname).split('%', 1)[0];
  if (!host) return false;
  if (
    host === 'metadata.google.internal' ||
    host.endsWith('.metadata.google.internal') ||
    host === 'metadata.goog' ||
    host.endsWith('.metadata.goog')
  ) {
    return true;
  }
  return isBlockedIpAddress(host);
}

export type HostAddressResolver = (hostname: string) => Promise<Array<{ address: string }>>;

const defaultHostResolver: HostAddressResolver = (hostname) =>
  lookup(hostname, { all: true, verbatim: true });

/**
 * Check both the literal host and every address it resolves to. A DNS alias that
 * points at 169.254.169.254 must not slip past a hostname-only guard.
 */
export async function isBlockedHttpTarget(
  hostname: string,
  resolveHost: HostAddressResolver = defaultHostResolver,
): Promise<boolean> {
  const host = normalizeHostname(hostname);
  if (isBlockedHttpHost(host)) return true;
  const bareHost = host.split('%', 1)[0];
  if (!bareHost || isIP(bareHost) !== 0) return false;
  let addresses: Array<{ address: string }>;
  try {
    addresses = await resolveHost(bareHost);
  } catch {
    // The request itself will fail if DNS cannot resolve the host.
    return false;
  }
  return addresses.some((entry) => isBlockedIpAddress(entry.address));
}

export function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

export function generateOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    const raw = part.slice(index + 1).trim();
    try {
      cookies[key] = decodeURIComponent(raw);
    } catch {
      cookies[key] = raw;
    }
  }
  return cookies;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Unknown error';
}
