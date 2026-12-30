import type { ConnectorActionPreview } from './connectors';

export type Locale = 'zh-CN' | 'en-US';
export type AuthProvider = 'github' | 'google' | 'demo';

export interface PublicUser {
  id: string;
  provider: AuthProvider;
  login: string;
  name: string;
  avatarUrl: string | null;
}

export interface DemoProfile {
  key: string;
  login: string;
  name: string;
}

export interface AuthConfig {
  githubEnabled: boolean;
  googleEnabled: boolean;
  demoEnabled: boolean;
  demoProfiles: DemoProfile[];
}

export interface DeviceFlowStart {
  flowId: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

export type DeviceFlowPollResult =
  | { status: 'pending' }
  | { status: 'slow_down'; interval: number }
  | { status: 'expired' }
  | { status: 'denied' }
  | { status: 'authenticated'; user: PublicUser; authConfig: AuthConfig };

export interface GoogleLoginStart {
  flowId: string;
  authUrl: string;
  expiresIn: number;
  interval: number;
  /** How long the original page waits for the system-browser authorization. */
  waitTimeoutMs: number;
}

export type GoogleLoginPollResult =
  | { status: 'pending' }
  | { status: 'denied' }
  | { status: 'expired' }
  | { status: 'error' }
  | { status: 'authenticated'; user: PublicUser; authConfig: AuthConfig };

export interface ModelProviderView {
  id: string;
  name: string;
  baseUrl: string;
  models: string[];
  defaultModel: string;
  hasApiKey: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProvidersState {
  providers: ModelProviderView[];
  activeProviderId: string | null;
  activeModel: string | null;
}

export interface ModelTestResult {
  ok: boolean;
  latencyMs?: number;
  detail?: string;
}

export type McpTransport = 'stdio' | 'streamable-http' | 'sse' | 'builtin';

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** For built-in tools: the current per-user approval choice. */
  requiresApproval?: boolean;
}

export interface McpServerView {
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
  connected: boolean;
  error: string | null;
  tools: McpToolInfo[];
  /** True for the fixed in-process server that cannot be edited, disabled, or removed. */
  builtin?: boolean;
  /** Local folder available to the built-in file tools, when applicable. */
  localPath?: string;
  createdAt: string;
  updatedAt: string;
}

export interface McpTestResult {
  connected: boolean;
  tools: McpToolInfo[];
  error?: string;
}

export interface Skill {
  id: string;
  name: string;
  title: string;
  description: string;
  content: string;
  enabled: boolean;
  source: 'builtin' | 'custom';
  createdAt: string;
  updatedAt: string;
}

export type ToolCallStatus =
  'running' | 'pending_approval' | 'approved' | 'denied' | 'completed' | 'error';

export interface ToolCallView {
  id: string;
  name: string;
  serverName: string | null;
  toolName: string;
  arguments: unknown;
  status: ToolCallStatus;
  resultPreview?: string;
  error?: string;
  durationMs?: number;
  preview?: ConnectorActionPreview;
}

export interface AssistantStep {
  kind: 'assistant' | 'tool';
  content?: string | null;
  toolCalls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  toolCallId?: string;
  name?: string;
  isError?: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  thinking?: string;
  toolCalls?: ToolCallView[];
  steps?: AssistantStep[];
  aborted?: boolean;
  limitReached?: boolean;
  model?: string;
}

export type ReasoningEffort = 'low' | 'medium' | 'high';

export interface ReasoningSettings {
  enabled: boolean;
  effort: ReasoningEffort;
}

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export interface ConversationDetail {
  conversation: ConversationSummary;
  messages: ChatMessage[];
}

export type ChatStreamEvent =
  | {
      type: 'run_started';
      runId: string;
      conversationId: string;
      userMessage: ChatMessage;
    }
  | { type: 'conversation_updated'; conversation: ConversationSummary }
  | { type: 'thinking_delta'; delta: string }
  | { type: 'text_delta'; delta: string }
  | { type: 'tool_call'; toolCall: ToolCallView }
  | { type: 'approval_required'; approvalId: string; toolCall: ToolCallView }
  | {
      type: 'tool_result';
      toolCallId: string;
      status: Extract<ToolCallStatus, 'completed' | 'denied' | 'error'>;
      resultPreview?: string;
      durationMs: number;
    }
  | { type: 'done'; message: ChatMessage; conversation: ConversationSummary }
  | { type: 'cancelled'; conversation: ConversationSummary }
  | { type: 'error'; code: string; message: string };

export interface KnowledgeStatus {
  status: 'planned';
  available: false;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
  };
}
