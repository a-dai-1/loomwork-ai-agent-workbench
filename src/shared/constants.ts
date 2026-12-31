export const APP_NAME = 'LoomWork';
export const APP_VERSION = '0.1.0';

export const SUPPORTED_LOCALES = ['zh-CN', 'en-US'] as const;
export const DEFAULT_LOCALE = 'en-US';

export const SECRET_MASK = '••••••••';

export const LIMITS = {
  messageChars: 12_000,
  conversationTitleChars: 80,
  providerNameChars: 60,
  providerModels: 30,
  modelNameChars: 120,
  baseUrlChars: 500,
  apiKeyChars: 500,
  mcpServerNameChars: 50,
  mcpDescriptionChars: 300,
  mcpCommandChars: 300,
  mcpArgs: 40,
  mcpArgChars: 500,
  mcpEnvEntries: 40,
  mcpHeaderEntries: 30,
  mcpUrlChars: 1000,
  skillNameChars: 48,
  skillTitleChars: 80,
  skillDescriptionChars: 300,
  skillContentChars: 12_000,
  toolResultChars: 120_000,
  toolPreviewChars: 20_000,
  agentIterations: 80,
  contextMessages: 20,
  mcpToolsPerServer: 200,
  connectorNameChars: 60,
  connectorDescriptionChars: 300,
  connectorSpecChars: 500_000,
  connectorCredentialChars: 4_000,
  connectorCapabilities: 200,
  connectorImportWarnings: 20,
  connectorTimeoutMs: 20_000,
  connectorResponseChars: 200_000,
  connectorRollbackWindowMs: 24 * 60 * 60 * 1000,
  connectorChanges: 200,
  connectorSourceFiles: 40,
  connectorSourceFileChars: 80_000,
  connectorSourceChars: 160_000,
  connectorSourceInstructionsChars: 2_000,
  connectorAiTimeoutMs: 300_000,
} as const;

export const BUILTIN_MCP_ID = 'builtin:loomwork';
export const BUILTIN_MCP_NAME = 'LoomWork Built-in';
export const BUILTIN_MCP_TOOL_PREFIX = 'mcp__loomwork_builtin__';

export const SKILL_NAME_PATTERN = /^[a-z][a-z0-9_-]{1,47}$/;

export const SAFE_ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const SAFE_HEADER_NAME_PATTERN = /^[A-Za-z0-9-]+$/;
