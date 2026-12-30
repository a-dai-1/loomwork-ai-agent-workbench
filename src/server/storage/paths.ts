import path from 'node:path';

export const LEGACY_STORAGE_KEY_PATTERN = /^(gh-\d{1,30}|demo-[a-z0-9-]{1,40})$/;
const CONVERSATION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function assertLegacyStorageKey(storageKey: string): string {
  if (!LEGACY_STORAGE_KEY_PATTERN.test(storageKey)) {
    throw new Error('Invalid legacy storage key');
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

export function workspaceDataRoot(dataDir: string): string {
  return safeJoin(path.resolve(dataDir), 'workspace');
}

export function legacyUsersRoot(dataDir: string): string {
  return safeJoin(path.resolve(dataDir), 'users');
}

export function legacyUserDataRoot(dataDir: string, storageKey: string): string {
  assertLegacyStorageKey(storageKey);
  return safeJoin(legacyUsersRoot(dataDir), storageKey);
}

export function legacyUsersFilePath(dataDir: string): string {
  return safeJoin(path.resolve(dataDir), 'users.json');
}

export function metaFilePath(dataDir: string): string {
  return safeJoin(path.resolve(dataDir), 'meta.json');
}
