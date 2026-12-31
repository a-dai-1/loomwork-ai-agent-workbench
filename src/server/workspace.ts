import { randomBytes } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { BuiltinMcpService } from './builtin-mcp/service';
import { AgentService } from './chat/agent';
import { ConversationStore } from './chat/conversations';
import { ConnectorChangeStore } from './connectors/changes';
import { ConnectorService } from './connectors/service';
import { ConnectorStore } from './connectors/store';
import { McpManager } from './mcp/manager';
import { ProviderStore } from './providers/store';
import { SkillStore } from './skills/store';
import {
  LEGACY_STORAGE_KEY_PATTERN,
  legacyUserDataRoot,
  legacyUsersFilePath,
  legacyUsersRoot,
  safeJoin,
  workspaceDataRoot,
} from './storage/paths';

export const LOCAL_ACTOR = { id: 'local', name: 'Local user' } as const;

export interface LocalWorkspace {
  root: string;
  providers: ProviderStore;
  mcp: McpManager;
  skills: SkillStore;
  conversations: ConversationStore;
  connectors: ConnectorStore;
  connectorChanges: ConnectorChangeStore;
  connectorService: ConnectorService;
  builtinMcp: BuiltinMcpService;
  agent: AgentService;
  close: () => Promise<void>;
}

export interface WorkspaceInfo {
  root: string;
  migratedFrom: string | null;
}

interface LegacyCandidate {
  storageKey: string;
  lastLoginAt: number | null;
  modifiedAt: number;
}

/**
 * Pick the legacy profile that was used most recently. Only one profile is
 * migrated into the shared local workspace; all other legacy directories are
 * left untouched so nothing is merged or deleted implicitly.
 */
async function selectLegacyStorageKey(dataDir: string): Promise<string | null> {
  let entries: string[];
  try {
    const listing = await readdir(legacyUsersRoot(dataDir), { withFileTypes: true });
    entries = listing
      .filter((entry) => entry.isDirectory() && LEGACY_STORAGE_KEY_PATTERN.test(entry.name))
      .map((entry) => entry.name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (entries.length === 0) return null;

  const lastLoginByStorageKey = new Map<string, number>();
  try {
    const parsed = JSON.parse(await readFile(legacyUsersFilePath(dataDir), 'utf8')) as unknown;
    if (typeof parsed === 'object' && parsed !== null) {
      const users = (parsed as { users?: unknown }).users;
      if (Array.isArray(users)) {
        for (const entry of users) {
          if (typeof entry !== 'object' || entry === null) continue;
          const record = entry as Record<string, unknown>;
          if (typeof record.storageKey !== 'string' || !entries.includes(record.storageKey)) {
            continue;
          }
          if (typeof record.lastLoginAt !== 'string') continue;
          const timestamp = Date.parse(record.lastLoginAt);
          if (Number.isFinite(timestamp)) lastLoginByStorageKey.set(record.storageKey, timestamp);
        }
      }
    }
  } catch {
    // A missing or corrupt legacy index falls back to directory modification times.
  }

  const candidates: LegacyCandidate[] = await Promise.all(
    entries.map(async (storageKey) => {
      let modifiedAt = 0;
      try {
        modifiedAt = (await stat(legacyUserDataRoot(dataDir, storageKey))).mtimeMs;
      } catch {
        // Ignore an entry that disappeared while the listing was being read.
      }
      return {
        storageKey,
        lastLoginAt: lastLoginByStorageKey.get(storageKey) ?? null,
        modifiedAt,
      };
    }),
  );
  const withLogin = candidates.filter((candidate) => candidate.lastLoginAt !== null);
  const pool = withLogin.length > 0 ? withLogin : candidates;
  pool.sort(
    (left, right) =>
      (right.lastLoginAt ?? right.modifiedAt) - (left.lastLoginAt ?? left.modifiedAt) ||
      right.modifiedAt - left.modifiedAt ||
      left.storageKey.localeCompare(right.storageKey),
  );
  return pool[0]?.storageKey ?? null;
}

/**
 * Ensure the single shared local workspace exists. On first start after an
 * upgrade, copy the most recently used legacy user directory into
 * `<dataDir>/workspace` using an atomic rename. Legacy data is never removed.
 */
export async function ensureLocalWorkspace(dataDir: string): Promise<WorkspaceInfo> {
  const root = workspaceDataRoot(dataDir);
  try {
    const existing = await stat(root);
    if (!existing.isDirectory()) {
      throw new Error(`Local workspace path is not a directory: ${root}`);
    }
    return { root, migratedFrom: null };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  const legacyStorageKey = await selectLegacyStorageKey(dataDir);
  if (!legacyStorageKey) {
    await mkdir(root, { recursive: true, mode: 0o700 });
    return { root, migratedFrom: null };
  }

  const temporaryRoot = safeJoin(
    path.resolve(dataDir),
    `.workspace-migrating-${randomBytes(6).toString('hex')}`,
  );
  await mkdir(temporaryRoot, { mode: 0o700 });
  try {
    await cp(legacyUserDataRoot(dataDir, legacyStorageKey), temporaryRoot, {
      recursive: true,
      force: true,
      errorOnExist: false,
    });
    await rename(temporaryRoot, root);
    return { root, migratedFrom: legacyStorageKey };
  } catch (error) {
    await rm(temporaryRoot, { recursive: true, force: true }).catch(() => undefined);
    try {
      const existing = await stat(root);
      if (existing.isDirectory()) return { root, migratedFrom: null };
    } catch {
      // Report the original migration error below.
    }
    throw error;
  }
}

export async function createLocalWorkspace(
  dataDir: string,
): Promise<{ workspace: LocalWorkspace; migratedFrom: string | null }> {
  const { root, migratedFrom } = await ensureLocalWorkspace(dataDir);
  const providers = new ProviderStore(root);
  const skills = new SkillStore(root);
  const conversations = new ConversationStore(root);
  const connectors = new ConnectorStore(root);
  await connectors.migrateCapabilityDefaults();
  const connectorChanges = new ConnectorChangeStore(root);
  const connectorService = new ConnectorService(connectors, connectorChanges);
  const builtinMcp = new BuiltinMcpService(root, connectors, connectorService, skills);
  const mcp = new McpManager(root, builtinMcp);
  const agent = new AgentService(providers, mcp, skills, conversations, connectorService);
  return {
    workspace: {
      root,
      providers,
      mcp,
      skills,
      conversations,
      connectors,
      connectorChanges,
      connectorService,
      builtinMcp,
      agent,
      close: async () => {
        await mcp.shutdown();
      },
    },
    migratedFrom,
  };
}
