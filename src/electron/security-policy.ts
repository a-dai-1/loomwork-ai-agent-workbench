const DEFAULT_GOOGLE_AUTH_ORIGIN = 'https://accounts.google.com';

/** Google authorization must stay on the official endpoint or the explicitly configured test base. */
export function googleAuthOrigins(configuredBase: string | undefined): ReadonlySet<string> {
  const origins = new Set<string>([DEFAULT_GOOGLE_AUTH_ORIGIN]);
  const raw = configuredBase?.trim();
  if (!raw) return origins;
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' || url.protocol === 'http:') origins.add(url.origin);
  } catch {
    // Ignore a malformed override; the official origin remains allowed.
  }
  return origins;
}

export function isAllowedGoogleAuthUrl(value: string, configuredBase?: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username &&
      !url.password &&
      url.pathname === '/o/oauth2/v2/auth' &&
      googleAuthOrigins(configuredBase).has(url.origin)
    );
  } catch {
    return false;
  }
}

export function isTrustedAppUrl(value: string | undefined, appUrl: string | undefined): boolean {
  if (!value || !appUrl) return false;
  try {
    return new URL(value).origin === new URL(appUrl).origin;
  } catch {
    return false;
  }
}

/** The renderer may only write sanitized text to the clipboard; all other permissions are denied. */
export function isAllowedRendererPermission(
  permission: string,
  requestingUrl: string | undefined,
  appUrl: string | undefined,
): boolean {
  return permission === 'clipboard-sanitized-write' && isTrustedAppUrl(requestingUrl, appUrl);
}
