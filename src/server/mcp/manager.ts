import { createHash, randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import {
  getDefaultEnvironment,
  StdioClientTransport,
} from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  APP_NAME,
  APP_VERSION,
  LIMITS,
  SAFE_ENV_KEY_PATTERN,
  SAFE_HEADER_NAME_PATTERN,
  SECRET_MASK,
} from '../../shared/constants';
import type { McpServerView, McpTestResult, McpToolInfo, McpTransport } from '../../shared/types';
import {
  BUILTIN_MCP_ID,
  BUILTIN_MCP_NAME,
  BUILTIN_MCP_TOOL_PREFIX,
  type BuiltinMcpProvider,
  type BuiltinMcpToolDefinition,
} from '../builtin-mcp/types';
import { AppError } from '../errors';
import { readJsonFile, writeJsonAtomic } from '../storage/json-store';
import { Mutex } from '../storage/lock';
import { safeJoin } from '../storage/paths';
import {
  errorMessage,
  isHttpUrl,
  nowIso,
  redactSecrets,
  stripTrailingSlash,
  truncateText,
} from '../utils';
import type { McpServerInput, McpServerPatch, McpTestInput } from './schemas';

export interface McpServerRecord {
  id: string;
  name: string;
  description: string;
  transport: McpTransport;
  command: string;
  args: string[];
  env: Record<string, string>;
  url: string;
  headers: Record<string, string>;
  enabled: boolean;
  autoApprove: boolean;
  createdAt: string;
  updatedAt: string;
}

interface McpFile {
  version: 1;
  servers: McpServerRecord[];
  /** Per-user overrides for built-in tools; external servers use `autoApprove`. */
  builtinToolApprovals?: Record<string, boolean>;
}

export interface McpToolMeta {
  serverId: string;
  serverName: string;
  toolName: string;
  autoApprove: boolean;
  builtin?: boolean;
  redactArguments?: (args: Record<string, unknown>) => Record<string, unknown>;
}

export interface OpenAiToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface McpToolExport {
  tools: OpenAiToolDefinition[];
  meta: Record<string, McpToolMeta>;
}

export interface McpToolCallResult {
  content: string;
  isError: boolean;
}

interface ToolIndexEntry {
  serverId: string;
  serverName: string;
  toolName: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const CONNECT_TIMEOUT_MS = 20_000;
const LIST_TOOLS_TIMEOUT_MS = 20_000;
const CALL_TOOL_TIMEOUT_MS = 60_000;
const CLOSE_TIMEOUT_MS = 3_000;
const TOOL_NAME_MAX = 64;

function sanitizeSlug(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'server';
}

function secretsOf(record: Pick<McpServerRecord, 'env' | 'headers'>): string[] {
  return [...Object.values(record.env), ...Object.values(record.headers)].filter(
    (value) => value.length >= 3,
  );
}

function sanitizeError(error: unknown, record?: Pick<McpServerRecord, 'env' | 'headers'>): string {
  const raw = redactSecrets(errorMessage(error), record ? secretsOf(record) : []);
  return truncateText(raw.replace(/\s+/g, ' ').trim() || 'Unknown MCP error', 500);
}

function maskMap(values: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) {
    result[key] = value.length > 0 ? SECRET_MASK : '';
  }
  return result;
}

function flattenText(value: string, max: number): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

async function closeClient(client: Client): Promise<void> {
  await Promise.race([
    client.close().catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, CLOSE_TIMEOUT_MS)),
  ]);
}

function contentToText(result: unknown): string {
  if (typeof result !== 'object' || result === null) return '';
  const candidate = result as {
    content?: unknown;
    structuredContent?: unknown;
  };
  const parts: string[] = [];
  if (Array.isArray(candidate.content)) {
    for (const rawItem of candidate.content) {
      if (typeof rawItem !== 'object' || rawItem === null) continue;
      const item = rawItem as Record<string, unknown>;
      if (item.type === 'text' && typeof item.text === 'string') {
        parts.push(item.text);
      } else if (item.type === 'image') {
        const mime = typeof item.mimeType === 'string' ? item.mimeType : 'image';
        parts.push(`[image omitted: ${mime}]`);
      } else if (item.type === 'audio') {
        const mime = typeof item.mimeType === 'string' ? item.mimeType : 'audio';
        parts.push(`[audio omitted: ${mime}]`);
      } else if (item.type === 'resource') {
        const resource = item.resource as Record<string, unknown> | undefined;
        if (resource && typeof resource.text === 'string') parts.push(resource.text);
        else if (resource && typeof resource.uri === 'string')
          parts.push(`[resource: ${resource.uri}]`);
      } else if (item.type === 'resource_link') {
        const uri = typeof item.uri === 'string' ? item.uri : 'unknown';
        const name = typeof item.name === 'string' ? `${item.name} ` : '';
        parts.push(`[resource link: ${name}${uri}]`);
      } else {
        try {
          parts.push(JSON.stringify(item));
        } catch {
          parts.push('[unsupported tool result item]');
        }
      }
    }
  }
  if (parts.length === 0 && candidate.structuredContent !== undefined) {
    try {
      parts.push(JSON.stringify(candidate.structuredContent));
    } catch {
      // Ignore non-serializable structured output.
    }
  }
  return parts.join('\n\n');
}

export class McpManager {
  private readonly filePath: string;
  private readonly mutex = new Mutex();
  private servers: McpServerRecord[] = [];
  private builtinToolApprovals: Record<string, boolean> = {};
  private readonly clients = new Map<string, Client>();
  private readonly serverTools = new Map<string, McpToolInfo[]>();
  private readonly serverErrors = new Map<string, string>();
  private readonly toolIndex = new Map<string, ToolIndexEntry>();
  private initPromise: Promise<void> | null = null;

  constructor(
    userRoot: string,
    private readonly builtin?: BuiltinMcpProvider,
  ) {
    this.filePath = safeJoin(userRoot, 'mcp-servers.json');
  }

  /** The fixed in-process MCP entry. It is never persisted or editable. */
  builtinView(): McpServerView | null {
    if (!this.builtin) return null;
    return {
      id: BUILTIN_MCP_ID,
      name: BUILTIN_MCP_NAME,
      description: this.builtin.description,
      transport: 'builtin',
      command: '',
      args: [],
      env: {},
      url: '',
      headers: {},
      enabled: true,
      autoApprove: false,
      connected: true,
      error: null,
      tools: this.builtin.listTools().map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        requiresApproval: this.requiresBuiltinToolApproval(tool),
      })),
      builtin: true,
      ...(this.builtin.workspacePath ? { localPath: this.builtin.workspacePath } : {}),
      createdAt: '1970-01-01T00:00:00.000Z',
      updatedAt: '1970-01-01T00:00:00.000Z',
    };
  }

  private async ensureInitialized(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.initialize().catch((error) => {
        this.initPromise = null;
        throw error;
      });
    }
    await this.initPromise;
  }

  private async initialize(): Promise<void> {
    const file = await readJsonFile<McpFile>(this.filePath, () => ({ version: 1, servers: [] }));
    this.servers = Array.isArray(file.servers) ? file.servers : [];
    const builtinTools = new Set(this.builtin?.listTools().map((tool) => tool.name) ?? []);
    const approvals: Record<string, boolean> = {};
    if (
      file.builtinToolApprovals &&
      typeof file.builtinToolApprovals === 'object' &&
      !Array.isArray(file.builtinToolApprovals)
    ) {
      for (const [name, value] of Object.entries(file.builtinToolApprovals)) {
        if (builtinTools.has(name) && typeof value === 'boolean') approvals[name] = value;
      }
    }
    this.builtinToolApprovals = approvals;
    this.rebuildToolIndex();
    await Promise.allSettled(
      this.servers.filter((server) => server.enabled).map((server) => this.connectServer(server)),
    );
  }

  async list(): Promise<McpServerView[]> {
    await this.ensureInitialized();
    return this.servers.map((server) => this.toView(server));
  }

  private requiresBuiltinToolApproval(tool: BuiltinMcpToolDefinition): boolean {
    return this.builtinToolApprovals[tool.name] ?? tool.defaultRequiresApproval;
  }

  /** Persist one built-in tool's approval choice without making the server editable. */
  async setBuiltinToolApproval(
    toolName: string,
    requiresApproval: boolean,
  ): Promise<McpServerView> {
    await this.ensureInitialized();
    return this.mutex.run(async () => {
      const tool = this.builtin?.listTools().find((item) => item.name === toolName);
      if (!tool) throw new AppError('MCP_NOT_FOUND', 404, 'Built-in MCP tool not found.');
      this.builtinToolApprovals = { ...this.builtinToolApprovals, [toolName]: requiresApproval };
      await this.persist();
      const view = this.builtinView();
      if (!view) throw new AppError('MCP_NOT_FOUND', 404, 'Built-in MCP tool not found.');
      return view;
    });
  }

  private toView(server: McpServerRecord): McpServerView {
    return {
      id: server.id,
      name: server.name,
      description: server.description,
      transport: server.transport,
      command: server.command,
      args: [...server.args],
      env: maskMap(server.env),
      url: server.url,
      headers: maskMap(server.headers),
      enabled: server.enabled,
      autoApprove: server.autoApprove,
      connected: this.clients.has(server.id),
      error: this.serverErrors.get(server.id) ?? null,
      tools: (this.serverTools.get(server.id) ?? []).map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      })),
      createdAt: server.createdAt,
      updatedAt: server.updatedAt,
    };
  }

  private normalizeMap(
    label: 'env' | 'headers',
    input: Record<string, string> | undefined,
    existing: Record<string, string> | undefined,
    limit: number,
    keyPattern: RegExp,
  ): Record<string, string> {
    if (input === undefined) return { ...(existing ?? {}) };
    const entries = Object.entries(input);
    if (entries.length > limit) {
      throw new AppError('VALIDATION_ERROR', 400, `Too many ${label} entries.`);
    }
    const result: Record<string, string> = {};
    for (const [rawKey, rawValue] of entries) {
      const key = rawKey.trim();
      if (!keyPattern.test(key)) {
        throw new AppError('VALIDATION_ERROR', 400, `Invalid ${label} key.`);
      }
      if (rawValue === SECRET_MASK) {
        const previous = existing?.[key];
        if (previous === undefined) {
          throw new AppError(
            'VALIDATION_ERROR',
            400,
            `A masked ${label} value cannot be used for a new key.`,
          );
        }
        result[key] = previous;
        continue;
      }
      if (label === 'headers' && /[\r\n]/.test(rawValue)) {
        throw new AppError('VALIDATION_ERROR', 400, 'Header values must not contain new lines.');
      }
      result[key] = rawValue;
    }
    return result;
  }

  private normalizeInput(
    input: McpServerInput,
    existing?: McpServerRecord,
  ): Omit<McpServerRecord, 'id' | 'createdAt' | 'updatedAt'> {
    const name = input.name.trim();
    const normalizedName = name.toLocaleLowerCase();
    if (this.builtin && normalizedName === BUILTIN_MCP_NAME.toLocaleLowerCase()) {
      throw new AppError('MCP_NAME_TAKEN', 409, 'This MCP server name is reserved.');
    }
    if (
      this.servers.some(
        (server) =>
          server.id !== existing?.id && server.name.trim().toLocaleLowerCase() === normalizedName,
      )
    ) {
      throw new AppError('MCP_NAME_TAKEN', 409, 'An MCP server with this name already exists.');
    }

    const enabled = input.enabled ?? existing?.enabled ?? true;
    const autoApprove = input.autoApprove ?? existing?.autoApprove ?? false;
    const description = flattenText(
      input.description ?? existing?.description ?? '',
      LIMITS.mcpDescriptionChars,
    );

    if (input.transport === 'stdio') {
      const command = (input.command ?? '').trim();
      if (!command) throw new AppError('VALIDATION_ERROR', 400, 'Command is required for stdio.');
      const args = (input.args ?? []).map((arg) => arg.trim()).filter(Boolean);
      if (args.length > LIMITS.mcpArgs) {
        throw new AppError('VALIDATION_ERROR', 400, 'Too many command arguments.');
      }
      return {
        name,
        description,
        transport: 'stdio',
        command,
        args,
        env: this.normalizeMap(
          'env',
          input.env,
          existing?.env,
          LIMITS.mcpEnvEntries,
          SAFE_ENV_KEY_PATTERN,
        ),
        url: '',
        headers: {},
        enabled,
        autoApprove,
      };
    }

    const url = stripTrailingSlash((input.url ?? '').trim());
    if (!url || !isHttpUrl(url)) {
      throw new AppError('VALIDATION_ERROR', 400, 'A valid http(s) URL is required.');
    }
    return {
      name,
      description,
      transport: input.transport,
      command: '',
      args: [],
      env: {},
      url,
      headers: this.normalizeMap(
        'headers',
        input.headers,
        existing?.headers,
        LIMITS.mcpHeaderEntries,
        SAFE_HEADER_NAME_PATTERN,
      ),
      enabled,
      autoApprove,
    };
  }

  async save(id: string | null, input: McpServerInput): Promise<McpServerView> {
    await this.ensureInitialized();
    return this.mutex.run(async () => {
      const existing = id ? this.servers.find((server) => server.id === id) : undefined;
      if (id && !existing) throw new AppError('MCP_NOT_FOUND', 404, 'MCP server not found.');
      const normalized = this.normalizeInput(input, existing);
      const now = nowIso();
      const record: McpServerRecord = existing
        ? { ...existing, ...normalized, updatedAt: now }
        : {
            ...normalized,
            id: randomUUID(),
            createdAt: now,
            updatedAt: now,
          };

      if (existing) {
        const index = this.servers.findIndex((server) => server.id === existing.id);
        this.servers[index] = record;
      } else {
        this.servers.push(record);
      }
      await this.persist();
      if (record.enabled) await this.connectServer(record);
      else await this.disconnectServer(record.id);
      return this.toView(record);
    });
  }

  async patch(id: string, patch: McpServerPatch): Promise<McpServerView> {
    await this.ensureInitialized();
    return this.mutex.run(async () => {
      const index = this.servers.findIndex((server) => server.id === id);
      if (index < 0) throw new AppError('MCP_NOT_FOUND', 404, 'MCP server not found.');
      const existing = this.servers[index];
      const updated: McpServerRecord = {
        ...existing,
        enabled: patch.enabled ?? existing.enabled,
        autoApprove: patch.autoApprove ?? existing.autoApprove,
        updatedAt: nowIso(),
      };
      this.servers[index] = updated;
      await this.persist();
      if ((patch.enabled !== undefined && patch.enabled !== existing.enabled) || !updated.enabled) {
        if (updated.enabled) await this.connectServer(updated);
        else await this.disconnectServer(updated.id);
      } else {
        this.rebuildToolIndex();
      }
      return this.toView(updated);
    });
  }

  async reconnect(id: string): Promise<McpServerView> {
    await this.ensureInitialized();
    return this.mutex.run(async () => {
      const server = this.servers.find((item) => item.id === id);
      if (!server) throw new AppError('MCP_NOT_FOUND', 404, 'MCP server not found.');
      if (!server.enabled) {
        throw new AppError(
          'MCP_SERVER_DISABLED',
          409,
          'Enable the MCP server before reconnecting.',
        );
      }
      await this.connectServer(server);
      return this.toView(server);
    });
  }

  async remove(id: string): Promise<void> {
    await this.ensureInitialized();
    await this.mutex.run(async () => {
      const existing = this.servers.find((server) => server.id === id);
      if (!existing) throw new AppError('MCP_NOT_FOUND', 404, 'MCP server not found.');
      await this.disconnectServer(id);
      this.servers = this.servers.filter((server) => server.id !== id);
      this.serverErrors.delete(id);
      await this.persist();
      this.rebuildToolIndex();
    });
  }

  async test(input: McpTestInput): Promise<McpTestResult> {
    await this.ensureInitialized();
    let existing: McpServerRecord | undefined;
    if (input.id) {
      existing = this.servers.find((server) => server.id === input.id);
      if (!existing) throw new AppError('MCP_NOT_FOUND', 404, 'MCP server not found.');
    }
    const normalized = this.normalizeInput(input, existing);
    const temporary: McpServerRecord = {
      ...normalized,
      id: input.id ?? 'test',
      createdAt: '',
      updatedAt: '',
    };
    const client = this.createClient();
    let stderrTail = '';
    try {
      const transport = this.createTransport(temporary, (chunk) => {
        stderrTail = (stderrTail + chunk).slice(-2_000);
      });
      await client.connect(transport, { timeout: CONNECT_TIMEOUT_MS });
      const tools = await this.listAllTools(client);
      return { connected: true, tools };
    } catch (error) {
      const detail = sanitizeError(error, temporary);
      return {
        connected: false,
        tools: [],
        error: stderrTail
          ? truncateText(
              redactSecrets(
                `${detail} (${stderrTail.replace(/\s+/g, ' ').trim()})`,
                secretsOf(temporary),
              ),
              500,
            )
          : detail,
      };
    } finally {
      await closeClient(client);
    }
  }

  async exportTools(): Promise<McpToolExport> {
    await this.ensureInitialized();
    const tools: OpenAiToolDefinition[] = [];
    const meta: Record<string, McpToolMeta> = {};
    for (const [name, entry] of this.toolIndex) {
      const server = this.servers.find((item) => item.id === entry.serverId);
      if (!server || !server.enabled || !this.clients.has(server.id)) continue;
      tools.push({
        type: 'function',
        function: {
          name,
          description: truncateText(
            entry.description || `MCP tool ${entry.serverName}/${entry.toolName}`,
            1_000,
          ),
          parameters: entry.inputSchema,
        },
      });
      meta[name] = {
        serverId: entry.serverId,
        serverName: entry.serverName,
        toolName: entry.toolName,
        autoApprove: server.autoApprove,
      };
    }
    if (this.builtin) {
      for (const tool of this.builtin.listTools()) {
        const name = `${BUILTIN_MCP_TOOL_PREFIX}${tool.name}`.slice(0, TOOL_NAME_MAX);
        tools.push({
          type: 'function',
          function: {
            name,
            description: truncateText(tool.description || `Built-in MCP tool ${tool.name}`, 1_000),
            parameters: tool.inputSchema,
          },
        });
        meta[name] = {
          serverId: BUILTIN_MCP_ID,
          serverName: BUILTIN_MCP_NAME,
          toolName: tool.name,
          autoApprove: !this.requiresBuiltinToolApproval(tool),
          builtin: true,
          ...(tool.redactArguments ? { redactArguments: tool.redactArguments } : {}),
        };
      }
    }
    return { tools, meta };
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolCallResult> {
    await this.ensureInitialized();
    if (name.startsWith(BUILTIN_MCP_TOOL_PREFIX)) {
      if (!this.builtin) throw new Error('The built-in MCP server is not available.');
      const toolName = name.slice(BUILTIN_MCP_TOOL_PREFIX.length);
      if (!this.builtin.listTools().some((tool) => tool.name === toolName)) {
        throw new Error(`Unknown built-in MCP tool: ${toolName}`);
      }
      return this.builtin.callTool(toolName, args);
    }
    const entry = this.toolIndex.get(name);
    if (!entry) throw new Error(`Unknown MCP tool: ${name}`);
    const server = this.servers.find((item) => item.id === entry.serverId);
    if (!server) throw new Error('The MCP server for this tool no longer exists.');
    if (!server.enabled) throw new Error(`MCP server "${server.name}" is disabled.`);

    let client = this.clients.get(server.id);
    if (!client) {
      await this.connectServer(server);
      client = this.clients.get(server.id);
    }
    if (!client) {
      throw new Error(
        `MCP server "${server.name}" is not connected: ${this.serverErrors.get(server.id) ?? 'unknown error'}`,
      );
    }
    let result: Awaited<ReturnType<Client['callTool']>>;
    try {
      result = await client.callTool({ name: entry.toolName, arguments: args }, undefined, {
        timeout: CALL_TOOL_TIMEOUT_MS,
      });
    } catch (error) {
      // SDK/transport errors can echo request context; redact configured secrets
      // before the message reaches the model, UI, or logs.
      throw new Error(sanitizeError(error, server));
    }
    const content = contentToText(result);
    return {
      content: content || '(The tool returned no content.)',
      isError: Boolean((result as { isError?: unknown }).isError),
    };
  }

  async shutdown(): Promise<void> {
    const ids = [...this.clients.keys()];
    await Promise.allSettled(
      ids.map(async (id) => {
        const client = this.clients.get(id);
        this.clients.delete(id);
        if (client) await closeClient(client);
      }),
    );
    this.serverTools.clear();
    this.toolIndex.clear();
  }

  private async persist(): Promise<void> {
    await writeJsonAtomic(this.filePath, {
      version: 1,
      servers: this.servers,
      builtinToolApprovals: this.builtinToolApprovals,
    } satisfies McpFile);
  }

  private createClient(): Client {
    return new Client({ name: APP_NAME, version: APP_VERSION }, { capabilities: {} });
  }

  private createTransport(
    server: McpServerRecord,
    onStderr?: (chunk: string) => void,
  ): StdioClientTransport | SSEClientTransport | StreamableHTTPClientTransport {
    if (server.transport === 'stdio') {
      const transport = new StdioClientTransport({
        command: server.command,
        args: server.args,
        env: { ...getDefaultEnvironment(), ...server.env },
        stderr: 'pipe',
      });
      transport.stderr?.on('data', (chunk: Buffer | string) => {
        onStderr?.(String(chunk));
      });
      return transport;
    }
    const url = new URL(server.url);
    const options =
      Object.keys(server.headers).length > 0
        ? { requestInit: { headers: server.headers } }
        : undefined;
    return server.transport === 'sse'
      ? new SSEClientTransport(url, options)
      : new StreamableHTTPClientTransport(url, options);
  }

  private async listAllTools(client: Client): Promise<McpToolInfo[]> {
    const tools: McpToolInfo[] = [];
    let cursor: string | undefined;
    do {
      const result = await client.listTools(cursor ? { cursor } : undefined, {
        timeout: LIST_TOOLS_TIMEOUT_MS,
      });
      for (const tool of result.tools) {
        const schema =
          typeof tool.inputSchema === 'object' && tool.inputSchema !== null
            ? (tool.inputSchema as Record<string, unknown>)
            : { type: 'object', properties: {} };
        tools.push({
          name: tool.name,
          description: tool.description ?? '',
          inputSchema: schema,
        });
        if (tools.length >= LIMITS.mcpToolsPerServer) break;
      }
      cursor = result.nextCursor;
    } while (cursor && tools.length < LIMITS.mcpToolsPerServer);
    return tools;
  }

  private async connectServer(server: McpServerRecord): Promise<void> {
    await this.disconnectServer(server.id);
    this.serverErrors.delete(server.id);
    const client = this.createClient();
    let stderrTail = '';
    try {
      const transport = this.createTransport(server, (chunk) => {
        stderrTail = (stderrTail + chunk).slice(-2_000);
      });
      await client.connect(transport, { timeout: CONNECT_TIMEOUT_MS });
      const tools = await this.listAllTools(client);
      this.clients.set(server.id, client);
      this.serverTools.set(server.id, tools);
      console.info(`[mcp] Connected server "${server.name}" with ${tools.length} tool(s).`);
    } catch (error) {
      const detail = sanitizeError(error, server);
      this.serverErrors.set(
        server.id,
        stderrTail
          ? truncateText(
              redactSecrets(
                `${detail} (${stderrTail.replace(/\s+/g, ' ').trim()})`,
                secretsOf(server),
              ),
              500,
            )
          : detail,
      );
      console.warn(`[mcp] Failed to connect server "${server.name}": ${detail}`);
      await closeClient(client);
    } finally {
      this.rebuildToolIndex();
    }
  }

  private async disconnectServer(id: string): Promise<void> {
    const client = this.clients.get(id);
    this.clients.delete(id);
    this.serverTools.delete(id);
    this.rebuildToolIndex();
    if (client) await closeClient(client);
  }

  private rebuildToolIndex(): void {
    this.toolIndex.clear();
    for (const server of this.servers) {
      const tools = this.serverTools.get(server.id);
      if (!tools) continue;
      const hash = createHash('sha1').update(server.id).digest('hex').slice(0, 6);
      const prefix = `mcp__${sanitizeSlug(server.name).slice(0, 18)}_${hash}__`;
      for (const tool of tools) {
        const toolPart = tool.name.replace(/[^A-Za-z0-9_-]/g, '_') || 'tool';
        const baseName = `${prefix}${toolPart}`.slice(0, TOOL_NAME_MAX);
        let fullName = baseName;
        let suffix = 2;
        while (this.toolIndex.has(fullName)) {
          const tail = `_${suffix++}`;
          fullName = `${baseName.slice(0, TOOL_NAME_MAX - tail.length)}${tail}`;
        }
        const schema =
          tool.inputSchema && typeof tool.inputSchema === 'object'
            ? tool.inputSchema
            : { type: 'object', properties: {} };
        this.toolIndex.set(fullName, {
          serverId: server.id,
          serverName: server.name,
          toolName: tool.name,
          description: tool.description,
          inputSchema: schema,
        });
      }
    }
  }
}
