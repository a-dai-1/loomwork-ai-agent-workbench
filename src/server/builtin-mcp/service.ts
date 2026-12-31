import { z } from 'zod';
import { LIMITS } from '../../shared/constants';
import type { ConnectorView } from '../../shared/connectors';
import type { ConnectorService } from '../connectors/service';
import {
  connectorCreateSchema,
  connectorUpdateFieldsSchema,
  connectorUpdateSchema,
} from '../connectors/store';
import type { ConnectorStore } from '../connectors/store';
import { skillCreateSchema, skillUpdateSchema } from '../skills/store';
import type { SkillStore } from '../skills/store';
import { errorMessage } from '../utils';
import { performHttpRequest, redactHttpArguments } from './http-request';
import {
  BUILTIN_MCP_ID,
  BUILTIN_MCP_NAME,
  type BuiltinMcpProvider,
  type BuiltinMcpToolCallResult,
  type BuiltinMcpToolDefinition,
} from './types';
import { WorkspaceFiles } from './workspace';

const specSourceFields = {
  specText: z.string().min(1).max(LIMITS.connectorSpecChars).optional(),
  specPath: z.string().min(1).max(500).optional(),
};

const filesListArgs = z
  .object({
    path: z.string().max(500).optional(),
    recursive: z.boolean().optional(),
    maxEntries: z.number().int().min(1).max(500).optional(),
  })
  .strict();

const filesReadArgs = z
  .object({
    path: z.string().min(1).max(500),
    offset: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).max(8_000).optional(),
  })
  .strict();

const filesWriteArgs = z
  .object({
    path: z.string().min(1).max(500),
    content: z.string(),
    overwrite: z.boolean().optional(),
  })
  .strict();

const filesDeleteArgs = z
  .object({
    path: z.string().min(1).max(500),
    recursive: z.boolean().optional(),
  })
  .strict();

const httpRequestArgs = z
  .object({
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']).optional(),
    url: z.string().min(1).max(8_000),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.string().optional(),
    json: z.record(z.string(), z.unknown()).optional(),
    timeoutMs: z.number().int().min(1_000).max(60_000).optional(),
  })
  .strict();

const connectorsListArgs = z.object({ connectorId: z.string().max(100).optional() }).strict();
const connectorsChangesArgs = z
  .object({
    connectorId: z.string().max(100).optional(),
    limit: z.number().int().min(1).max(50).optional(),
  })
  .strict();

const connectorsCreateToolArgs = connectorCreateSchema
  .omit({ specText: true })
  .extend(specSourceFields);
const connectorsUpdateToolArgs = connectorUpdateFieldsSchema
  .omit({ specText: true })
  .extend(specSourceFields)
  .extend({ id: z.string().min(1).max(100) });
const connectorsSetEnabledArgs = z
  .object({ id: z.string().min(1).max(100), enabled: z.boolean() })
  .strict();
const connectorsSetCapabilityEnabledArgs = z
  .object({
    connectorId: z.string().min(1).max(100),
    capabilityId: z.string().min(1).max(100),
    enabled: z.boolean(),
  })
  .strict();

const skillsGetArgs = z.object({ id: z.string().min(1).max(100) }).strict();
const skillsUpdateToolArgs = z
  .object({
    id: z.string().min(1).max(100),
    title: z.string().trim().min(1).max(LIMITS.skillTitleChars).optional(),
    description: z.string().max(2_000).optional(),
    content: z.string().trim().min(1).max(LIMITS.skillContentChars).optional(),
    enabled: z.boolean().optional(),
  })
  .strict();
const skillsSetEnabledArgs = z
  .object({ id: z.string().min(1).max(100), enabled: z.boolean() })
  .strict();
const skillsDeleteArgs = z.object({ id: z.string().min(1).max(100) }).strict();

const connectorPropertySchema = {
  name: { type: 'string', minLength: 1, maxLength: LIMITS.connectorNameChars },
  description: { type: 'string', maxLength: LIMITS.connectorDescriptionChars },
  baseUrl: { type: 'string', description: 'Base URL of the API, including any path prefix.' },
  authType: { type: 'string', enum: ['none', 'bearer', 'header'] },
  headerName: { type: 'string', description: 'Header name used when authType is header.' },
  credential: {
    type: 'string',
    description:
      'Token or API key for bearer/header auth. It is write-only and masked in approval and chat history.',
  },
  enabled: { type: 'boolean' },
  specText: {
    type: 'string',
    description: 'Raw OpenAPI 3.x or Swagger 2.0 JSON/YAML document.',
  },
  specPath: {
    type: 'string',
    description: 'Workspace-relative path to an OpenAPI/Swagger JSON/YAML document.',
  },
};

function objectSchema(
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> {
  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false,
  };
}

function redactConnectorArguments(args: Record<string, unknown>): Record<string, unknown> {
  if (typeof args.credential === 'string') {
    return { ...args, credential: '***' };
  }
  return args;
}

function compactConnector(view: ConnectorView): Record<string, unknown> {
  return {
    id: view.id,
    name: view.name,
    description: view.description,
    baseUrl: view.baseUrl,
    authType: view.authType,
    headerName: view.headerName,
    hasCredential: view.hasCredential,
    enabled: view.enabled,
    document: {
      title: view.document.title,
      version: view.document.version,
      format: view.document.format,
      hash: view.document.hash,
      importedAt: view.document.importedAt,
      warnings: view.document.warnings,
    },
    capabilities: view.capabilities.map((capability) => ({
      id: capability.id,
      name: capability.name,
      title: capability.title,
      method: capability.method,
      path: capability.path,
      readOnly: capability.readOnly,
      enabled: capability.enabled,
      requiresApproval: capability.requiresApproval,
      toolName: capability.toolName,
      verifyCapabilityName: capability.verifyCapabilityName,
      verifyFields: capability.verifyFields,
      rollbackExpected: capability.rollbackExpected,
    })),
    lastTest: view.lastTest,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
  };
}

function toolErrorText(error: unknown): string {
  if (error instanceof z.ZodError) {
    return error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join('.') || '(arguments)'}: ${issue.message}`)
      .join('; ');
  }
  return errorMessage(error);
}

function formatFileRead(result: {
  path: string;
  content: string;
  bytes: number;
  totalChars: number;
  offset: number;
  nextOffset: number | null;
  truncated: boolean;
}): string {
  const header = [
    `File: ${result.path}`,
    `Bytes: ${result.bytes}`,
    `Characters: showing from offset ${result.offset} of ${result.totalChars}`,
    ...(result.nextOffset !== null ? [`Next offset: ${result.nextOffset}`] : []),
    '---',
  ].join('\n');
  return `${header}\n${result.content}${result.truncated ? '\n[Content continues; call files_read again with next offset or a larger limit.]' : ''}`;
}

export class BuiltinMcpService implements BuiltinMcpProvider {
  readonly id = BUILTIN_MCP_ID;
  readonly name = BUILTIN_MCP_NAME;
  readonly description =
    'Built-in local tools for workspace files, HTTP requests, API connector management, change history, and skills. Always available; cannot be edited, disabled, or removed. Read-only tools can run without approval when allowed in settings; other calls may require approval.';

  private readonly workspace: WorkspaceFiles;
  private readonly tools: BuiltinMcpToolDefinition[];
  readonly workspacePath: string;

  constructor(
    userRoot: string,
    private readonly connectors: ConnectorStore,
    private readonly connectorService: ConnectorService,
    private readonly skills: SkillStore,
  ) {
    this.workspace = new WorkspaceFiles(userRoot);
    this.workspacePath = this.workspace.rootPath;
    this.tools = this.createTools();
  }

  listTools(): BuiltinMcpToolDefinition[] {
    return this.tools;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<BuiltinMcpToolCallResult> {
    try {
      const result = await this.execute(name, args);
      if (typeof result === 'string') return { content: result, isError: false };
      return {
        content: JSON.stringify({ ok: true, ...(result as Record<string, unknown>) }),
        isError: false,
      };
    } catch (error) {
      return { content: JSON.stringify({ ok: false, error: toolErrorText(error) }), isError: true };
    }
  }

  private async execute(name: string, args: Record<string, unknown>): Promise<unknown> {
    switch (name) {
      case 'files_list':
        return this.workspace.list(filesListArgs.parse(args));
      case 'files_read':
        return formatFileRead(await this.workspace.read(filesReadArgs.parse(args)));
      case 'files_write':
        return this.workspace.write(filesWriteArgs.parse(args));
      case 'files_delete':
        return this.workspace.remove(filesDeleteArgs.parse(args));
      case 'http_request': {
        const input = httpRequestArgs.parse(args);
        return performHttpRequest(input);
      }
      case 'connectors_list': {
        const input = connectorsListArgs.parse(args);
        const views = await this.connectors.listViews();
        if (input.connectorId) {
          const match = views.find((view) => view.id === input.connectorId);
          if (!match) throw new Error('Connector not found.');
          return { connectors: [compactConnector(match)] };
        }
        return { connectors: views.map(compactConnector), count: views.length };
      }
      case 'connectors_changes': {
        const input = connectorsChangesArgs.parse(args);
        let changes = await this.connectorService.listChanges();
        if (input.connectorId) {
          changes = changes.filter((change) => change.connectorId === input.connectorId);
        }
        const limit = input.limit ?? 10;
        return { changes: changes.slice(0, limit), total: changes.length };
      }
      case 'connectors_create': {
        const input = connectorsCreateToolArgs.parse(args);
        const { specPath, specText: inlineText, ...rest } = input;
        const specText = await this.resolveSpec(inlineText, specPath, true);
        const created = await this.connectors.create(
          connectorCreateSchema.parse({ ...rest, specText }),
        );
        return { connector: compactConnector(created) };
      }
      case 'connectors_update': {
        const input = connectorsUpdateToolArgs.parse(args);
        const { id, specPath, specText: inlineText, ...rest } = input;
        const specText = await this.resolveSpec(inlineText, specPath, false);
        const updated = await this.connectors.update(
          id,
          connectorUpdateSchema.parse({
            ...rest,
            ...(specText !== undefined ? { specText } : {}),
          }),
        );
        return { connector: compactConnector(updated) };
      }
      case 'connectors_set_enabled': {
        const input = connectorsSetEnabledArgs.parse(args);
        return {
          connector: compactConnector(await this.connectors.setEnabled(input.id, input.enabled)),
        };
      }
      case 'connectors_set_capability_enabled': {
        const input = connectorsSetCapabilityEnabledArgs.parse(args);
        return {
          connector: compactConnector(
            await this.connectors.setCapabilityEnabled(
              input.connectorId,
              input.capabilityId,
              input.enabled,
            ),
          ),
        };
      }
      case 'skills_list': {
        const skills = await this.skills.list();
        return {
          skills: skills.map((skill) => ({
            id: skill.id,
            name: skill.name,
            title: skill.title,
            description: skill.description,
            enabled: skill.enabled,
            source: skill.source,
            contentChars: skill.content.length,
            createdAt: skill.createdAt,
            updatedAt: skill.updatedAt,
          })),
        };
      }
      case 'skills_get': {
        const input = skillsGetArgs.parse(args);
        const skill = (await this.skills.list()).find((item) => item.id === input.id);
        if (!skill) throw new Error('Skill not found.');
        return { skill };
      }
      case 'skills_create':
        return { skill: await this.skills.create(skillCreateSchema.parse(args)) };
      case 'skills_update': {
        const input = skillsUpdateToolArgs.parse(args);
        const { id, ...patch } = input;
        if (Object.keys(patch).length === 0) {
          throw new Error(
            'Provide at least one field to update: title, description, content, or enabled.',
          );
        }
        return { skill: await this.skills.update(id, skillUpdateSchema.parse(patch)) };
      }
      case 'skills_set_enabled': {
        const input = skillsSetEnabledArgs.parse(args);
        return { skill: await this.skills.update(input.id, { enabled: input.enabled }) };
      }
      case 'skills_delete': {
        const input = skillsDeleteArgs.parse(args);
        await this.skills.remove(input.id);
        return { deleted: { id: input.id } };
      }
      default:
        throw new Error(`Unknown built-in MCP tool: ${name}`);
    }
  }

  private async resolveSpec(
    inlineText: string | undefined,
    specPath: string | undefined,
    required: boolean,
  ): Promise<string | undefined> {
    if (inlineText !== undefined && specPath !== undefined) {
      throw new Error('Provide either specText or specPath, not both.');
    }
    if (inlineText !== undefined) return inlineText;
    if (specPath !== undefined) {
      const file = await this.workspace.readFullText(specPath, LIMITS.connectorSpecChars);
      return file.text;
    }
    if (required) throw new Error('Provide an API document with specText or specPath.');
    return undefined;
  }

  private createTools(): BuiltinMcpToolDefinition[] {
    return [
      {
        name: 'files_list',
        defaultRequiresApproval: false,
        description:
          'List files and folders inside the built-in local workspace. Only relative paths are allowed. Set recursive=true to include subfolders.',
        inputSchema: objectSchema({
          path: {
            type: 'string',
            description: 'Workspace-relative folder path. Omit or use "." for the root.',
          },
          recursive: { type: 'boolean', description: 'Include nested folders.' },
          maxEntries: {
            type: 'integer',
            minimum: 1,
            maximum: 500,
            description: 'Maximum number of entries (default 100).',
          },
        }),
      },
      {
        name: 'files_read',
        defaultRequiresApproval: false,
        description:
          'Read UTF-8 text from a file in the built-in workspace. Use offset and limit to page through long files. Binary files are not supported.',
        inputSchema: objectSchema(
          {
            path: { type: 'string', description: 'Workspace-relative file path.' },
            offset: {
              type: 'integer',
              minimum: 0,
              description: 'Character offset to start reading from (default 0).',
            },
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: 8_000,
              description: 'Maximum characters to return (default 4000).',
            },
          },
          ['path'],
        ),
      },
      {
        name: 'files_write',
        defaultRequiresApproval: true,
        description:
          'Create a UTF-8 text file in the built-in workspace. Existing files are protected unless overwrite=true. Missing parent folders are created automatically.',
        inputSchema: objectSchema(
          {
            path: { type: 'string', description: 'Workspace-relative file path.' },
            content: { type: 'string', description: 'Complete UTF-8 text content.' },
            overwrite: {
              type: 'boolean',
              description: 'Allow replacing an existing file (default false).',
            },
          },
          ['path', 'content'],
        ),
      },
      {
        name: 'files_delete',
        defaultRequiresApproval: true,
        description:
          'Delete a file or folder inside the built-in workspace. Non-empty folders require recursive=true. The workspace root cannot be deleted.',
        inputSchema: objectSchema(
          {
            path: { type: 'string', description: 'Workspace-relative file or folder path.' },
            recursive: {
              type: 'boolean',
              description: 'Delete a non-empty folder and its contents (default false).',
            },
          },
          ['path'],
        ),
      },
      {
        name: 'http_request',
        defaultRequiresApproval: true,
        description:
          'Send an HTTP request and return status, content type, retry/location headers, and a bounded response body. Only http/https URLs without embedded credentials are allowed; link-local and cloud-metadata hosts are blocked. Redirects are not followed automatically. Sensitive headers, query values, and JSON fields are masked in approval and chat history.',
        inputSchema: objectSchema(
          {
            method: {
              type: 'string',
              enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'],
              description: 'HTTP method (default GET).',
            },
            url: { type: 'string', description: 'Absolute http(s) URL.' },
            headers: {
              type: 'object',
              additionalProperties: { type: 'string' },
              description: 'Optional request headers as string values.',
            },
            body: { type: 'string', description: 'Raw text body. Cannot be combined with json.' },
            json: {
              type: 'object',
              additionalProperties: true,
              description:
                'JSON object body; serialized as application/json unless Content-Type is supplied. Cannot be combined with body.',
            },
            timeoutMs: {
              type: 'integer',
              minimum: 1_000,
              maximum: 60_000,
              description: 'Timeout in milliseconds (default 20000).',
            },
          },
          ['url'],
        ),
        redactArguments: redactHttpArguments,
      },
      {
        name: 'connectors_list',
        defaultRequiresApproval: false,
        description:
          'List API connectors with compact metadata for every capability under each connector. Optionally filter to one connectorId. Credentials are never returned.',
        inputSchema: objectSchema({
          connectorId: { type: 'string', description: 'Optional connector id to inspect.' },
        }),
      },
      {
        name: 'connectors_changes',
        defaultRequiresApproval: false,
        description:
          'List API connector write changes with verification and rollback availability. Optionally filter by connectorId and limit the result.',
        inputSchema: objectSchema({
          connectorId: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Default 10.' },
        }),
      },
      {
        name: 'connectors_create',
        defaultRequiresApproval: true,
        description:
          'Create an API connector from an OpenAPI 3.x or Swagger 2.0 document. Provide specText inline or specPath relative to the built-in workspace. For bearer/header auth provide a credential; it is redacted from approval and chat history. All capabilities start enabled; GET operations skip approval by default and other methods require approval. Approval requirements can only be changed in the local connector UI.',
        inputSchema: objectSchema(
          {
            ...connectorPropertySchema,
          },
          ['name', 'baseUrl', 'authType'],
        ),
        redactArguments: redactConnectorArguments,
      },
      {
        name: 'connectors_update',
        defaultRequiresApproval: true,
        description:
          'Update an API connector by id. Omit unchanged fields. credential is needed to replace the saved secret or when changing authentication type. Provide specText or specPath to replace the API document.',
        inputSchema: objectSchema(
          {
            id: { type: 'string' },
            ...connectorPropertySchema,
          },
          ['id'],
        ),
        redactArguments: redactConnectorArguments,
      },
      {
        name: 'connectors_set_enabled',
        defaultRequiresApproval: true,
        description:
          'Enable or disable an API connector. Disabled connectors are hidden from the Agent and their pending rollback actions become unavailable.',
        inputSchema: objectSchema(
          {
            id: { type: 'string' },
            enabled: { type: 'boolean' },
          },
          ['id', 'enabled'],
        ),
      },
      {
        name: 'connectors_set_capability_enabled',
        defaultRequiresApproval: true,
        description:
          'Enable or disable one API connector capability. All capabilities start enabled; approval requirements are configured only in the local UI and cannot be changed through this tool.',
        inputSchema: objectSchema(
          {
            connectorId: { type: 'string' },
            capabilityId: { type: 'string' },
            enabled: { type: 'boolean' },
          },
          ['connectorId', 'capabilityId', 'enabled'],
        ),
      },
      {
        name: 'skills_list',
        defaultRequiresApproval: false,
        description:
          'List skills with ids, names, titles, descriptions, enabled state, and content lengths. Skill instructions are omitted.',
        inputSchema: objectSchema({}),
      },
      {
        name: 'skills_get',
        defaultRequiresApproval: false,
        description: 'Read one skill by id, including its full instructions.',
        inputSchema: objectSchema({ id: { type: 'string' } }, ['id']),
      },
      {
        name: 'skills_create',
        defaultRequiresApproval: true,
        description:
          'Create a skill from a short stable name, title, optional description, and Markdown instruction content.',
        inputSchema: objectSchema(
          {
            name: {
              type: 'string',
              minLength: 2,
              maxLength: LIMITS.skillNameChars,
              description: 'Lowercase identifier using letters, digits, underscores, or hyphens.',
            },
            title: { type: 'string', maxLength: LIMITS.skillTitleChars },
            description: { type: 'string', maxLength: 2_000 },
            content: { type: 'string', maxLength: LIMITS.skillContentChars },
            enabled: { type: 'boolean' },
          },
          ['name', 'title', 'content'],
        ),
      },
      {
        name: 'skills_update',
        defaultRequiresApproval: true,
        description:
          'Update a skill by id. Supply at least one of title, description, content, or enabled.',
        inputSchema: objectSchema(
          {
            id: { type: 'string' },
            title: { type: 'string', maxLength: LIMITS.skillTitleChars },
            description: { type: 'string', maxLength: 2_000 },
            content: { type: 'string', maxLength: LIMITS.skillContentChars },
            enabled: { type: 'boolean' },
          },
          ['id'],
        ),
      },
      {
        name: 'skills_set_enabled',
        defaultRequiresApproval: true,
        description: 'Enable or disable one skill by id.',
        inputSchema: objectSchema(
          {
            id: { type: 'string' },
            enabled: { type: 'boolean' },
          },
          ['id', 'enabled'],
        ),
      },
      {
        name: 'skills_delete',
        defaultRequiresApproval: true,
        description: 'Delete a skill by id.',
        inputSchema: objectSchema({ id: { type: 'string' } }, ['id']),
      },
    ];
  }
}
