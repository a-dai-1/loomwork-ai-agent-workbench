import { randomUUID } from 'node:crypto';
import { LIMITS } from '../../shared/constants';
import type {
  AssistantStep,
  ChatMessage,
  ChatStreamEvent,
  ConversationSummary,
  ReasoningSettings,
  Skill,
  ToolCallView,
} from '../../shared/types';
import { AppError } from '../errors';
import type {
  ConnectorActor,
  ConnectorService,
  ConnectorToolExport,
  PreparedConnectorAction,
} from '../connectors/service';
import type { McpManager, McpToolExport } from '../mcp/manager';
import type { ProviderStore } from '../providers/store';
import type { SkillStore } from '../skills/store';
import { errorMessage, nowIso, truncateText } from '../utils';
import { ConversationStore, deriveConversationTitle } from './conversations';
import {
  streamCompletion,
  type OpenAiMessage,
  type OpenAiToolCall,
  type OpenAiToolDefinition,
} from './openai';
import { buildSystemPrompt } from './prompt-policy';

export const LOAD_SKILL_TOOL_NAME = 'load_skill';

const LOAD_SKILL_TOOL: OpenAiToolDefinition = {
  type: 'function',
  function: {
    name: LOAD_SKILL_TOOL_NAME,
    description:
      'Load the full instructions for an available skill. Call this before applying a skill to the task.',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Exact skill name from the available skills list.',
        },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
};

const LENGTH_CONTINUATION_PROMPT =
  'Your previous reply was cut off by the model output length limit. Continue exactly where it stopped, without repeating content already provided.';

/**
 * Bound a tool result while telling the model that more data exists. The full
 * result can be retrieved through the tool's own pagination or filters; a
 * silent ellipsis would otherwise look like the end of the data.
 */
function truncateToolContent(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  const prefix = '\n\n[Tool result truncated: ';
  const suffix =
    ' characters total; only the beginning is included. Request a narrower range, paginate the result, or add filters to retrieve the rest.]';
  const overhead = prefix.length + suffix.length + String(value.length).length;
  const keep = Math.max(0, maxChars - overhead);
  return `${value.slice(0, keep)}${prefix}${value.length}${suffix}`;
}

function appendAssistantText(steps: AssistantStep[], content: string): void {
  const last = steps.at(-1);
  if (last?.kind === 'assistant' && !last.toolCalls?.length && typeof last.content === 'string') {
    last.content += content;
    return;
  }
  steps.push({ kind: 'assistant', content });
}

export interface AgentRunInput {
  conversationId?: string;
  message: string;
  reasoning: ReasoningSettings;
  runId: string;
  signal: AbortSignal;
  emit: (event: ChatStreamEvent) => void;
  requestApproval: (toolCall: ToolCallView) => Promise<boolean>;
  onConversation: (conversationId: string) => void;
  actor: ConnectorActor;
}

export interface AgentRunOutcome {
  message: ChatMessage | null;
  conversation: ConversationSummary;
  aborted: boolean;
}

function parseToolArguments(
  raw: string,
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const text = raw.trim();
  if (!text) return { ok: true, value: {} };
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ok: false, error: 'Tool arguments must be a JSON object.' };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, error: 'Tool arguments are not valid JSON.' };
  }
}

function messageToOpenAi(message: ChatMessage): OpenAiMessage[] {
  if (message.role === 'user') return [{ role: 'user', content: message.content }];

  const output: OpenAiMessage[] = [];
  if (message.steps && message.steps.length > 0) {
    for (const step of message.steps) {
      if (step.kind === 'assistant') {
        if (step.toolCalls && step.toolCalls.length > 0) {
          output.push({
            role: 'assistant',
            content: step.content ?? null,
            tool_calls: step.toolCalls.map((call) => ({
              id: call.id,
              type: 'function',
              function: { ...call.function },
            })),
          });
        } else if (step.content?.trim()) {
          output.push({ role: 'assistant', content: step.content });
        }
      } else if (step.kind === 'tool' && step.toolCallId) {
        output.push({
          role: 'tool',
          tool_call_id: step.toolCallId,
          content: step.content ?? '',
        });
      }
    }
  }
  if (output.length === 0 && message.content.trim()) {
    output.push({ role: 'assistant', content: message.content });
  }
  return output;
}

function completeMissingToolSteps(steps: AssistantStep[]): void {
  const answered = new Set<string>();
  for (const step of steps) {
    if (step.kind === 'tool' && step.toolCallId) answered.add(step.toolCallId);
  }
  const placeholders: AssistantStep[] = [];
  for (const step of steps) {
    if (step.kind !== 'assistant' || !step.toolCalls) continue;
    for (const call of step.toolCalls) {
      if (answered.has(call.id)) continue;
      answered.add(call.id);
      placeholders.push({
        kind: 'tool',
        toolCallId: call.id,
        name: call.function.name,
        content: 'The tool call was cancelled before it returned a result.',
        isError: true,
      });
    }
  }
  steps.push(...placeholders);
}

export class AgentService {
  constructor(
    private readonly providers: ProviderStore,
    private readonly mcp: McpManager,
    private readonly skills: SkillStore,
    private readonly conversations: ConversationStore,
    private readonly connectors: ConnectorService,
  ) {}

  async run(input: AgentRunInput): Promise<AgentRunOutcome> {
    const { message, signal, emit, requestApproval } = input;
    const active = await this.providers.getActive();
    if (!active) {
      throw new AppError('MODEL_NOT_CONFIGURED', 400, 'No model provider is configured.');
    }
    const enabledSkills: Skill[] = (await this.skills.list()).filter((skill) => skill.enabled);
    const mcpExport: McpToolExport = await this.mcp.exportTools();
    const connectorExport: ConnectorToolExport = await this.connectors.exportTools();

    let conversation: ConversationSummary;
    if (input.conversationId) {
      conversation = await this.conversations.getSummary(input.conversationId);
    } else {
      conversation = await this.conversations.create(deriveConversationTitle(message));
    }
    input.onConversation(conversation.id);

    const userMessage: ChatMessage = {
      id: randomUUID(),
      role: 'user',
      content: message,
      createdAt: nowIso(),
    };
    conversation = await this.conversations.appendMessages(conversation.id, [userMessage]);
    emit({
      type: 'run_started',
      runId: input.runId,
      conversationId: conversation.id,
      userMessage,
    });
    emit({ type: 'conversation_updated', conversation });

    const detail = await this.conversations.getDetail(conversation.id);
    const previous = detail.messages
      .filter((item) => item.id !== userMessage.id)
      .slice(-LIMITS.contextMessages);
    while (previous.length > 0 && previous[0].role !== 'user') previous.shift();

    const tools: OpenAiToolDefinition[] = [];
    if (enabledSkills.length > 0) tools.push(LOAD_SKILL_TOOL);
    tools.push(...mcpExport.tools);
    tools.push(...connectorExport.tools);

    const systemPrompt = buildSystemPrompt({
      skills: enabledSkills,
      hasMcpTools: mcpExport.tools.length > 0 || connectorExport.tools.length > 0,
    });
    const messages: OpenAiMessage[] = [
      { role: 'system', content: systemPrompt },
      ...previous.flatMap(messageToOpenAi),
      { role: 'user', content: message },
    ];

    const steps: AssistantStep[] = [];
    const toolViews: ToolCallView[] = [];
    let finalContent = '';
    let fullThinking = '';
    let currentText = '';
    let completed = false;
    let aborted = false;
    let limitReached = false;

    const updateToolView = (id: string, patch: Partial<ToolCallView>): ToolCallView | null => {
      const index = toolViews.findIndex((view) => view.id === id);
      if (index < 0) return null;
      toolViews[index] = { ...toolViews[index], ...patch };
      return toolViews[index];
    };

    outer: for (let iteration = 0; iteration < LIMITS.agentIterations; iteration += 1) {
      if (signal.aborted) {
        aborted = true;
        currentText = '';
        break;
      }
      currentText = '';

      let result;
      try {
        result = await streamCompletion({
          baseUrl: active.provider.baseUrl,
          apiKey: active.provider.apiKey,
          model: active.model,
          messages,
          tools: tools.length > 0 ? tools : undefined,
          reasoningEffort: input.reasoning.enabled ? input.reasoning.effort : undefined,
          signal,
          onThinking: (delta) => {
            fullThinking += delta;
            emit({ type: 'thinking_delta', delta });
          },
          onContent: (delta) => {
            currentText += delta;
            emit({ type: 'text_delta', delta });
          },
        });
      } catch (error) {
        if (signal.aborted) {
          aborted = true;
          finalContent += currentText;
          if (currentText) appendAssistantText(steps, currentText);
          break;
        }
        throw error;
      }

      if (signal.aborted) {
        aborted = true;
        finalContent += currentText;
        if (currentText) appendAssistantText(steps, currentText);
        break;
      }

      const assistantToolCalls = result.toolCalls;
      if (assistantToolCalls.length === 0) {
        if (result.content) {
          appendAssistantText(steps, result.content);
          finalContent += result.content;
        }
        if (result.finishReason === 'length' && result.content) {
          messages.push({ role: 'assistant', content: result.content });
          messages.push({ role: 'user', content: LENGTH_CONTINUATION_PROMPT });
          continue;
        }
        completed = true;
        break;
      }

      const recordedToolCalls = assistantToolCalls.map((call) => {
        const meta = mcpExport.meta[call.function.name];
        if (!meta?.redactArguments) {
          return { ...call, function: { ...call.function } };
        }
        const parsed = parseToolArguments(call.function.arguments);
        if (!parsed.ok) return { ...call, function: { ...call.function } };
        return {
          ...call,
          function: {
            ...call.function,
            arguments: JSON.stringify(meta.redactArguments(parsed.value)),
          },
        };
      });

      steps.push({
        kind: 'assistant',
        content: result.content || null,
        toolCalls: recordedToolCalls.map((call) => ({
          id: call.id,
          type: 'function' as const,
          function: { ...call.function },
        })),
      });
      messages.push({
        role: 'assistant',
        content: result.content || null,
        tool_calls: recordedToolCalls,
      });

      for (const call of assistantToolCalls) {
        if (signal.aborted) {
          aborted = true;
          currentText = '';
          break outer;
        }
        try {
          await this.executeToolCall({
            call,
            enabledSkills,
            mcpExport,
            connectorExport,
            actor: input.actor,
            toolViews,
            steps,
            messages,
            emit,
            requestApproval,
            updateToolView,
            signal,
          });
        } catch (error) {
          if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
            aborted = true;
            currentText = '';
            break outer;
          }
          throw error;
        }
      }
      currentText = '';
    }

    if (!completed && !aborted) limitReached = true;

    if (aborted || limitReached) {
      for (const view of toolViews) {
        if (
          view.status === 'running' ||
          view.status === 'pending_approval' ||
          view.status === 'approved'
        ) {
          updateToolView(view.id, { status: 'error' });
        }
      }
      completeMissingToolSteps(steps);
    }

    if (aborted) {
      const hasPartial =
        Boolean(finalContent) || Boolean(fullThinking) || steps.length > 0 || toolViews.length > 0;
      if (!hasPartial) {
        return { message: null, conversation, aborted: true };
      }
    }

    const assistantMessage: ChatMessage = {
      id: randomUUID(),
      role: 'assistant',
      content: finalContent,
      createdAt: nowIso(),
      model: active.model,
    };
    if (fullThinking) assistantMessage.thinking = fullThinking;
    if (toolViews.length > 0) assistantMessage.toolCalls = toolViews.map((view) => ({ ...view }));
    if (steps.length > 0) assistantMessage.steps = steps;
    if (aborted) assistantMessage.aborted = true;
    if (limitReached) assistantMessage.limitReached = true;

    conversation = await this.conversations.appendMessages(conversation.id, [assistantMessage]);
    return { message: assistantMessage, conversation, aborted };
  }

  private async executeToolCall(context: {
    call: OpenAiToolCall;
    enabledSkills: Skill[];
    mcpExport: McpToolExport;
    connectorExport: ConnectorToolExport;
    actor: ConnectorActor;
    toolViews: ToolCallView[];
    steps: AssistantStep[];
    messages: OpenAiMessage[];
    emit: (event: ChatStreamEvent) => void;
    requestApproval: (toolCall: ToolCallView) => Promise<boolean>;
    updateToolView: (id: string, patch: Partial<ToolCallView>) => ToolCallView | null;
    signal: AbortSignal;
  }): Promise<void> {
    const {
      call,
      enabledSkills,
      mcpExport,
      connectorExport,
      actor,
      toolViews,
      steps,
      messages,
      emit,
      requestApproval,
    } = context;
    const exposedName = call.function.name;
    const meta = mcpExport.meta[exposedName];
    const connectorMeta = connectorExport.meta[exposedName];
    const isSkillTool = exposedName === LOAD_SKILL_TOOL_NAME;
    const parsedArguments = parseToolArguments(call.function.arguments);
    const displayArguments = parsedArguments.ok
      ? meta?.redactArguments
        ? meta.redactArguments(parsedArguments.value)
        : parsedArguments.value
      : call.function.arguments;
    const serverName = meta?.serverName ?? connectorMeta?.connectorName ?? null;
    const toolName = meta?.toolName ?? connectorMeta?.capabilityTitle ?? exposedName;

    const pushToolResult = (
      view: ToolCallView,
      status: Extract<ToolCallView['status'], 'completed' | 'denied' | 'error'>,
      modelContent: string,
      options: { preview?: string; error?: string; durationMs: number },
    ): void => {
      context.updateToolView(view.id, {
        status,
        resultPreview: options.preview,
        error: options.error,
        durationMs: options.durationMs,
      });
      emit({
        type: 'tool_result',
        toolCallId: view.id,
        status,
        ...(options.preview !== undefined ? { resultPreview: options.preview } : {}),
        durationMs: options.durationMs,
      });
      steps.push({
        kind: 'tool',
        toolCallId: view.id,
        name: exposedName,
        content: modelContent,
        isError: status !== 'completed',
      });
      messages.push({ role: 'tool', tool_call_id: view.id, content: modelContent });
    };

    const view: ToolCallView = {
      id: call.id,
      name: exposedName,
      serverName,
      toolName,
      arguments: displayArguments,
      status: isSkillTool
        ? 'running'
        : connectorMeta
          ? connectorMeta.requiresApproval
            ? 'pending_approval'
            : 'running'
          : meta?.autoApprove
            ? 'running'
            : 'pending_approval',
    };
    const existingIndex = toolViews.findIndex((item) => item.id === view.id);
    if (existingIndex >= 0) toolViews[existingIndex] = view;
    else toolViews.push(view);
    emit({ type: 'tool_call', toolCall: { ...view } });

    if (!isSkillTool && !meta && !connectorMeta) {
      const message = `Unknown tool: ${exposedName}`;
      pushToolResult(view, 'error', message, { error: message, durationMs: 0 });
      return;
    }

    if (!parsedArguments.ok) {
      pushToolResult(view, 'error', parsedArguments.error, {
        error: parsedArguments.error,
        durationMs: 0,
      });
      return;
    }

    let prepared: PreparedConnectorAction | null = null;
    let approvalView: ToolCallView = { ...view };
    if (connectorMeta && !connectorMeta.readOnly) {
      const prepareStartedAt = Date.now();
      try {
        prepared = await this.connectors.prepareAction(
          connectorMeta.connectorId,
          connectorMeta.capabilityId,
          parsedArguments.value,
        );
      } catch (error) {
        const durationMs = Date.now() - prepareStartedAt;
        const detail = truncateText(errorMessage(error), 1_000);
        const content = `Tool execution failed: ${detail}`;
        pushToolResult(view, 'error', content, {
          preview: truncateText(content, LIMITS.toolPreviewChars),
          error: detail,
          durationMs,
        });
        return;
      }
      const withPreview = context.updateToolView(view.id, { preview: prepared.preview });
      if (withPreview) {
        approvalView = withPreview;
        emit({ type: 'tool_call', toolCall: { ...withPreview } });
      } else {
        approvalView = { ...view, preview: prepared.preview };
      }
    }

    if (connectorMeta?.requiresApproval) {
      const approved = await requestApproval(approvalView);
      if (!approved) {
        pushToolResult(
          view,
          'denied',
          'The user denied this tool call. Do not retry the same call unless the user asks.',
          { durationMs: 0 },
        );
        return;
      }
      const updated = context.updateToolView(view.id, { status: 'approved' });
      if (updated) emit({ type: 'tool_call', toolCall: { ...updated } });
    } else if (meta && !meta.autoApprove) {
      const approved = await requestApproval({ ...view });
      if (!approved) {
        pushToolResult(
          view,
          'denied',
          'The user denied this tool call. Do not retry the same call unless the user asks.',
          { durationMs: 0 },
        );
        return;
      }
      const updated = context.updateToolView(view.id, { status: 'approved' });
      if (updated) emit({ type: 'tool_call', toolCall: { ...updated } });
    }

    const startedAt = Date.now();
    try {
      let content: string;
      let isError = false;
      if (isSkillTool) {
        const requestedName =
          typeof parsedArguments.value.name === 'string' ? parsedArguments.value.name : '';
        const skill = enabledSkills.find((item) => item.name === requestedName && item.enabled);
        if (!skill) {
          content = `Skill "${requestedName}" is not available or is disabled.`;
          isError = true;
        } else {
          content = skill.content;
        }
      } else if (connectorMeta) {
        if (connectorMeta.readOnly) {
          const result = await this.connectors.executeRead(
            connectorMeta.connectorId,
            connectorMeta.capabilityId,
            parsedArguments.value,
            context.signal,
          );
          content = result.content;
          isError = result.isError;
        } else {
          if (!prepared) throw new Error('The prepared connector action is missing.');
          const result = await this.connectors.commitPrepared(
            prepared,
            actor,
            { approved: true },
            context.signal,
          );
          content = result.content;
          isError = result.isError;
        }
      } else {
        const result = await this.mcp.callTool(exposedName, parsedArguments.value);
        content = result.content;
        isError = result.isError;
      }

      const durationMs = Date.now() - startedAt;
      const modelContent = truncateToolContent(content, LIMITS.toolResultChars);
      const preview = truncateToolContent(content, LIMITS.toolPreviewChars);
      pushToolResult(view, isError ? 'error' : 'completed', modelContent, {
        preview,
        ...(isError ? { error: preview } : {}),
        durationMs,
      });
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      const detail = truncateText(errorMessage(error), 1_000);
      const content = `Tool execution failed: ${detail}`;
      pushToolResult(view, 'error', content, {
        preview: truncateText(content, LIMITS.toolPreviewChars),
        error: detail,
        durationMs,
      });
    }
  }
}
