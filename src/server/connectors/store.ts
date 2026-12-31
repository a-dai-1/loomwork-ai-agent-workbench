import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { access, readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import type {
  ConnectorAuthType,
  ConnectorCapabilityView,
  ConnectorDocumentView,
  ConnectorLastTest,
  ConnectorParameter,
  ConnectorView,
} from '../../shared/connectors';
import { LIMITS, SAFE_HEADER_NAME_PATTERN } from '../../shared/constants';
import { AppError } from '../errors';
import { readJsonFile, writeJsonAtomic } from '../storage/json-store';
import { Mutex } from '../storage/lock';
import { safeJoin } from '../storage/paths';
import { isBlockedHttpHost, isHttpUrl, nowIso, stripTrailingSlash, truncateText } from '../utils';
import {
  importOpenApiDocument,
  type ImportedConnectorDocument,
  type ImportedConnectorOperation,
} from './openapi';

interface EncryptedSecret {
  iv: string;
  tag: string;
  data: string;
}

export interface ConnectorCapabilityRecord {
  id: string;
  name: string;
  title: string;
  description: string;
  method: string;
  path: string;
  operationKey: string;
  readOnly: boolean;
  enabled: boolean;
  requiresApproval: boolean;
  inputSchema: Record<string, unknown>;
  parameters: ConnectorParameter[];
  tags: string[];
  requestContentType: string | null;
  verifyCapabilityId: string | null;
  verifyFields: string[];
  rollbackExpected: boolean;
}

export function connectorToolName(connectorId: string, capabilityName: string): string {
  return `connector_${connectorId.replaceAll('-', '').slice(0, 12)}_${capabilityName}`;
}

export interface ConnectorRecord {
  id: string;
  name: string;
  description: string;
  baseUrl: string;
  authType: ConnectorAuthType;
  headerName: string;
  credential: EncryptedSecret | null;
  enabled: boolean;
  document: ConnectorDocumentView;
  capabilities: ConnectorCapabilityRecord[];
  lastTest: ConnectorLastTest | null;
  createdAt: string;
  updatedAt: string;
}

interface ConnectorsFile {
  version: number;
  connectors: ConnectorRecord[];
}

const baseUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(600)
  .refine(isHttpUrl, 'Base URL must be a valid http(s) URL without embedded credentials.');

const nameSchema = z.string().trim().min(1).max(LIMITS.connectorNameChars);
const descriptionSchema = z.string().trim().max(LIMITS.connectorDescriptionChars);
const authTypeSchema = z.enum(['none', 'bearer', 'header']);
const credentialSchema = z.string().trim().max(LIMITS.connectorCredentialChars).optional();
const headerNameSchema = z.string().trim().max(100).optional();
const specTextSchema = z.string().min(1).max(LIMITS.connectorSpecChars);

export const connectorCreateSchema = z
  .object({
    name: nameSchema,
    description: descriptionSchema.optional(),
    baseUrl: baseUrlSchema,
    authType: authTypeSchema,
    headerName: headerNameSchema,
    credential: credentialSchema,
    enabled: z.boolean().optional(),
    specText: specTextSchema,
  })
  .strict();

export const connectorUpdateFieldsSchema = z
  .object({
    name: nameSchema.optional(),
    description: descriptionSchema.optional(),
    baseUrl: baseUrlSchema.optional(),
    authType: authTypeSchema.optional(),
    headerName: headerNameSchema,
    credential: credentialSchema,
    enabled: z.boolean().optional(),
    specText: specTextSchema.optional(),
  })
  .strict();

export const connectorUpdateSchema = connectorUpdateFieldsSchema.refine(
  (value) => Object.keys(value).length > 0,
  'At least one field must be provided.',
);

export const connectorEnabledSchema = z.object({ enabled: z.boolean() }).strict();

export const connectorCapabilityUpdateSchema = z
  .object({ enabled: z.boolean().optional(), requiresApproval: z.boolean().optional() })
  .strict()
  .refine((value) => value.enabled !== undefined || value.requiresApproval !== undefined, {
    message: 'At least one capability field must be provided.',
  });

export type ConnectorCreateInput = z.infer<typeof connectorCreateSchema>;
export type ConnectorUpdateInput = z.infer<typeof connectorUpdateSchema>;
export type ConnectorCapabilityUpdateInput = z.infer<typeof connectorCapabilityUpdateSchema>;

function safeBaseUrl(value: string): string {
  if (!isHttpUrl(value)) {
    throw new AppError(
      'CONNECTOR_BASE_URL_INVALID',
      400,
      'Base URL must be a valid http(s) URL without embedded credentials.',
    );
  }
  const url = new URL(value);
  if (isBlockedHttpHost(url.hostname)) {
    throw new AppError(
      'CONNECTOR_BASE_URL_INVALID',
      400,
      'Metadata/link-local hosts are not allowed.',
    );
  }
  return stripTrailingSlash(value.trim());
}

function validHeaderName(value: string): boolean {
  const lowered = value.toLowerCase();
  if (!SAFE_HEADER_NAME_PATTERN.test(value)) return false;
  return ![
    'authorization',
    'cookie',
    'set-cookie',
    'host',
    'content-length',
    'connection',
    'transfer-encoding',
    'upgrade',
  ].includes(lowered);
}

function normalizeHeaderName(
  authType: ConnectorAuthType,
  value: string | undefined,
  fallback: string,
): string {
  if (authType !== 'header') return '';
  const headerName = (value ?? (fallback || 'X-API-Key')).trim();
  if (!validHeaderName(headerName)) {
    throw new AppError(
      'VALIDATION_ERROR',
      400,
      'Header name must be a safe HTTP header name (for example X-API-Key).',
    );
  }
  return headerName;
}

function normalizeSecret(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (/[\r\n\0]/.test(trimmed)) {
    throw new AppError(
      'VALIDATION_ERROR',
      400,
      'Credentials must be a single line without control characters.',
    );
  }
  return trimmed;
}

function uniqueCapabilityName(base: string, used: Set<string>): string {
  let candidate = base;
  let index = 2;
  while (used.has(candidate)) {
    const suffix = `_${index}`;
    candidate = `${base.slice(0, 40 - suffix.length)}${suffix}`;
    index += 1;
  }
  used.add(candidate);
  return candidate;
}

function defaultRequiresApproval(method: string): boolean {
  return method !== 'GET';
}

function toCapabilityRecord(
  operation: ImportedConnectorOperation,
  id: string,
  name: string,
  enabled: boolean,
  requiresApproval: boolean,
): ConnectorCapabilityRecord {
  return {
    id,
    name,
    title: operation.title,
    description: operation.description,
    method: operation.method,
    path: operation.path,
    operationKey: operation.operationKey,
    readOnly: operation.readOnly,
    enabled,
    requiresApproval,
    inputSchema: operation.inputSchema,
    parameters: operation.parameters,
    tags: operation.tags,
    requestContentType: operation.requestContentType,
    verifyCapabilityId: null,
    verifyFields: operation.verifyFields,
    rollbackExpected: operation.rollbackExpected,
  };
}

function buildCapabilities(
  document: ImportedConnectorDocument,
  previous: ConnectorCapabilityRecord[],
): ConnectorCapabilityRecord[] {
  const previousByKey = new Map(previous.map((item) => [item.operationKey, item]));
  const firstPass = document.operations.map((operation) => {
    const old = previousByKey.get(operation.operationKey);
    return { operation, old, name: old ? old.name : operation.name };
  });

  const usedNames = new Set<string>(firstPass.filter((item) => item.old).map((item) => item.name));
  const records: ConnectorCapabilityRecord[] = firstPass.map(({ operation, old, name }) => {
    const finalName = old ? name : uniqueCapabilityName(name, usedNames);
    const enabled = typeof old?.enabled === 'boolean' ? old.enabled : true;
    const requiresApproval =
      typeof old?.requiresApproval === 'boolean'
        ? old.requiresApproval
        : defaultRequiresApproval(operation.method);
    return toCapabilityRecord(
      operation,
      old?.id ?? randomUUID(),
      finalName,
      enabled,
      requiresApproval,
    );
  });

  const byKey = new Map(
    document.operations.map((operation, index) => [operation.operationKey, records[index]]),
  );
  for (const [index, operation] of document.operations.entries()) {
    const record = records[index];
    const verify = operation.verifyKey ? byKey.get(operation.verifyKey) : null;
    record.verifyCapabilityId = verify?.id ?? null;
    record.verifyFields = operation.verifyFields;
    record.rollbackExpected = operation.rollbackExpected && Boolean(verify);
  }
  return records;
}

function toCapabilityView(
  connectorId: string,
  capability: ConnectorCapabilityRecord,
  byId: Map<string, ConnectorCapabilityRecord>,
): ConnectorCapabilityView {
  return {
    id: capability.id,
    name: capability.name,
    title: capability.title,
    description: capability.description,
    method: capability.method as ConnectorCapabilityView['method'],
    path: capability.path,
    readOnly: capability.readOnly,
    enabled: capability.enabled,
    requiresApproval: capability.requiresApproval,
    inputSchema: capability.inputSchema,
    parameters: capability.parameters,
    tags: capability.tags,
    requestContentType: capability.requestContentType,
    toolName: connectorToolName(connectorId, capability.name),
    verifyCapabilityId: capability.verifyCapabilityId,
    verifyCapabilityName: capability.verifyCapabilityId
      ? (byId.get(capability.verifyCapabilityId)?.name ?? null)
      : null,
    verifyFields: capability.verifyFields,
    rollbackExpected: capability.rollbackExpected,
  };
}

function toView(record: ConnectorRecord): ConnectorView {
  const byId = new Map(record.capabilities.map((item) => [item.id, item]));
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    baseUrl: record.baseUrl,
    authType: record.authType,
    headerName: record.headerName,
    hasCredential: Boolean(record.credential) && record.authType !== 'none',
    enabled: record.enabled,
    document: {
      ...record.document,
      warnings: [...record.document.warnings],
    },
    capabilities: record.capabilities.map((item) => toCapabilityView(record.id, item, byId)),
    lastTest: record.lastTest ? { ...record.lastTest } : null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/**
 * Version 1 stored the old policy (reads enabled; writes disabled and always
 * approval-gated). Migrate only values that still matched those defaults so
 * one-time user choices, such as a deliberately disabled read operation,
 * survive. Approval defaults are re-derived from the HTTP method.
 */
function migrateLegacyCapabilities(connectors: ConnectorRecord[]): ConnectorRecord[] {
  return connectors.map((connector) => ({
    ...connector,
    capabilities: Array.isArray(connector.capabilities)
      ? connector.capabilities.map((capability) => {
          const oldEnabledDefault = capability.readOnly === true;
          const oldApprovalDefault = !oldEnabledDefault;
          const enabledWasDefault =
            capability.enabled === undefined || capability.enabled === oldEnabledDefault;
          const approvalWasDefault =
            capability.requiresApproval === undefined ||
            capability.requiresApproval === oldApprovalDefault;
          return {
            ...capability,
            enabled: enabledWasDefault ? true : capability.enabled,
            requiresApproval: approvalWasDefault
              ? defaultRequiresApproval(capability.method)
              : capability.requiresApproval,
          };
        })
      : [],
  }));
}

export class ConnectorStore {
  private readonly filePath: string;
  private readonly mutex = new Mutex();
  private readonly keyPath: string;
  private keyPromise: Promise<Buffer> | null = null;

  constructor(userRoot: string) {
    this.filePath = safeJoin(userRoot, 'connectors.json');
    this.keyPath = safeJoin(userRoot, 'connector-secrets.key');
  }

  private async readRaw(): Promise<ConnectorsFile> {
    const file = await readJsonFile<Partial<ConnectorsFile>>(this.filePath, () => ({
      version: 2,
      connectors: [],
    }));
    return {
      version: typeof file.version === 'number' ? file.version : 1,
      connectors: Array.isArray(file.connectors) ? file.connectors : [],
    };
  }

  private async read(): Promise<ConnectorsFile> {
    const file = await this.readRaw();
    if (file.version >= 2) return file;
    return { version: 2, connectors: migrateLegacyCapabilities(file.connectors) };
  }

  /** Persist the one-time capability default migration for a legacy file. */
  async migrateCapabilityDefaults(): Promise<void> {
    await this.mutex.run(async () => {
      try {
        await access(this.filePath);
      } catch {
        return;
      }
      const file = await this.readRaw();
      if (file.version >= 2) return;
      await writeJsonAtomic(this.filePath, {
        version: 2,
        connectors: migrateLegacyCapabilities(file.connectors),
      });
    });
  }

  private async getKey(): Promise<Buffer> {
    if (!this.keyPromise) {
      this.keyPromise = (async () => {
        const configured = process.env.LOOMWORK_CONNECTOR_SECRET_KEY?.trim();
        if (configured) {
          const key = /^[0-9a-f]{64}$/i.test(configured)
            ? Buffer.from(configured, 'hex')
            : Buffer.from(configured, 'base64');
          if (key.length !== 32) {
            throw new AppError(
              'CONNECTOR_SECRET_UNAVAILABLE',
              500,
              'LOOMWORK_CONNECTOR_SECRET_KEY must decode to 32 bytes.',
            );
          }
          return key;
        }
        try {
          const stored = (await readFile(this.keyPath, 'utf8')).trim();
          const key = Buffer.from(stored, 'base64');
          if (key.length !== 32) throw new Error('Invalid connector key length.');
          return key;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          const key = randomBytes(32);
          try {
            await writeFile(this.keyPath, `${key.toString('base64')}\n`, {
              encoding: 'utf8',
              flag: 'wx',
              mode: 0o600,
            });
          } catch (writeError) {
            if ((writeError as NodeJS.ErrnoException).code !== 'EEXIST') throw writeError;
            const stored = (await readFile(this.keyPath, 'utf8')).trim();
            const existing = Buffer.from(stored, 'base64');
            if (existing.length !== 32) throw new Error('Invalid connector key length.');
            return existing;
          }
          return key;
        }
      })();
    }
    return this.keyPromise;
  }

  private async encryptCredential(value: string): Promise<EncryptedSecret> {
    const key = await this.getKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return {
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: data.toString('base64'),
    };
  }

  async resolveCredential(record: ConnectorRecord): Promise<string | null> {
    if (!record.credential) return null;
    try {
      const key = await this.getKey();
      const decipher = createDecipheriv(
        'aes-256-gcm',
        key,
        Buffer.from(record.credential.iv, 'base64'),
      );
      decipher.setAuthTag(Buffer.from(record.credential.tag, 'base64'));
      return Buffer.concat([
        decipher.update(Buffer.from(record.credential.data, 'base64')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new AppError(
        'CONNECTOR_CREDENTIAL_UNAVAILABLE',
        500,
        'The connector credential could not be decrypted.',
      );
    }
  }

  async getRecord(id: string): Promise<ConnectorRecord | null> {
    const file = await this.read();
    return file.connectors.find((item) => item.id === id) ?? null;
  }

  async listRecords(): Promise<ConnectorRecord[]> {
    return (await this.read()).connectors;
  }

  async listViews(): Promise<ConnectorView[]> {
    return (await this.read()).connectors.map(toView);
  }

  private assertUniqueName(file: ConnectorsFile, name: string, exceptId?: string): void {
    const lowered = name.toLowerCase();
    if (
      file.connectors.some((item) => item.id !== exceptId && item.name.toLowerCase() === lowered)
    ) {
      throw new AppError('CONNECTOR_NAME_TAKEN', 409, 'A connector with this name already exists.');
    }
  }

  async create(input: ConnectorCreateInput): Promise<ConnectorView> {
    return this.mutex.run(async () => {
      const file = await this.read();
      const name = input.name.trim();
      this.assertUniqueName(file, name);
      const baseUrl = safeBaseUrl(input.baseUrl);
      const authType = input.authType;
      const credential = normalizeSecret(input.credential);
      if (authType !== 'none' && !credential) {
        throw new AppError(
          'CONNECTOR_CREDENTIAL_REQUIRED',
          400,
          'A credential is required for the selected authentication type.',
        );
      }
      const headerName = normalizeHeaderName(authType, input.headerName, '');
      const imported = importOpenApiDocument(input.specText);
      const now = nowIso();
      const connector: ConnectorRecord = {
        id: randomUUID(),
        name,
        description: input.description?.trim() ?? '',
        baseUrl,
        authType,
        headerName,
        credential:
          authType === 'none' || !credential ? null : await this.encryptCredential(credential),
        enabled: input.enabled !== false,
        document: {
          title: imported.title,
          version: imported.version,
          format: imported.format,
          hash: imported.hash,
          importedAt: now,
          warnings: imported.warnings,
        },
        capabilities: buildCapabilities(imported, []),
        lastTest: null,
        createdAt: now,
        updatedAt: now,
      };
      file.connectors.push(connector);
      await writeJsonAtomic(this.filePath, file);
      return toView(connector);
    });
  }

  async update(id: string, input: ConnectorUpdateInput): Promise<ConnectorView> {
    return this.mutex.run(async () => {
      const file = await this.read();
      const index = file.connectors.findIndex((item) => item.id === id);
      if (index < 0) throw new AppError('CONNECTOR_NOT_FOUND', 404, 'Connector not found.');
      const existing = file.connectors[index];
      const name = input.name?.trim() ?? existing.name;
      this.assertUniqueName(file, name, id);
      const baseUrl = input.baseUrl !== undefined ? safeBaseUrl(input.baseUrl) : existing.baseUrl;
      const authType = input.authType ?? existing.authType;
      const headerName =
        authType === 'header'
          ? normalizeHeaderName(authType, input.headerName, existing.headerName || 'X-API-Key')
          : '';
      const newCredential = normalizeSecret(input.credential);
      let credential = existing.credential;
      if (authType !== 'none' && authType !== existing.authType && !newCredential) {
        throw new AppError(
          'CONNECTOR_CREDENTIAL_REQUIRED',
          400,
          'Enter a new credential when changing the authentication type.',
        );
      }
      if (authType === 'none') credential = null;
      else if (newCredential) credential = await this.encryptCredential(newCredential);
      if (authType !== 'none' && !credential) {
        throw new AppError(
          'CONNECTOR_CREDENTIAL_REQUIRED',
          400,
          'A credential is required for the selected authentication type.',
        );
      }
      let capabilities = existing.capabilities;
      let document = existing.document;
      if (input.specText !== undefined) {
        const imported = importOpenApiDocument(input.specText);
        capabilities = buildCapabilities(imported, existing.capabilities);
        document = {
          title: imported.title,
          version: imported.version,
          format: imported.format,
          hash: imported.hash,
          importedAt: nowIso(),
          warnings: imported.warnings,
        };
      }
      const now = nowIso();
      const updated: ConnectorRecord = {
        ...existing,
        name,
        description: input.description?.trim() ?? existing.description,
        baseUrl,
        authType,
        headerName,
        credential,
        enabled: input.enabled ?? existing.enabled,
        document,
        capabilities,
        lastTest:
          baseUrl !== existing.baseUrl ||
          authType !== existing.authType ||
          headerName !== existing.headerName ||
          Boolean(newCredential) ||
          input.specText !== undefined
            ? null
            : existing.lastTest,
        updatedAt: now,
      };
      file.connectors[index] = updated;
      await writeJsonAtomic(this.filePath, file);
      return toView(updated);
    });
  }

  async setEnabled(id: string, enabled: boolean): Promise<ConnectorView> {
    return this.mutex.run(async () => {
      const file = await this.read();
      const connector = file.connectors.find((item) => item.id === id);
      if (!connector) throw new AppError('CONNECTOR_NOT_FOUND', 404, 'Connector not found.');
      connector.enabled = enabled;
      connector.updatedAt = nowIso();
      await writeJsonAtomic(this.filePath, file);
      return toView(connector);
    });
  }

  async setCapabilityEnabled(
    connectorId: string,
    capabilityId: string,
    enabled: boolean,
  ): Promise<ConnectorView> {
    return this.mutex.run(async () => {
      const file = await this.read();
      const connector = file.connectors.find((item) => item.id === connectorId);
      if (!connector) throw new AppError('CONNECTOR_NOT_FOUND', 404, 'Connector not found.');
      const capability = connector.capabilities.find((item) => item.id === capabilityId);
      if (!capability) {
        throw new AppError(
          'CONNECTOR_CAPABILITY_NOT_FOUND',
          404,
          'Connector capability not found.',
        );
      }
      capability.enabled = enabled;
      connector.updatedAt = nowIso();
      await writeJsonAtomic(this.filePath, file);
      return toView(connector);
    });
  }

  async updateCapability(
    connectorId: string,
    capabilityId: string,
    patch: ConnectorCapabilityUpdateInput,
  ): Promise<ConnectorView> {
    return this.mutex.run(async () => {
      const file = await this.read();
      const connector = file.connectors.find((item) => item.id === connectorId);
      if (!connector) throw new AppError('CONNECTOR_NOT_FOUND', 404, 'Connector not found.');
      const capability = connector.capabilities.find((item) => item.id === capabilityId);
      if (!capability) {
        throw new AppError(
          'CONNECTOR_CAPABILITY_NOT_FOUND',
          404,
          'Connector capability not found.',
        );
      }
      if (patch.enabled !== undefined) capability.enabled = patch.enabled;
      if (patch.requiresApproval !== undefined) {
        capability.requiresApproval = patch.requiresApproval;
      }
      connector.updatedAt = nowIso();
      await writeJsonAtomic(this.filePath, file);
      return toView(connector);
    });
  }

  async remove(id: string): Promise<ConnectorView> {
    return this.mutex.run(async () => {
      const file = await this.read();
      const index = file.connectors.findIndex((item) => item.id === id);
      if (index < 0) throw new AppError('CONNECTOR_NOT_FOUND', 404, 'Connector not found.');
      const [removed] = file.connectors.splice(index, 1);
      await writeJsonAtomic(this.filePath, file);
      return toView(removed);
    });
  }

  async recordTest(id: string, result: ConnectorLastTest): Promise<ConnectorView> {
    return this.mutex.run(async () => {
      const file = await this.read();
      const connector = file.connectors.find((item) => item.id === id);
      if (!connector) throw new AppError('CONNECTOR_NOT_FOUND', 404, 'Connector not found.');
      connector.lastTest = {
        ok: result.ok,
        at: result.at,
        ...(result.status !== undefined ? { status: result.status } : {}),
        ...(result.latencyMs !== undefined ? { latencyMs: result.latencyMs } : {}),
        ...(result.capabilityName ? { capabilityName: result.capabilityName } : {}),
        ...(result.detail ? { detail: truncateText(result.detail, 200) } : {}),
      };
      connector.updatedAt = nowIso();
      await writeJsonAtomic(this.filePath, file);
      return toView(connector);
    });
  }
}
