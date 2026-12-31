export type ConnectorAuthType = 'none' | 'bearer' | 'header';

export type ConnectorHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';

export type ConnectorParameterLocation = 'path' | 'query' | 'header' | 'body';

export interface ConnectorParameter {
  /** Input argument name exposed to the model. */
  name: string;
  location: ConnectorParameterLocation;
  /** Original property name in the OpenAPI parameter or JSON request body. */
  property: string;
  required: boolean;
}

export type ConnectorRollbackReason =
  | 'no-verify-operation'
  | 'method-unsupported'
  | 'unmapped-fields'
  | 'no-changes'
  | 'expired'
  | 'rolled-back'
  | 'connector-unavailable'
  | 'capability-disabled'
  | 'verification-failed'
  | 'connector-changed';

export interface ConnectorDocumentView {
  title: string;
  version: string;
  format: string;
  hash: string;
  importedAt: string;
  warnings: string[];
}

export interface ConnectorCapabilityView {
  id: string;
  /** Short unique slug used as part of the tool name. */
  name: string;
  /** Human-facing title from the API document or generated from method/path. */
  title: string;
  description: string;
  method: ConnectorHttpMethod;
  path: string;
  readOnly: boolean;
  enabled: boolean;
  requiresApproval: boolean;
  inputSchema: Record<string, unknown>;
  parameters: ConnectorParameter[];
  tags: string[];
  requestContentType: string | null;
  toolName: string;
  verifyCapabilityId: string | null;
  verifyCapabilityName: string | null;
  verifyFields: string[];
  rollbackExpected: boolean;
}

/** Operation details used by the API document table and AI review step. */
export interface ConnectorApiOperation {
  title: string;
  description: string;
  method: ConnectorHttpMethod;
  path: string;
  readOnly: boolean;
  inputSchema: Record<string, unknown>;
  parameters: ConnectorParameter[];
  tags: string[];
  requestContentType: string | null;
}

export interface ConnectorSpecPreview {
  title: string;
  version: string;
  format: string;
  baseUrlSuggestion: string | null;
  warnings: string[];
  operations: ConnectorApiOperation[];
}

export interface ConnectorGeneratedSpec extends ConnectorSpecPreview {
  specText: string;
  model: string;
  providerName: string;
}

/** A text file, repository source file, or pasted content sent for AI analysis. */
export interface ConnectorSourceDocument {
  name: string;
  content: string;
}

export interface ConnectorLastTest {
  ok: boolean;
  at: string;
  status?: number;
  latencyMs?: number;
  capabilityName?: string;
  detail?: string;
}

export interface ConnectorView {
  id: string;
  name: string;
  description: string;
  baseUrl: string;
  authType: ConnectorAuthType;
  headerName: string;
  hasCredential: boolean;
  enabled: boolean;
  document: ConnectorDocumentView;
  capabilities: ConnectorCapabilityView[];
  lastTest: ConnectorLastTest | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectorTestResult {
  ok: boolean;
  status?: number;
  latencyMs?: number;
  capabilityName?: string;
  detail?: string;
  error?: string;
}

export interface ConnectorPreviewField {
  field: string;
  before?: unknown;
  after: unknown;
  oldValueAvailable: boolean;
}

export interface ConnectorActionPreview {
  connectorName: string;
  capabilityName: string;
  capabilityTitle: string;
  method: ConnectorHttpMethod;
  path: string;
  fields: ConnectorPreviewField[];
  readBackCapabilityName: string | null;
  verifiedFields: string[];
  unverifiedFields: string[];
  rollbackAvailable: boolean;
  rollbackReason: ConnectorRollbackReason | null;
  rollbackExpiresAt: string | null;
}

export type ConnectorVerifyStatus = 'verified' | 'partial' | 'failed' | 'unavailable';

export type ConnectorChangeStatus =
  'verified' | 'partial' | 'unverified' | 'failed' | 'rolled_back' | 'rollback_failed';

export interface ConnectorChangeView {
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
  rollbackAvailable: boolean;
  rollbackReason: ConnectorRollbackReason | null;
  rollbackExpiresAt: string | null;
  rolledBackAt: string | null;
  rolledBackBy: string | null;
}
