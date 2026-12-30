export const GITHUB_CLIENT_ID_MAX_LENGTH = 128;
export const GITHUB_CLIENT_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;

export function normalizeGitHubClientId(value: string): string {
  return value.trim();
}

export function isValidGitHubClientId(value: string): boolean {
  return GITHUB_CLIENT_ID_PATTERN.test(value);
}
