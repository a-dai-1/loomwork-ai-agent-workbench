import type { McpToolInfo } from '../../shared/types';
import { BUILTIN_MCP_ID, BUILTIN_MCP_NAME, BUILTIN_MCP_TOOL_PREFIX } from '../../shared/constants';

export { BUILTIN_MCP_ID, BUILTIN_MCP_NAME, BUILTIN_MCP_TOOL_PREFIX };

export interface BuiltinMcpToolDefinition extends McpToolInfo {
  /** Approval choice used until the user saves a per-tool override. */
  defaultRequiresApproval: boolean;
  /**
   * Produce a display/persistence-safe copy of validated arguments. The raw
   * arguments are still used for execution; secrets never enter chat history.
   */
  redactArguments?: (args: Record<string, unknown>) => Record<string, unknown>;
}

export interface BuiltinMcpToolCallResult {
  content: string;
  isError: boolean;
}

/** The fixed in-process tool provider behind the built-in MCP entry. */
export interface BuiltinMcpProvider {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Local folder used by file tools, exposed for UI transparency. */
  readonly workspacePath?: string;
  listTools(): BuiltinMcpToolDefinition[];
  callTool(name: string, args: Record<string, unknown>): Promise<BuiltinMcpToolCallResult>;
}
