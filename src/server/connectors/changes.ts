import { randomUUID } from 'node:crypto';
import type {
  ConnectorChangeStatus,
  ConnectorPreviewField,
  ConnectorRollbackReason,
  ConnectorVerifyStatus,
} from '../../shared/connectors';
import { LIMITS } from '../../shared/constants';
import { readJsonFile, writeJsonAtomic } from '../storage/json-store';
import { Mutex } from '../storage/lock';
import { safeJoin } from '../storage/paths';

export interface ConnectorChangeRollback {
  available: boolean;
  reason: ConnectorRollbackReason | null;
  expiresAt: string | null;
  /** Digest of the connector configuration and capability shape at write time. */
  contextFingerprint: string;
  /** Inverse arguments for the same update capability. */
  args: Record<string, unknown> | null;
  verifyCapabilityId: string | null;
  verifyFields: string[];
  readArgs: Record<string, unknown> | null;
  expectedAfter: Record<string, unknown> | null;
  rolledBackAt: string | null;
  rolledBackBy: string | null;
}

export interface ConnectorChangeRecord {
  id: string;
  connectorId: string;
  connectorName: string;
  capabilityId: string;
  capabilityName: string;
  capabilityTitle: string;
  createdAt: string;
  actorId: string;
  actorName: string;
  source: 'agent' | 'ui';
  summary: string;
  fields: ConnectorPreviewField[];
  verification: {
    status: ConnectorVerifyStatus;
    detail: string;
  };
  status: ConnectorChangeStatus;
  rollback: ConnectorChangeRollback | null;
}

interface ConnectorChangesFile {
  version: 1;
  changes: ConnectorChangeRecord[];
}

export class ConnectorChangeStore {
  private readonly filePath: string;
  private readonly mutex = new Mutex();

  constructor(userRoot: string) {
    this.filePath = safeJoin(userRoot, 'connector-changes.json');
  }

  private async read(): Promise<ConnectorChangesFile> {
    const file = await readJsonFile<ConnectorChangesFile>(this.filePath, () => ({
      version: 1,
      changes: [],
    }));
    return {
      version: 1,
      changes: Array.isArray(file.changes) ? file.changes : [],
    };
  }

  async list(): Promise<ConnectorChangeRecord[]> {
    const file = await this.read();
    return [...file.changes].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async get(id: string): Promise<ConnectorChangeRecord | null> {
    const file = await this.read();
    return file.changes.find((change) => change.id === id) ?? null;
  }

  async add(
    input: Omit<ConnectorChangeRecord, 'id' | 'createdAt'> & {
      id?: string;
      createdAt?: string;
    },
  ): Promise<ConnectorChangeRecord> {
    return this.mutex.run(async () => {
      const file = await this.read();
      const record: ConnectorChangeRecord = {
        ...input,
        id: input.id ?? randomUUID(),
        createdAt: input.createdAt ?? new Date().toISOString(),
      };
      file.changes.push(record);
      if (file.changes.length > LIMITS.connectorChanges) {
        file.changes.splice(0, file.changes.length - LIMITS.connectorChanges);
      }
      await writeJsonAtomic(this.filePath, file);
      return record;
    });
  }

  async update(
    id: string,
    patch: Partial<Pick<ConnectorChangeRecord, 'status' | 'verification' | 'rollback' | 'summary'>>,
  ): Promise<ConnectorChangeRecord> {
    return this.mutex.run(async () => {
      const file = await this.read();
      const index = file.changes.findIndex((change) => change.id === id);
      if (index < 0) throw new Error('Connector change not found.');
      const updated: ConnectorChangeRecord = {
        ...file.changes[index],
        ...patch,
      };
      file.changes[index] = updated;
      await writeJsonAtomic(this.filePath, file);
      return updated;
    });
  }
}
