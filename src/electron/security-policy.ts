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
