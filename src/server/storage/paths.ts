import path from 'node:path';

const STORAGE_KEY_PATTERN = /^(gh-\d{1,30}|google-[A-Za-z0-9_-]{1,128}|demo-[a-z0-9-]{1,40})$/;
const CONVERSATION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function assertStorageKey(storageKey: string): string {
  if (!STORAGE_KEY_PATTERN.test(storageKey)) {
    throw new Error('Invalid storage key');
  }
  return storageKey;
}

export function assertConversationId(conversationId: string): string {
  if (!CONVERSATION_ID_PATTERN.test(conversationId)) {
    throw new Error('Invalid conversation id');
  }
  return conversationId;
}

/** Resolve a path beneath a base directory, rejecting traversal. */
export function safeJoin(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const resolved = path.resolve(resolvedBase, ...segments);
  if (resolved !== resolvedBase && !resolved.startsWith(`${resolvedBase}${path.sep}`)) {
    throw new Error('Path escapes the data directory');
  }
  return resolved;
}

export function userDataRoot(dataDir: string, storageKey: string): string {
  assertStorageKey(storageKey);
  return safeJoin(path.resolve(dataDir), 'users', storageKey);
}

export function metaFilePath(dataDir: string): string {
  return safeJoin(path.resolve(dataDir), 'meta.json');
}

export function usersFilePath(dataDir: string): string {
  return safeJoin(path.resolve(dataDir), 'users.json');
}

export function sessionsFilePath(dataDir: string): string {
  return safeJoin(path.resolve(dataDir), 'sessions.json');
}

export function authConfigFilePath(dataDir: string): string {
  return safeJoin(path.resolve(dataDir), 'auth-config.json');
}
