import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import Ajv, { type ErrorObject, type ValidateFunction } from 'ajv';
import type {
  ConnectorActionPreview,
  ConnectorChangeStatus,
  ConnectorChangeView,
  ConnectorHttpMethod,
  ConnectorPreviewField,
  ConnectorRollbackReason,
  ConnectorTestResult,
  ConnectorVerifyStatus,
} from '../../shared/connectors';
import { LIMITS } from '../../shared/constants';
import type { OpenAiToolDefinition } from '../chat/openai';
import { AppError } from '../errors';
import { Mutex } from '../storage/lock';
import { errorMessage, isBlockedHttpTarget, nowIso, redactSecrets, truncateText } from '../utils';
import type {
  ConnectorChangeRecord,
  ConnectorChangeRollback,
  ConnectorChangeStore,
} from './changes';
import {
  connectorToolName,
  type ConnectorCapabilityRecord,
  type ConnectorRecord,
  type ConnectorStore,
} from './store';

type JsonRecord = Record<string, unknown>;

export interface ConnectorActor {
  id: string;
  name: string;
  source: 'agent' | 'ui';
}

export interface ConnectorToolMeta {
  connectorId: string;
  connectorName: string;
  capabilityId: string;
  capabilityName: string;
  capabilityTitle: string;
  readOnly: boolean;
  requiresApproval: boolean;
  method: ConnectorHttpMethod;
  path: string;
}

export interface ConnectorToolExport {
  tools: OpenAiToolDefinition[];
  meta: Record<string, ConnectorToolMeta>;
}

export interface ConnectorCallResult {
  content: string;
  isError: boolean;
}

/** A write action that passed validation and a pre-write snapshot, awaiting approval. */
export interface PreparedConnectorAction {
  connectorId: string;
  connectorName: string;
  capabilityId: string;
  capabilityName: string;
  capabilityTitle: string;
  method: ConnectorHttpMethod;
  path: string;
  /** Immutable copy of the arguments that were presented for approval. */
  args: JsonRecord;
  argsDigest: string;
  connectorFingerprint: string;
  capabilityFingerprint: string;
  preview: ConnectorActionPreview;
  verifyCapabilityId: string | null;
  verifyFields: string[];
  readArgs: JsonRecord | null;
  changedFields: string[];
  inverseArgs: JsonRecord | null;
  /** Values observed before the write for fields that can be compared and restored. */
  beforeValues: JsonRecord;
  rollbackAvailable: boolean;
  rollbackReason: ConnectorRollbackReason | null;
  rollbackExpiresAt: string | null;
}

interface UpstreamResult {
  status: number;
  data: unknown;
}

interface EnabledCapability {
  record: ConnectorRecord;
  capability: ConnectorCapabilityRecord;
}

interface VerificationResult {
  status: ConnectorVerifyStatus;
  detail: string;
}

const ROLLBACK_METHODS = new Set<string>(['POST', 'PUT', 'PATCH']);

const ajv = new Ajv({
  allErrors: true,
  strict: false,
  validateFormats: false,
  allowUnionTypes: true,
});

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(value: JsonRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (isRecord(value)) {
    const output: JsonRecord = {};
    for (const key of Object.keys(value).sort()) output[key] = stableValue(value[key]);
    return output;
  }
  return value;
}

function digest(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(stableValue(value)) ?? 'null')
    .digest('hex');
}

function capabilityFingerprint(capability: ConnectorCapabilityRecord): string {
  return digest({
    method: capability.method,
    path: capability.path,
    readOnly: capability.readOnly,
    requestContentType: capability.requestContentType,
    inputSchema: capability.inputSchema,
    parameters: capability.parameters,
    verifyCapabilityId: capability.verifyCapabilityId,
    verifyFields: capability.verifyFields,
    rollbackExpected: capability.rollbackExpected,
  });
}

/** Endpoint/authentication identity of a connector, including the encrypted credential. */
function connectorConfigFingerprint(record: ConnectorRecord): string {
  return digest({
    baseUrl: record.baseUrl,
    authType: record.authType,
    headerName: record.headerName,
    credential: record.credential,
  });
}

/** Rollback is only safe while the connector and both involved capabilities are unchanged. */
function rollbackContextFingerprint(
  record: ConnectorRecord,
  capability: ConnectorCapabilityRecord,
  verifyCapability: ConnectorCapabilityRecord | null,
): string {
  return digest({
    connector: connectorConfigFingerprint(record),
    capability: capabilityFingerprint(capability),
    verify: verifyCapability ? capabilityFingerprint(verifyCapability) : null,
  });
}

/** Whether a previous value can be written back through this field's schema shape. */
function sameValueShape(before: unknown, after: unknown): boolean {
  if (after === null) return before === null;
  if (Array.isArray(after)) return Array.isArray(before);
  if (typeof after === 'object') return isRecord(before);
  return typeof before === typeof after;
}

function verificationToChangeStatus(status: ConnectorVerifyStatus): ConnectorChangeStatus {
  switch (status) {
    case 'verified':
      return 'verified';
    case 'partial':
      return 'partial';
    case 'unavailable':
      return 'unverified';
    default:
      return 'failed';
  }
}

function summarizeValidation(errors: ErrorObject[] | null | undefined): string {
  if (!errors || errors.length === 0) return 'validation failed';
  return truncateText(
    errors
      .slice(0, 3)
      .map((error) => {
        const missing = (error.params as { missingProperty?: string }).missingProperty;
        const path = `${error.instancePath || ''}${missing ? `/${missing}` : ''}` || '/';
        return `${path} ${error.message ?? 'is invalid'}`.trim();
      })
      .join('; '),
    400,
  );
}

function upstreamDetail(data: unknown): string | null {
  if (!isRecord(data)) return null;
  for (const key of ['message', 'msg', 'error', 'detail']) {
    const value = data[key];
    if (typeof value === 'string' && value.trim()) return truncateText(value.trim(), 400);
    if (isRecord(value) && typeof value.message === 'string' && value.message.trim()) {
      return truncateText(value.message.trim(), 400);
    }
  }
  return null;
}

/** Read a response body with a hard byte cap instead of buffering arbitrary sizes. */
async function readLimitedText(response: Response): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  const byteLimit = LIMITS.connectorResponseChars * 4;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > byteLimit) {
        await reader.cancel().catch(() => undefined);
        throw new AppError(
          'CONNECTOR_RESPONSE_TOO_LARGE',
          502,
          'The upstream response exceeded the supported size limit.',
        );
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

export class ConnectorService {
  private readonly validators = new WeakMap<object, ValidateFunction>();
  private readonly rollbackLock = new Mutex();

  constructor(
    private readonly store: ConnectorStore,
    private readonly changes: ConnectorChangeStore,
  ) {}

  // ---------------------------------------------------------------------------
  // Tool surface
  // ---------------------------------------------------------------------------

  async exportTools(): Promise<ConnectorToolExport> {
    const records = await this.store.listRecords();
    const tools: OpenAiToolDefinition[] = [];
    const meta: Record<string, ConnectorToolMeta> = {};
    for (const record of records) {
      if (!record.enabled) continue;
      for (const capability of record.capabilities) {
        if (!capability.enabled) continue;
        const name = connectorToolName(record.id, capability.name);
        const mode = capability.requiresApproval
          ? capability.readOnly
            ? 'Read-only operation; it requires explicit user approval before execution.'
            : 'Write operation; it requires explicit user approval before execution and reports read-back verification and rollback availability.'
          : capability.readOnly
            ? 'Read-only operation; no user approval is required.'
            : 'Write operation; it does not require user approval and reports read-back verification and rollback availability.';
        tools.push({
          type: 'function',
          function: {
            name,
            description: truncateText(
              `[${record.name}] ${capability.title}: ${capability.description} ${mode}`,
              1_000,
            ),
            parameters: capability.inputSchema,
          },
        });
        meta[name] = {
          connectorId: record.id,
          connectorName: record.name,
          capabilityId: capability.id,
          capabilityName: capability.name,
          capabilityTitle: capability.title,
          readOnly: capability.readOnly,
          requiresApproval: capability.requiresApproval,
          method: capability.method as ConnectorHttpMethod,
          path: capability.path,
        };
      }
    }
    return { tools, meta };
  }

  async executeRead(
    connectorId: string,
    capabilityId: string,
    args: JsonRecord,
    signal?: AbortSignal,
  ): Promise<ConnectorCallResult> {
    const { record, capability } = await this.enabledCapability(connectorId, capabilityId);
    if (!capability.readOnly) {
      throw new AppError(
        'CONNECTOR_NOT_READABLE',
        400,
        'This connector capability is not a read-only operation.',
      );
    }
    this.validateArguments(capability, args);
    const credential = await this.credentialFor(record);
    const result = await this.performRequest(record, capability, args, credential, signal);
    return {
      content: JSON.stringify({
        ok: true,
        connector: record.name,
        capability: capability.title,
        method: capability.method,
        path: capability.path,
        status: result.status,
        data: result.data,
      }),
      isError: false,
    };
  }

  // ---------------------------------------------------------------------------
  // Write preparation, approval commit, verification and rollback
  // ---------------------------------------------------------------------------

  async prepareAction(
    connectorId: string,
    capabilityId: string,
    args: JsonRecord,
  ): Promise<PreparedConnectorAction> {
    const { record, capability } = await this.enabledCapability(connectorId, capabilityId);
    if (capability.readOnly) {
      throw new AppError(
        'CONNECTOR_NOT_WRITABLE',
        400,
        'This connector capability is read-only and cannot be executed as a write action.',
      );
    }
    this.validateArguments(capability, args);
    const credential = await this.credentialFor(record);
    const method = capability.method as ConnectorHttpMethod;

    const verifyCapability =
      (capability.verifyCapabilityId
        ? record.capabilities.find(
            (item) => item.id === capability.verifyCapabilityId && item.readOnly,
          )
        : undefined) ?? null;
    const verifyFields = verifyCapability
      ? capability.verifyFields.filter((field) => hasOwn(args, field))
      : [];
    const readArgs: JsonRecord | null = verifyCapability
      ? Object.fromEntries(verifyFields.map((field) => [field, args[field]]))
      : null;

    let snapshot: JsonRecord | null = null;
    if (verifyCapability && readArgs) {
      this.validateArguments(verifyCapability, readArgs);
      const result = await this.performRequest(record, verifyCapability, readArgs, credential);
      snapshot = this.extractResource(result.data);
    }

    const proofFields = new Set(verifyFields);
    const fields: ConnectorPreviewField[] = [];
    for (const key of Object.keys(args)) {
      if (proofFields.has(key)) continue;
      const after = args[key];
      if (snapshot && hasOwn(snapshot, key) && sameValueShape(snapshot[key], after)) {
        if (!isDeepStrictEqual(snapshot[key], after)) {
          fields.push({ field: key, before: snapshot[key], after, oldValueAvailable: true });
        }
      } else {
        // No comparable previous value: the change is shown, but cannot be verified
        // or restored field-by-field.
        fields.push({ field: key, after, oldValueAvailable: false });
      }
    }
    const changedFields = fields.map((field) => field.field);
    const verifiedFields = snapshot
      ? changedFields.filter((field) => hasOwn(snapshot as JsonRecord, field))
      : [];
    const unverifiedFields = changedFields.filter((field) => !verifiedFields.includes(field));

    let rollbackReason: ConnectorRollbackReason | null = null;
    let inverseArgs: JsonRecord | null = null;
    if (!verifyCapability) {
      rollbackReason = 'no-verify-operation';
    } else if (!ROLLBACK_METHODS.has(method) || !capability.rollbackExpected) {
      rollbackReason = 'method-unsupported';
    } else if (fields.length === 0) {
      rollbackReason = 'no-changes';
    } else if (!fields.every((field) => field.oldValueAvailable)) {
      rollbackReason = 'unmapped-fields';
    } else {
      inverseArgs = { ...args };
      for (const field of fields) inverseArgs[field.field] = field.before;
      try {
        this.validateArguments(capability, inverseArgs);
      } catch {
        rollbackReason = 'unmapped-fields';
        inverseArgs = null;
      }
    }
    const rollbackAvailable = rollbackReason === null && inverseArgs !== null;
    const rollbackExpiresAt = rollbackAvailable
      ? new Date(Date.now() + LIMITS.connectorRollbackWindowMs).toISOString()
      : null;

    const beforeValues: JsonRecord = {};
    for (const field of fields) {
      if (field.oldValueAvailable) beforeValues[field.field] = field.before;
    }

    const preview: ConnectorActionPreview = {
      connectorName: record.name,
      capabilityName: capability.name,
      capabilityTitle: capability.title,
      method,
      path: capability.path,
      fields,
      readBackCapabilityName: verifyCapability?.name ?? null,
      verifiedFields,
      unverifiedFields,
      rollbackAvailable,
      rollbackReason,
      rollbackExpiresAt,
    };

    return {
      connectorId: record.id,
      connectorName: record.name,
      capabilityId: capability.id,
      capabilityName: capability.name,
      capabilityTitle: capability.title,
      method,
      path: capability.path,
      args: structuredClone(args),
      argsDigest: digest(args),
      connectorFingerprint: connectorConfigFingerprint(record),
      capabilityFingerprint: capabilityFingerprint(capability),
      preview,
      verifyCapabilityId: verifyCapability?.id ?? null,
      verifyFields,
      readArgs,
      changedFields,
      inverseArgs,
      beforeValues,
      rollbackAvailable,
      rollbackReason,
      rollbackExpiresAt,
    };
  }

  async commitPrepared(
    prepared: PreparedConnectorAction,
    actor: ConnectorActor,
    options: { approved: boolean },
    signal?: AbortSignal,
  ): Promise<ConnectorCallResult> {
    if (!options.approved) {
      throw new AppError(
        'CONNECTOR_APPROVAL_REQUIRED',
        403,
        'This write action requires explicit user approval before it can be submitted.',
      );
    }

    const { record, capability } = await this.enabledCapability(
      prepared.connectorId,
      prepared.capabilityId,
    );
    if (
      capability.readOnly ||
      digest(prepared.args) !== prepared.argsDigest ||
      capabilityFingerprint(capability) !== prepared.capabilityFingerprint ||
      connectorConfigFingerprint(record) !== prepared.connectorFingerprint
    ) {
      throw new AppError(
        'CONNECTOR_STATE_CHANGED',
        409,
        'The approved action no longer matches the current connector configuration or arguments. Nothing was written.',
      );
    }
    this.validateArguments(capability, prepared.args);
    const credential = await this.credentialFor(record);

    const verifyCapability =
      (prepared.verifyCapabilityId
        ? record.capabilities.find(
            (item) => item.id === prepared.verifyCapabilityId && item.readOnly,
          )
        : undefined) ?? null;
    const readArgs = prepared.readArgs;

    // Re-read immediately before writing so an approval cannot silently overwrite
    // a resource that changed while the user was reviewing the preview.
    if (verifyCapability && readArgs && Object.keys(prepared.beforeValues).length > 0) {
      let current: JsonRecord | null;
      try {
        const result = await this.performRequest(
          record,
          verifyCapability,
          readArgs,
          credential,
          signal,
        );
        current = this.extractResource(result.data);
      } catch (error) {
        if (error instanceof AppError) {
          throw new AppError(
            error.code,
            error.status,
            `The pre-write state could not be checked, so nothing was written. ${error.message}`,
          );
        }
        throw error;
      }
      if (!current) {
        throw new AppError(
          'CONNECTOR_STATE_CHANGED',
          409,
          'The current resource state could not be read, so nothing was written.',
        );
      }
      for (const [field, value] of Object.entries(prepared.beforeValues)) {
        if (!hasOwn(current, field) || !isDeepStrictEqual(current[field], value)) {
          throw new AppError(
            'CONNECTOR_STATE_CHANGED',
            409,
            `The resource changed after the preview (field "${field}"). Nothing was written.`,
          );
        }
      }
    }

    let writeResult: UpstreamResult;
    try {
      writeResult = await this.performRequest(
        record,
        capability,
        prepared.args,
        credential,
        signal,
      );
    } catch (error) {
      const detail = truncateText(errorMessage(error), 400);
      await this.changes.add({
        connectorId: record.id,
        connectorName: record.name,
        capabilityId: capability.id,
        capabilityName: capability.name,
        capabilityTitle: capability.title,
        actorId: actor.id,
        actorName: actor.name,
        source: actor.source,
        summary: truncateText(`${capability.title} did not complete successfully.`, 200),
        fields: prepared.preview.fields,
        verification: {
          status: 'unavailable',
          detail: `The write request failed; its outcome is unconfirmed and no read-back verification was attempted. ${detail}`,
        },
        status: 'failed',
        rollback: null,
      });
      if (error instanceof AppError) {
        throw new AppError(
          error.code,
          error.status,
          `${error.message} The write did not complete and could not be verified.`,
        );
      }
      throw error;
    }

    let after: JsonRecord | null = null;
    let verification: VerificationResult;
    if (!verifyCapability || !readArgs) {
      verification = {
        status: 'unavailable',
        detail: 'No read-only verification operation is linked to this capability.',
      };
    } else {
      try {
        const read = await this.performRequest(
          record,
          verifyCapability,
          readArgs,
          credential,
          signal,
        );
        after = this.extractResource(read.data);
        if (!after) {
          verification = {
            status: 'unavailable',
            detail: 'The read-back response did not return a resource object.',
          };
        } else {
          verification = this.checkVerification(prepared.changedFields, prepared.args, after);
        }
      } catch (error) {
        verification = {
          status: 'unavailable',
          detail: `The read-back verification failed: ${truncateText(errorMessage(error), 250)}`,
        };
      }
    }

    const expectedAfter: JsonRecord | null = after
      ? Object.fromEntries(
          prepared.changedFields
            .filter((field) => hasOwn(after as JsonRecord, field))
            .map((field) => [field, (after as JsonRecord)[field]]),
        )
      : null;

    let rollbackAvailable = false;
    let rollbackReason = prepared.rollbackReason;
    if (prepared.rollbackAvailable && verification.status === 'verified') {
      rollbackAvailable = true;
      rollbackReason = null;
    } else if (prepared.rollbackAvailable) {
      rollbackReason = 'verification-failed';
    }
    const rollback: ConnectorChangeRollback = {
      available: rollbackAvailable,
      reason: rollbackAvailable ? null : rollbackReason,
      expiresAt: rollbackAvailable
        ? new Date(Date.now() + LIMITS.connectorRollbackWindowMs).toISOString()
        : null,
      contextFingerprint: rollbackContextFingerprint(record, capability, verifyCapability),
      args: rollbackAvailable ? prepared.inverseArgs : null,
      verifyCapabilityId: prepared.verifyCapabilityId,
      verifyFields: prepared.verifyFields,
      readArgs,
      expectedAfter: rollbackAvailable ? expectedAfter : null,
      rolledBackAt: null,
      rolledBackBy: null,
    };

    const change = await this.changes.add({
      connectorId: record.id,
      connectorName: record.name,
      capabilityId: capability.id,
      capabilityName: capability.name,
      capabilityTitle: capability.title,
      actorId: actor.id,
      actorName: actor.name,
      source: actor.source,
      summary: truncateText(
        `${capability.title}: ${prepared.changedFields.length === 0 ? 'no field changes' : prepared.changedFields.join(', ')}`,
        200,
      ),
      fields: prepared.preview.fields,
      verification,
      status: verificationToChangeStatus(verification.status),
      rollback,
    });

    const content = JSON.stringify({
      ok: true,
      writeCompleted: true,
      connector: record.name,
      capability: capability.title,
      action: `${capability.method} ${capability.path}`,
      changedFields: prepared.changedFields,
      verification,
      rollback: {
        available: rollbackAvailable,
        reason: rollback.reason,
        expiresAt: rollback.expiresAt,
        changeId: change.id,
      },
      response: writeResult.data,
    });
    return { content, isError: verification.status === 'failed' };
  }

  async listChanges(): Promise<ConnectorChangeView[]> {
    const records = await this.store.listRecords();
    const byId = new Map(records.map((record) => [record.id, record]));
    const changes = await this.changes.list();
    return changes.map((change) => this.changeView(change, byId.get(change.connectorId) ?? null));
  }

  async getChangeView(changeId: string): Promise<ConnectorChangeView> {
    const change = await this.changes.get(changeId);
    if (!change) {
      throw new AppError('CONNECTOR_CHANGE_NOT_FOUND', 404, 'Connector change not found.');
    }
    const record = await this.store.getRecord(change.connectorId);
    return this.changeView(change, record);
  }

  async rollbackChange(changeId: string, actor: ConnectorActor): Promise<ConnectorChangeView> {
    return this.rollbackLock.run(async () => {
      const change = await this.changes.get(changeId);
      if (!change) {
        throw new AppError('CONNECTOR_CHANGE_NOT_FOUND', 404, 'Connector change not found.');
      }
      const record = await this.store.getRecord(change.connectorId);
      const state = this.rollbackState(change, record);
      if (!record || !change.rollback || !state.available) {
        throw new AppError(
          'CONNECTOR_ROLLBACK_UNAVAILABLE',
          409,
          `Rollback is not available${state.reason ? ` (${state.reason})` : ''}.`,
        );
      }
      const capability = record.capabilities.find((item) => item.id === change.capabilityId);
      const verifyCapability = change.rollback.verifyCapabilityId
        ? record.capabilities.find(
            (item) => item.id === change.rollback?.verifyCapabilityId && item.readOnly,
          )
        : undefined;
      const inverseArgs = change.rollback.args;
      const readArgs = change.rollback.readArgs;
      const expectedAfter = change.rollback.expectedAfter;
      if (
        !capability ||
        !capability.enabled ||
        capability.readOnly ||
        !verifyCapability ||
        !inverseArgs ||
        !readArgs ||
        !expectedAfter
      ) {
        throw new AppError(
          'CONNECTOR_ROLLBACK_UNAVAILABLE',
          409,
          'Rollback is not available for this change.',
        );
      }
      this.validateArguments(capability, inverseArgs);
      this.validateArguments(verifyCapability, readArgs);
      const credential = await this.credentialFor(record);

      let current: JsonRecord | null;
      try {
        const result = await this.performRequest(record, verifyCapability, readArgs, credential);
        current = this.extractResource(result.data);
      } catch (error) {
        if (error instanceof AppError) {
          throw new AppError(
            error.code,
            error.status,
            `The current resource state could not be read; rollback was not attempted. ${error.message}`,
          );
        }
        throw error;
      }
      if (!current) {
        throw new AppError(
          'CONNECTOR_STATE_CHANGED',
          409,
          'The current resource state could not be read; rollback was not attempted.',
        );
      }
      for (const field of change.fields) {
        if (
          !hasOwn(expectedAfter, field.field) ||
          !hasOwn(current, field.field) ||
          !isDeepStrictEqual(current[field.field], expectedAfter[field.field])
        ) {
          throw new AppError(
            'CONNECTOR_STATE_CHANGED',
            409,
            `The resource changed after the original write (field "${field.field}"); rollback was not attempted.`,
          );
        }
      }

      try {
        await this.performRequest(record, capability, inverseArgs, credential);
      } catch (error) {
        const detail = truncateText(errorMessage(error), 400) || 'The upstream request failed.';
        await this.changes.update(change.id, {
          status: 'rollback_failed',
          verification: {
            status: 'failed',
            detail: `The rollback request failed: ${detail}`,
          },
        });
        throw error;
      }

      let allRestored = false;
      let detail: string;
      try {
        const read = await this.performRequest(record, verifyCapability, readArgs, credential);
        const restored = this.extractResource(read.data);
        if (!restored) {
          detail =
            'The rollback request completed, but read-back verification returned no resource object.';
        } else {
          const missing = change.fields
            .filter((field) => !hasOwn(restored, field.field))
            .map((field) => field.field);
          const mismatched = change.fields
            .filter(
              (field) =>
                hasOwn(restored, field.field) &&
                !isDeepStrictEqual(restored[field.field], field.before),
            )
            .map((field) => field.field);
          allRestored = missing.length === 0 && mismatched.length === 0;
          if (allRestored) {
            detail = `Rollback confirmed: all ${change.fields.length} changed field(s) were restored to their previous values.`;
          } else {
            const restoredCount = change.fields.length - missing.length - mismatched.length;
            detail = `Rollback verification failed: ${restoredCount}/${change.fields.length} changed field(s) were restored.${
              missing.length > 0 ? ` Not returned: ${missing.slice(0, 8).join(', ')}.` : ''
            }${mismatched.length > 0 ? ` Different after rollback: ${mismatched.slice(0, 8).join(', ')}.` : ''}`;
          }
        }
      } catch (error) {
        detail = `The rollback request completed, but read-back verification failed: ${truncateText(errorMessage(error), 250)}`;
      }

      const updatedRollback: ConnectorChangeRollback = {
        ...change.rollback,
        available: false,
        reason: allRestored ? 'rolled-back' : 'verification-failed',
        rolledBackAt: nowIso(),
        rolledBackBy: actor.name,
      };
      const updated = await this.changes.update(change.id, {
        status: allRestored ? 'rolled_back' : 'rollback_failed',
        verification: {
          status: allRestored ? 'verified' : 'failed',
          detail: truncateText(detail, 500),
        },
        rollback: updatedRollback,
      });
      return this.changeView(updated, record);
    });
  }

  // ---------------------------------------------------------------------------
  // Connection testing
  // ---------------------------------------------------------------------------

  async testConnection(id: string): Promise<ConnectorTestResult> {
    const record = await this.store.getRecord(id);
    if (!record) {
      throw new AppError('CONNECTOR_NOT_FOUND', 404, 'Connector not found.');
    }
    const candidates = record.capabilities.filter(
      (capability) => capability.readOnly && !capability.parameters.some((param) => param.required),
    );
    const probe = candidates.find((capability) => capability.enabled) ?? candidates[0];
    if (!probe) {
      throw new AppError(
        'CONNECTOR_TEST_UNAVAILABLE',
        400,
        'No read-only operation without required inputs is available for testing this connector.',
      );
    }
    const credential = await this.credentialFor(record);
    const startedAt = Date.now();
    try {
      const result = await this.performRequest(record, probe, {}, credential);
      const latencyMs = Date.now() - startedAt;
      await this.store.recordTest(id, {
        ok: true,
        at: nowIso(),
        status: result.status,
        latencyMs,
        capabilityName: probe.name,
      });
      return { ok: true, status: result.status, latencyMs, capabilityName: probe.name };
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      const detail = truncateText(
        redactSecrets(errorMessage(error), credential ? [credential] : []),
        300,
      );
      await this.store.recordTest(id, {
        ok: false,
        at: nowIso(),
        latencyMs,
        capabilityName: probe.name,
        detail,
      });
      return {
        ok: false,
        latencyMs,
        capabilityName: probe.name,
        detail,
        error: error instanceof AppError ? error.code : 'CONNECTOR_UPSTREAM_ERROR',
      };
    }
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  private async enabledCapability(
    connectorId: string,
    capabilityId: string,
  ): Promise<EnabledCapability> {
    const record = await this.store.getRecord(connectorId);
    if (!record) throw new AppError('CONNECTOR_NOT_FOUND', 404, 'Connector not found.');
    if (!record.enabled) {
      throw new AppError('CONNECTOR_DISABLED', 409, `Connector "${record.name}" is disabled.`);
    }
    const capability = record.capabilities.find((item) => item.id === capabilityId);
    if (!capability) {
      throw new AppError('CONNECTOR_CAPABILITY_NOT_FOUND', 404, 'Connector capability not found.');
    }
    if (!capability.enabled) {
      throw new AppError(
        'CONNECTOR_CAPABILITY_DISABLED',
        409,
        `Connector capability "${capability.title}" is disabled.`,
      );
    }
    return { record, capability };
  }

  private async credentialFor(record: ConnectorRecord): Promise<string | null> {
    if (record.authType === 'none') return null;
    if (!record.credential) {
      throw new AppError(
        'CONNECTOR_CREDENTIAL_REQUIRED',
        400,
        `Connector "${record.name}" has no credential.`,
      );
    }
    return this.store.resolveCredential(record);
  }

  private validatorFor(capability: ConnectorCapabilityRecord): ValidateFunction {
    const cached = this.validators.get(capability.inputSchema);
    if (cached) return cached;
    let validator: ValidateFunction;
    try {
      validator = ajv.compile(structuredClone(capability.inputSchema));
    } catch (error) {
      throw new AppError(
        'CONNECTOR_SPEC_INVALID',
        400,
        `The imported schema for "${capability.title}" cannot be validated: ${truncateText(errorMessage(error), 250)}`,
      );
    }
    this.validators.set(capability.inputSchema, validator);
    return validator;
  }

  private validateArguments(capability: ConnectorCapabilityRecord, args: JsonRecord): void {
    const validator = this.validatorFor(capability);
    if (validator(args)) return;
    throw new AppError(
      'CONNECTOR_ARGUMENTS_INVALID',
      400,
      `Arguments do not match the schema for "${capability.title}": ${summarizeValidation(validator.errors)}`,
    );
  }

  private extractResource(data: unknown): JsonRecord | null {
    if (!isRecord(data)) return null;
    if (isRecord(data.data)) return data.data;
    return data;
  }

  private checkVerification(
    changedFields: string[],
    args: JsonRecord,
    after: JsonRecord,
  ): VerificationResult {
    if (changedFields.length === 0) {
      return {
        status: 'verified',
        detail: 'No field values changed; the read-back succeeded.',
      };
    }
    const readable = changedFields.filter((field) => hasOwn(after, field));
    if (readable.length === 0) {
      return {
        status: 'unavailable',
        detail: 'The read-back object did not include any of the changed fields.',
      };
    }
    const mismatched = readable.filter((field) => !isDeepStrictEqual(after[field], args[field]));
    const matchedCount = readable.length - mismatched.length;
    if (mismatched.length > 0) {
      return {
        status: 'failed',
        detail: `Read-back verification failed: ${matchedCount}/${changedFields.length} changed field(s) matched the submitted values. Mismatched: ${mismatched
          .slice(0, 8)
          .join(', ')}.`,
      };
    }
    if (readable.length < changedFields.length) {
      const unreturned = changedFields.filter((field) => !readable.includes(field));
      return {
        status: 'partial',
        detail: `Read-back confirmed ${readable.length}/${changedFields.length} changed field(s). Not returned: ${unreturned
          .slice(0, 8)
          .join(', ')}.`,
      };
    }
    return {
      status: 'verified',
      detail: `Read-back confirmed all ${changedFields.length} changed field(s).`,
    };
  }

  private async performRequest(
    record: ConnectorRecord,
    capability: ConnectorCapabilityRecord,
    args: JsonRecord,
    credential: string | null,
    signal?: AbortSignal,
  ): Promise<UpstreamResult> {
    const method = capability.method as ConnectorHttpMethod;
    const bodyParams = capability.parameters.filter((param) => param.location === 'body');
    if ((method === 'GET' || method === 'HEAD') && bodyParams.length > 0) {
      throw new AppError(
        'CONNECTOR_SPEC_INVALID',
        400,
        `${method} capabilities cannot send a request body.`,
      );
    }
    if (bodyParams.length > 0 && capability.requestContentType !== 'application/json') {
      throw new AppError(
        'CONNECTOR_SPEC_INVALID',
        400,
        'Only application/json request bodies are supported by this version.',
      );
    }
    if (capability.path.includes('?') || capability.path.includes('#')) {
      throw new AppError(
        'CONNECTOR_SPEC_INVALID',
        400,
        'Operation paths must not contain a query string or fragment.',
      );
    }

    const base = new URL(record.baseUrl);
    const basePath = base.pathname.replace(/\/+$/, '');
    let resolvedPath = capability.path;
    for (const param of capability.parameters) {
      if (param.location !== 'path') continue;
      const value = args[param.name];
      if (value === undefined || value === null) {
        throw new AppError(
          'CONNECTOR_ARGUMENTS_INVALID',
          400,
          `Missing path parameter "${param.name}".`,
        );
      }
      const text = String(value);
      if (text === '' || text === '.' || text === '..' || /[/\\]/.test(text)) {
        throw new AppError(
          'CONNECTOR_ARGUMENTS_INVALID',
          400,
          `Invalid value for path parameter "${param.name}".`,
        );
      }
      resolvedPath = resolvedPath.split(`{${param.property}}`).join(encodeURIComponent(text));
    }
    if (/\{[^}]+\}/.test(resolvedPath)) {
      throw new AppError(
        'CONNECTOR_SPEC_INVALID',
        400,
        'The API path contains an unresolved parameter.',
      );
    }
    const url = new URL(`${base.origin}${basePath}${resolvedPath}`);
    if (url.origin !== base.origin || !url.pathname.startsWith(basePath ? `${basePath}/` : '/')) {
      throw new AppError(
        'CONNECTOR_BASE_URL_INVALID',
        400,
        'The resolved request URL is outside the configured base URL.',
      );
    }
    if (await isBlockedHttpTarget(url.hostname)) {
      throw new AppError(
        'CONNECTOR_BASE_URL_INVALID',
        400,
        'The connector URL resolves to a link-local or cloud metadata host.',
      );
    }

    const headers: Record<string, string> = { Accept: 'application/json' };
    const body: JsonRecord = {};
    for (const param of capability.parameters) {
      const value = args[param.name];
      if (value === undefined) continue;
      if (param.location === 'query') {
        if (value === null) continue;
        url.searchParams.append(param.property, String(value));
      } else if (param.location === 'header') {
        if (value === null) continue;
        const text = String(value);
        if (/[\r\n\0]/.test(text)) {
          throw new AppError(
            'CONNECTOR_ARGUMENTS_INVALID',
            400,
            `Invalid header value for "${param.name}".`,
          );
        }
        headers[param.property] = text;
      } else if (param.location === 'body') {
        body[param.property] = value;
      }
    }
    if (record.authType === 'bearer') {
      if (!credential) {
        throw new AppError(
          'CONNECTOR_CREDENTIAL_REQUIRED',
          400,
          `Connector "${record.name}" has no credential.`,
        );
      }
      headers.Authorization = `Bearer ${credential}`;
    } else if (record.authType === 'header') {
      if (!credential) {
        throw new AppError(
          'CONNECTOR_CREDENTIAL_REQUIRED',
          400,
          `Connector "${record.name}" has no credential.`,
        );
      }
      headers[record.headerName || 'X-API-Key'] = credential;
    }

    let payload: string | undefined;
    if (bodyParams.length > 0) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }

    const timeoutSignal = AbortSignal.timeout(LIMITS.connectorTimeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    let response: Response;
    let text: string;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: payload,
        redirect: 'error',
        signal: combinedSignal,
      });
      text = await readLimitedText(response);
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (signal?.aborted) throw error;
      if (
        error instanceof Error &&
        (error.name === 'TimeoutError' || error.name === 'AbortError')
      ) {
        throw new AppError('CONNECTOR_TIMEOUT', 504, `The request to "${record.name}" timed out.`);
      }
      const cause =
        error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined;
      const reason = typeof cause?.code === 'string' ? ` (${cause.code})` : '';
      throw new AppError(
        'CONNECTOR_UPSTREAM_ERROR',
        502,
        `Could not reach "${record.name}"${reason}.`,
      );
    }

    const contentType = response.headers.get('content-type') ?? '';
    let data: unknown = null;
    if (text.trim()) {
      try {
        data = JSON.parse(text);
      } catch {
        if (contentType.toLowerCase().includes('json')) {
          throw new AppError(
            'CONNECTOR_UPSTREAM_ERROR',
            502,
            `The upstream service "${record.name}" returned invalid JSON.`,
          );
        }
        data = truncateText(text, LIMITS.connectorResponseChars);
      }
    }

    const secrets = credential ? [credential] : [];
    if (response.status < 200 || response.status >= 300) {
      const detail = upstreamDetail(data);
      const safeDetail = detail ? `: ${redactSecrets(detail, secrets)}` : '.';
      throw new AppError(
        'CONNECTOR_UPSTREAM_ERROR',
        502,
        `Upstream request failed (HTTP ${response.status})${safeDetail}`,
      );
    }
    if (isRecord(data) && (data.success === false || data.ok === false)) {
      const detail = upstreamDetail(data);
      const safeDetail = detail ? `: ${redactSecrets(detail, secrets)}` : '.';
      throw new AppError(
        'CONNECTOR_UPSTREAM_ERROR',
        502,
        `Upstream request reported failure${safeDetail}`,
      );
    }
    return { status: response.status, data };
  }

  private rollbackState(
    change: ConnectorChangeRecord,
    record: ConnectorRecord | null,
  ): { available: boolean; reason: ConnectorRollbackReason | null } {
    const rollback = change.rollback;
    if (!rollback) return { available: false, reason: null };
    if (!rollback.available) return { available: false, reason: rollback.reason };
    if (rollback.rolledBackAt || change.status === 'rolled_back') {
      return { available: false, reason: rollback.reason ?? 'rolled-back' };
    }
    if (!rollback.expiresAt || Date.parse(rollback.expiresAt) <= Date.now()) {
      return { available: false, reason: 'expired' };
    }
    if (!record || !record.enabled) {
      return { available: false, reason: 'connector-unavailable' };
    }
    const capability = record.capabilities.find((item) => item.id === change.capabilityId);
    if (!capability || !capability.enabled || capability.readOnly) {
      return { available: false, reason: 'capability-disabled' };
    }
    const verify = rollback.verifyCapabilityId
      ? record.capabilities.find((item) => item.id === rollback.verifyCapabilityId && item.readOnly)
      : undefined;
    if (!verify) return { available: false, reason: 'capability-disabled' };
    if (rollback.contextFingerprint !== rollbackContextFingerprint(record, capability, verify)) {
      return { available: false, reason: 'connector-changed' };
    }
    if (!rollback.args || !rollback.readArgs || !rollback.expectedAfter) {
      return { available: false, reason: 'verification-failed' };
    }
    return { available: true, reason: null };
  }

  private changeView(
    change: ConnectorChangeRecord,
    record: ConnectorRecord | null,
  ): ConnectorChangeView {
    const availability = this.rollbackState(change, record);
    const rollback = change.rollback;
    return {
      id: change.id,
      connectorId: change.connectorId,
      connectorName: change.connectorName,
      capabilityId: change.capabilityId,
      capabilityName: change.capabilityName,
      capabilityTitle: change.capabilityTitle,
      createdAt: change.createdAt,
      actorId: change.actorId,
      actorName: change.actorName,
      source: change.source,
      summary: change.summary,
      fields: change.fields.map((field) => ({ ...field })),
      verification: { ...change.verification },
      status: change.status,
      rollbackAvailable: availability.available,
      rollbackReason: availability.reason,
      rollbackExpiresAt: rollback?.expiresAt ?? null,
      rolledBackAt: rollback?.rolledBackAt ?? null,
      rolledBackBy: rollback?.rolledBackBy ?? null,
    };
  }
}
