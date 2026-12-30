import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  BookOpen,
  Brain,
  Cable,
  Check,
  ChevronDown,
  Copy,
  Cpu,
  PanelLeft,
  PanelLeftClose,
  Plug,
  Plus,
  Send,
  Settings,
  Sparkles,
  Square,
  Trash2,
  UserRound,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LIMITS } from '@shared/constants';
import type {
  ChatMessage,
  ChatStreamEvent,
  ConversationDetail,
  ConversationSummary,
  ProvidersState,
  ReasoningEffort,
  ReasoningSettings,
  ToolCallView,
} from '@shared/types';
import { ApiError, api, cancelRun, resolveApproval, streamChat } from '@/lib/api';
import { errorCodeText, describeError } from '@/lib/errors';
import { formatDateTime, formatMessageTime } from '@/lib/format';
import { getUiPrefs, updateUiPrefs } from '@/lib/prefs';
import { displayToolName, displayToolServerName } from '@/lib/tool-labels';
import { AppearanceSettings } from '@/components/AppearanceSettings';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ConnectorDiff } from '@/components/ConnectorDiff';
import { ConnectorSettings } from '@/components/ConnectorSettings';
import { KbSettings } from '@/components/KbSettings';
import { MarkdownView } from '@/components/MarkdownView';
import { McpSettings } from '@/components/McpSettings';
import { Modal } from '@/components/Modal';
import { ModelSettings } from '@/components/ModelSettings';
import { Select } from '@/components/Select';
import { SkillSettings } from '@/components/SkillSettings';
import { Spinner } from '@/components/Spinner';
import { ToolTimeline } from '@/components/ToolTimeline';
import { useToast } from '@/components/toast-context';

interface ActiveRun {
  runId: string | null;
  conversationId: string | null;
  controller: AbortController;
  tempUserId: string;
  sawError: boolean;
}

type SettingsPage = 'models' | 'mcp' | 'skills' | 'connectors' | 'knowledge' | 'appearance';

const CAPABILITIES = [
  { icon: Cpu, key: 'chat.capabilityModels' },
  { icon: Plug, key: 'chat.capabilityTools' },
  { icon: Cable, key: 'chat.capabilityConnectors' },
  { icon: BookOpen, key: 'chat.capabilitySkills' },
] as const;

const PROMPT_CARDS = [
  {
    titleKey: 'chat.suggestion1Title',
    bodyKey: 'chat.suggestion1Body',
    promptKey: 'chat.suggestion1Prompt',
  },
  {
    titleKey: 'chat.suggestion2Title',
    bodyKey: 'chat.suggestion2Body',
    promptKey: 'chat.suggestion2Prompt',
  },
  {
    titleKey: 'chat.suggestion3Title',
    bodyKey: 'chat.suggestion3Body',
    promptKey: 'chat.suggestion3Prompt',
  },
] as const;

function tempMessageId(): string {
  return `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function upsertById<T extends { id: string }>(items: T[], next: T): T[] {
  const index = items.findIndex((item) => item.id === next.id);
  if (index < 0) return [...items, next];
  const copy = [...items];
  copy[index] = next;
  return copy;
}

export default function ChatPage() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const locale = i18n.language === 'zh-CN' ? 'zh-CN' : 'en-US';

  const [providers, setProviders] = useState<ProvidersState | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [input, setInput] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [settingsPage, setSettingsPage] = useState<SettingsPage | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [streamThinking, setStreamThinking] = useState('');
  const [streamTools, setStreamTools] = useState<ToolCallView[]>([]);
  const [pendingApproval, setPendingApproval] = useState<{
    approvalId: string;
    toolCall: ToolCallView;
  } | null>(null);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [runErrorCode, setRunErrorCode] = useState<string | null>(null);
  const [reasoningEnabled, setReasoningEnabled] = useState(false);
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>('medium');
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const runRef = useRef<ActiveRun | null>(null);
  const loadSeqRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottomRef = useRef(true);

  const activeProvider =
    providers?.providers.find((provider) => provider.id === providers.activeProviderId) ?? null;
  const activeModel = providers?.activeModel ?? '';
  const hasModel = Boolean(activeProvider && activeModel);
  const activeConversation = conversations.find((item) => item.id === activeId) ?? null;

  const upsertConversation = useCallback((summary: ConversationSummary) => {
    setConversations((current) => {
      const next = upsertById(current, summary);
      return [...next].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    });
  }, []);

  const loadConversation = useCallback(
    async (conversationId: string): Promise<void> => {
      const seq = ++loadSeqRef.current;
      setLoadingConversation(true);
      try {
        const detail = await api<ConversationDetail>(
          `/conversations/${encodeURIComponent(conversationId)}`,
        );
        if (seq !== loadSeqRef.current) return;
        setMessages(detail.messages);
        setLoadingConversation(false);
        stickToBottomRef.current = true;
      } catch (error) {
        if (seq !== loadSeqRef.current) return;
        setLoadingConversation(false);
        if (error instanceof ApiError && error.status === 404) {
          toast.push(errorCodeText(t, error.code), 'error');
          setMessages([]);
          setActiveId(null);
          return;
        }
        if (!(error instanceof ApiError && error.status === 401)) {
          toast.push(describeError(t, error) || t('toast.loadFailed'), 'error');
        }
      }
    },
    [t, toast],
  );

  const refreshConversations = useCallback(async (): Promise<void> => {
    try {
      const result = await api<{ conversations: ConversationSummary[] }>('/conversations');
      setConversations(result.conversations);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) {
        toast.push(describeError(t, error) || t('toast.loadFailed'), 'error');
      }
    }
  }, [t, toast]);

  const refreshProviders = useCallback(async (): Promise<void> => {
    try {
      setProviders(await api<ProvidersState>('/providers'));
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) {
        toast.push(describeError(t, error) || t('toast.loadFailed'), 'error');
      }
    }
  }, [t, toast]);

  useEffect(() => {
    void refreshProviders();
    void refreshConversations();
    void getUiPrefs().then((prefs) => {
      setReasoningEnabled(prefs.reasoningEnabled);
      setReasoningEffort(prefs.reasoningEffort);
    });
  }, [refreshProviders, refreshConversations]);

  useEffect(() => {
    const run = runRef.current;
    if (run && run.conversationId && run.conversationId !== activeId) {
      runRef.current = null;
      run.controller.abort();
      setStreaming(false);
      setStopping(false);
      setStreamText('');
      setStreamThinking('');
      setStreamTools([]);
      setPendingApproval(null);
    }
    if (!activeId) {
      loadSeqRef.current += 1;
      setMessages([]);
      setLoadingConversation(false);
      setRunErrorCode(null);
      return;
    }
    if (runRef.current && runRef.current.conversationId === activeId) return;
    setRunErrorCode(null);
    void loadConversation(activeId);
  }, [activeId, loadConversation]);

  useEffect(
    () => () => {
      runRef.current?.controller.abort();
    },
    [],
  );

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    bottomRef.current?.scrollIntoView({ behavior, block: 'end' });
  }, []);

  useEffect(() => {
    if (stickToBottomRef.current) scrollToBottom('auto');
  }, [messages, streamText, streamThinking, streamTools, runErrorCode, scrollToBottom]);

  const handleScroll = (): void => {
    const element = scrollRef.current;
    if (!element) return;
    stickToBottomRef.current =
      element.scrollHeight - element.scrollTop - element.clientHeight < 140;
  };

  const handleSidebarToggle = (): void => {
    if (window.matchMedia('(max-width: 768px)').matches) setSidebarOpen((value) => !value);
    else setSidebarCollapsed((value) => !value);
  };

  const openSettingsPage = (page: SettingsPage): void => {
    setSettingsPage(page);
    setSidebarOpen(false);
  };

  const closeSettingsPage = (): void => {
    setSettingsPage(null);
  };

  const handleNewChat = (): void => {
    if (streaming) return;
    setSettingsPage(null);
    setActiveId(null);
    setMessages([]);
    setInput('');
    setRunErrorCode(null);
    setSidebarOpen(false);
    stickToBottomRef.current = true;
  };

  const selectConversation = (conversationId: string): void => {
    if (streaming) return;
    setSettingsPage(null);
    setRunErrorCode(null);
    stickToBottomRef.current = true;
    setActiveId(conversationId);
    setSidebarOpen(false);
  };

  const handleApproval = async (approved: boolean): Promise<void> => {
    const run = runRef.current;
    const approval = pendingApproval;
    if (!run?.runId || !approval || approvalBusy) return;
    setApprovalBusy(true);
    try {
      await resolveApproval(run.runId, approval.approvalId, approved);
      setPendingApproval(null);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === 'APPROVAL_NOT_FOUND' || error.code === 'RUN_NOT_FOUND') {
          setPendingApproval(null);
        }
        toast.push(errorCodeText(t, error.code), 'error');
      } else {
        toast.push(describeError(t, error) || t('toast.approveFailed'), 'error');
      }
    } finally {
      setApprovalBusy(false);
    }
  };

  const handleStreamEvent = (event: ChatStreamEvent, run: ActiveRun): void => {
    switch (event.type) {
      case 'run_started': {
        run.runId = event.runId;
        run.conversationId = event.conversationId;
        setMessages((current) =>
          current.map((message) => (message.id === run.tempUserId ? event.userMessage : message)),
        );
        setActiveId((current) =>
          current === event.conversationId ? current : event.conversationId,
        );
        break;
      }
      case 'conversation_updated': {
        upsertConversation(event.conversation);
        break;
      }
      case 'thinking_delta': {
        setStreamThinking((current) => current + event.delta);
        break;
      }
      case 'text_delta': {
        setStreamText((current) => current + event.delta);
        break;
      }
      case 'tool_call': {
        setStreamTools((current) => upsertById(current, event.toolCall));
        break;
      }
      case 'approval_required': {
        setStreamTools((current) => upsertById(current, event.toolCall));
        setPendingApproval({ approvalId: event.approvalId, toolCall: event.toolCall });
        break;
      }
      case 'tool_result': {
        setStreamTools((current) =>
          current.map((view) =>
            view.id === event.toolCallId
              ? {
                  ...view,
                  status: event.status,
                  resultPreview: event.resultPreview,
                  durationMs: event.durationMs,
                }
              : view,
          ),
        );
        break;
      }
      case 'done': {
        runRef.current = null;
        setMessages((current) => upsertById(current, event.message));
        upsertConversation(event.conversation);
        setStreaming(false);
        setStopping(false);
        setStreamText('');
        setStreamThinking('');
        setStreamTools([]);
        setPendingApproval(null);
        break;
      }
      case 'cancelled': {
        runRef.current = null;
        upsertConversation(event.conversation);
        setStreaming(false);
        setStopping(false);
        setStreamText('');
        setStreamThinking('');
        setStreamTools([]);
        setPendingApproval(null);
        break;
      }
      case 'error': {
        run.sawError = true;
        setRunErrorCode(event.code);
        setPendingApproval(null);
        break;
      }
      default:
        break;
    }
  };

  const sendMessage = async (overrideText?: string): Promise<void> => {
    const text = (overrideText ?? input).trim();
    if (!hasModel) {
      setSettingsPage('models');
      return;
    }
    if (!text || streaming || loadingConversation) return;
    const tempId = tempMessageId();
    const reasoning: ReasoningSettings = {
      enabled: reasoningEnabled,
      effort: reasoningEffort,
    };

    if (overrideText === undefined) setInput('');
    setRunErrorCode(null);
    setPendingApproval(null);
    setStreamText('');
    setStreamThinking('');
    setStreamTools([]);
    setStopping(false);
    setStreaming(true);
    stickToBottomRef.current = true;
    setMessages((current) => [
      ...current,
      {
        id: tempId,
        role: 'user',
        content: text,
        createdAt: new Date().toISOString(),
      },
    ]);
    if (composerRef.current) composerRef.current.style.height = 'auto';

    const run: ActiveRun = {
      runId: null,
      conversationId: activeId,
      controller: new AbortController(),
      tempUserId: tempId,
      sawError: false,
    };
    runRef.current = run;

    try {
      await streamChat(
        {
          conversationId: activeId ?? undefined,
          message: text,
          reasoning,
        },
        (event) => handleStreamEvent(event, run),
        run.controller.signal,
      );
      if (runRef.current === run) {
        runRef.current = null;
        if (!run.sawError) {
          setRunErrorCode('STREAM_FAILED');
          if (run.conversationId) void loadConversation(run.conversationId);
        }
        setStreaming(false);
        setStopping(false);
        setStreamText('');
        setStreamThinking('');
        setStreamTools([]);
        setPendingApproval(null);
      }
    } catch (error) {
      if (runRef.current !== run) return;
      runRef.current = null;
      const code =
        error instanceof ApiError
          ? error.code
          : error instanceof Error && error.name === 'TypeError'
            ? 'NETWORK'
            : 'STREAM_FAILED';
      if (!run.sawError) setRunErrorCode(code);
      setStreaming(false);
      setStopping(false);
      setStreamText('');
      setStreamThinking('');
      setStreamTools([]);
      setPendingApproval(null);
      if (run.conversationId) void loadConversation(run.conversationId);
    }
  };

  const stopGeneration = async (): Promise<void> => {
    const run = runRef.current;
    if (!run || stopping) return;
    if (!run.runId) {
      runRef.current = null;
      run.controller.abort();
      setStreaming(false);
      setStopping(false);
      setPendingApproval(null);
      setMessages((current) => current.filter((message) => message.id !== run.tempUserId));
      return;
    }
    setStopping(true);
    try {
      await cancelRun(run.runId);
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'RUN_NOT_FOUND')) {
        if (error instanceof ApiError) toast.push(errorCodeText(t, error.code), 'error');
        else toast.push(describeError(t, error) || t('toast.cancelFailed'), 'error');
        run.controller.abort();
        if (runRef.current === run) {
          runRef.current = null;
          setStreaming(false);
          setStopping(false);
          setPendingApproval(null);
          if (run.conversationId) void loadConversation(run.conversationId);
        }
      }
    }
  };

  const handleModelChange = async (model: string): Promise<void> => {
    if (!activeProvider || !model || model === activeModel) return;
    try {
      const next = await api<ProvidersState>('/providers/selection', {
        method: 'PUT',
        body: { providerId: activeProvider.id, model },
      });
      setProviders(next);
      toast.push(t('models.switchedModel', { model }));
      if (activeId) handleNewChat();
    } catch (error) {
      toast.push(describeError(t, error) || t('toast.saveFailed'), 'error');
    }
  };

  const toggleReasoning = (): void => {
    const next = !reasoningEnabled;
    setReasoningEnabled(next);
    void updateUiPrefs({ reasoningEnabled: next });
  };

  const changeEffort = (effort: ReasoningEffort): void => {
    setReasoningEffort(effort);
    void updateUiPrefs({ reasoningEffort: effort });
  };

  const fillPrompt = (promptKey: string): void => {
    if (!hasModel) {
      setSettingsPage('models');
      return;
    }
    setInput(t(promptKey));
    composerRef.current?.focus();
    window.requestAnimationFrame(() => {
      const composer = composerRef.current;
      if (!composer) return;
      composer.focus();
      composer.style.height = 'auto';
      composer.style.height = `${Math.min(composer.scrollHeight, 200)}px`;
      composer.setSelectionRange(composer.value.length, composer.value.length);
    });
  };

  const copyAssistantMessage = async (content: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(content);
      toast.push(t('chat.copiedMessage'));
    } catch {
      toast.push(t('toast.copyFailed'), 'error');
    }
  };

  const submitDelete = async (): Promise<void> => {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await api<void>(`/conversations/${encodeURIComponent(deleting.id)}`, { method: 'DELETE' });
      setConversations((current) => current.filter((item) => item.id !== deleting.id));
      if (activeId === deleting.id) {
        loadSeqRef.current += 1;
        setActiveId(null);
        setMessages([]);
      }
      setDeleting(null);
      toast.push(t('chat.deleted'));
    } catch (error) {
      toast.push(describeError(t, error) || t('toast.deleteFailed'), 'error');
    } finally {
      setDeleteBusy(false);
    }
  };

  const pageMenuButton = (
    <button
      type="button"
      className="chat-menu-btn settings-page__menu-btn"
      onClick={handleSidebarToggle}
      title={t('chat.toggleSidebar')}
      aria-label={t('chat.toggleSidebar')}
    >
      <PanelLeft size={19} aria-hidden="true" />
    </button>
  );

  return (
    <div className="chat-page">
      <aside
        className={`chat-sidebar${sidebarOpen ? ' open' : ''}${sidebarCollapsed ? ' collapsed' : ''}`}
      >
        <div className="chat-sidebar__header">
          <button
            type="button"
            className="chat-new-btn"
            onClick={handleNewChat}
            disabled={streaming}
          >
            <Plus size={16} aria-hidden="true" />
            <span>{t('chat.newChat')}</span>
          </button>
          <button
            type="button"
            className="chat-collapse-btn"
            onClick={() => setSidebarCollapsed(true)}
            title={t('chat.collapseSidebar')}
            aria-label={t('chat.collapseSidebar')}
          >
            <PanelLeftClose size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="chat-session-list">
          {conversations.length === 0 ? (
            <div className="chat-session-empty">{t('chat.noConversations')}</div>
          ) : (
            conversations.map((conversation) => (
              <div
                key={conversation.id}
                className={`chat-session-item${
                  !settingsPage && activeId === conversation.id ? ' active' : ''
                }`}
              >
                <button
                  type="button"
                  className="chat-session-main"
                  onClick={() => selectConversation(conversation.id)}
                  disabled={streaming}
                  title={conversation.title}
                  aria-current={!settingsPage && activeId === conversation.id ? 'true' : undefined}
                >
                  <span className="chat-session-title">{conversation.title}</span>
                </button>
                <button
                  type="button"
                  className="chat-session-delete"
                  onClick={() => setDeleting(conversation)}
                  disabled={streaming}
                  title={t('chat.delete')}
                  aria-label={`${t('chat.delete')}: ${conversation.title}`}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </div>
            ))
          )}
        </div>

        <div className="chat-sidebar__footer">
          <button
            type="button"
            className="chat-mcp-btn"
            onClick={() => openSettingsPage('models')}
            disabled={streaming}
            aria-current={settingsPage === 'models' ? 'page' : undefined}
          >
            <Cpu size={15} aria-hidden="true" />
            {t('nav.models')}
          </button>
          <button
            type="button"
            className="chat-mcp-btn"
            onClick={() => openSettingsPage('mcp')}
            disabled={streaming}
            aria-current={settingsPage === 'mcp' ? 'page' : undefined}
          >
            <Plug size={15} aria-hidden="true" />
            {t('nav.mcp')}
          </button>
          <button
            type="button"
            className="chat-mcp-btn"
            onClick={() => openSettingsPage('skills')}
            disabled={streaming}
            aria-current={settingsPage === 'skills' ? 'page' : undefined}
          >
            <Sparkles size={15} aria-hidden="true" />
            {t('nav.skills')}
          </button>
          <button
            type="button"
            className="chat-mcp-btn"
            onClick={() => openSettingsPage('connectors')}
            disabled={streaming}
            aria-current={settingsPage === 'connectors' ? 'page' : undefined}
          >
            <Cable size={15} aria-hidden="true" />
            {t('nav.connectors')}
          </button>
          <button
            type="button"
            className="chat-mcp-btn"
            onClick={() => openSettingsPage('knowledge')}
            disabled={streaming}
            aria-current={settingsPage === 'knowledge' ? 'page' : undefined}
          >
            <BookOpen size={15} aria-hidden="true" />
            <span>{t('nav.knowledge')}</span>
            <span className="chat-mcp-btn__tag">{t('nav.comingSoonBadge')}</span>
          </button>
          <div className="chat-sidebar__footer-divider" role="separator" />
          <button
            type="button"
            className="chat-mcp-btn chat-sidebar__settings-btn"
            onClick={() => openSettingsPage('appearance')}
            aria-current={settingsPage === 'appearance' ? 'page' : undefined}
          >
            <Settings size={15} aria-hidden="true" />
            <span>{t('nav.settings')}</span>
          </button>
        </div>
      </aside>

      {sidebarOpen && (
        <button
          type="button"
          className="chat-sidebar-overlay"
          onClick={() => setSidebarOpen(false)}
          aria-label={t('chat.closeRail')}
        />
      )}

      <div className="chat-main">
        {settingsPage ? (
          <div className="settings-page-host">
            {settingsPage === 'models' && (
              <ModelSettings
                open
                onClose={closeSettingsPage}
                onChanged={() => void refreshProviders()}
                pageLeading={pageMenuButton}
              />
            )}
            {settingsPage === 'mcp' && (
              <McpSettings open onClose={closeSettingsPage} pageLeading={pageMenuButton} />
            )}
            {settingsPage === 'skills' && (
              <SkillSettings open onClose={closeSettingsPage} pageLeading={pageMenuButton} />
            )}
            {settingsPage === 'connectors' && (
              <ConnectorSettings open onClose={closeSettingsPage} pageLeading={pageMenuButton} />
            )}
            {settingsPage === 'knowledge' && (
              <KbSettings open onClose={closeSettingsPage} pageLeading={pageMenuButton} />
            )}
            {settingsPage === 'appearance' && (
              <AppearanceSettings open onClose={closeSettingsPage} pageLeading={pageMenuButton} />
            )}
          </div>
        ) : (
          <>
            <div className="chat-topbar">
              <button
                type="button"
                className="chat-menu-btn"
                onClick={handleSidebarToggle}
                title={t('chat.toggleSidebar')}
                aria-label={t('chat.toggleSidebar')}
              >
                <PanelLeft size={19} aria-hidden="true" />
              </button>
              <span className="chat-topbar__title">{activeConversation?.title || 'LoomWork'}</span>
              <div className="chat-model-select">
                <label className="chat-model-select__label" htmlFor="chat-model-select">
                  {t('chat.model')}
                </label>
                <Select
                  id="chat-model-select"
                  wrapperClassName="chat-model-select__shell"
                  className="chat-model-select__control"
                  value={hasModel ? activeModel : ''}
                  onChange={(event) => void handleModelChange(event.target.value)}
                  disabled={streaming || !activeProvider}
                  title={t('chat.chooseModelHint')}
                >
                  {!hasModel && <option value="">{t('chat.noModelOption')}</option>}
                  {activeProvider?.models.map((model) => (
                    <option key={model} value={model}>
                      {model}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="chat-messages" ref={scrollRef} onScroll={handleScroll}>
              {loadingConversation ? (
                <div className="chat-loading">
                  <Spinner />
                  <span>{t('common.loading')}</span>
                </div>
              ) : messages.length === 0 && !streaming ? (
                <div className="chat-welcome">
                  <div className="chat-welcome-icon">
                    <Bot size={36} aria-hidden="true" />
                  </div>
                  <h2>{t('chat.greeting')}</h2>
                  <p>{t('chat.welcomeBody')}</p>
                  <div
                    className="chat-capabilities"
                    role="list"
                    aria-label={t('chat.capabilitiesLabel')}
                  >
                    {CAPABILITIES.map(({ icon: Icon, key }) => (
                      <div key={key} className="chat-capability" role="listitem">
                        <span className="chat-capability__icon">
                          <Icon size={15} aria-hidden="true" />
                        </span>
                        <span>{t(key)}</span>
                      </div>
                    ))}
                  </div>
                  {!hasModel && providers !== null && (
                    <button
                      type="button"
                      className="chat-setup-hint"
                      onClick={() => openSettingsPage('models')}
                    >
                      <Settings size={14} aria-hidden="true" />
                      <span>{t('chat.noModelBody')}</span>
                      <strong>{t('chat.configureModel')}</strong>
                    </button>
                  )}
                  <div className="chat-prompt-section">
                    <div className="chat-prompt-section__title">
                      <Sparkles size={15} aria-hidden="true" />
                      <span>{t('chat.recommendedPrompts')}</span>
                    </div>
                    <div className="chat-prompt-grid">
                      {PROMPT_CARDS.map(({ titleKey, bodyKey, promptKey }) => (
                        <button
                          key={titleKey}
                          type="button"
                          className="chat-prompt-card"
                          onClick={() => fillPrompt(promptKey)}
                          disabled={streaming}
                        >
                          <span className="chat-prompt-card__top">
                            <span className="chat-prompt-card__title">{t(titleKey)}</span>
                            <span className="chat-prompt-card__use">{t('chat.suggestionUse')}</span>
                          </span>
                          <span className="chat-prompt-card__body">{t(bodyKey)}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="chat-thread">
                  {messages.map((message) =>
                    message.role === 'user' ? (
                      <UserMessage key={message.id} message={message} />
                    ) : (
                      <AssistantMessage
                        key={message.id}
                        message={message}
                        locale={locale}
                        copyLabel={t('chat.copyMessage')}
                        copiedLabel={t('chat.copiedMessage')}
                        onCopy={() => void copyAssistantMessage(message.content)}
                      />
                    ),
                  )}

                  {streaming && (
                    <div className="chat-message chat-message-assistant">
                      <div className="chat-avatar">
                        <Bot size={18} aria-hidden="true" />
                      </div>
                      <div className="chat-bubble-wrap">
                        <div className="chat-message-model">
                          <span className="chat-message-model__chip">
                            <Bot size={12} aria-hidden="true" />
                            {activeModel}
                          </span>
                          <span className="chat-message-model__status">
                            <Spinner size="sm" />
                            {t('chat.working')}
                          </span>
                        </div>
                        {streamThinking && (
                          <details className="thinking-panel" open>
                            <summary>
                              <Brain size={15} aria-hidden="true" />
                              <span>{t('chat.thinking')}</span>
                              <ChevronDown
                                size={15}
                                className="thinking-panel__chevron"
                                aria-hidden="true"
                              />
                            </summary>
                            <div className="thinking-panel__content">{streamThinking}</div>
                          </details>
                        )}
                        {streamTools.length > 0 && <ToolTimeline toolCalls={streamTools} />}
                        <div className="chat-bubble chat-bubble--assistant">
                          {streamText ? (
                            <MarkdownView content={streamText} />
                          ) : (
                            <div className="typing-dots" aria-hidden="true">
                              <span />
                              <span />
                              <span />
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {runErrorCode && (
                    <div className="run-error" role="alert">
                      <div>
                        <strong>{t('chat.runError')}</strong>
                        <span>{errorCodeText(t, runErrorCode)}</span>
                      </div>
                      {activeId && (
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          onClick={() => {
                            setRunErrorCode(null);
                            void loadConversation(activeId);
                          }}
                        >
                          {t('chat.reloadConversation')}
                        </button>
                      )}
                    </div>
                  )}
                  <div ref={bottomRef} />
                </div>
              )}
            </div>

            <div className="chat-input-area">
              <div className="chat-input-tools">
                <span className="chat-input-tools__hint">{t('chat.inputHint')}</span>
                <div className="chat-reasoning">
                  <label className="chat-reasoning__toggle" title={t('chat.thinkingOn')}>
                    <input
                      type="checkbox"
                      checked={reasoningEnabled}
                      onChange={toggleReasoning}
                      disabled={streaming}
                    />
                    <span>{t('chat.thinkingOn')}</span>
                  </label>
                  <Select
                    wrapperClassName="chat-reasoning__shell"
                    className="chat-reasoning__effort"
                    value={reasoningEffort}
                    onChange={(event) => changeEffort(event.target.value as ReasoningEffort)}
                    disabled={!reasoningEnabled || streaming}
                    aria-label={t('chat.thinkingLevel')}
                    title={t('chat.thinkingLevel')}
                  >
                    <option value="low">{t('chat.effortLow')}</option>
                    <option value="medium">{t('chat.effortMedium')}</option>
                    <option value="high">{t('chat.effortHigh')}</option>
                  </Select>
                </div>
              </div>

              <div className="chat-composer-wrap">
                <form
                  className="chat-composer"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void sendMessage();
                  }}
                >
                  <textarea
                    ref={composerRef}
                    className="chat-composer__textarea"
                    value={input}
                    onChange={(event) => {
                      setInput(event.target.value);
                      event.currentTarget.style.height = 'auto';
                      event.currentTarget.style.height = `${Math.min(event.currentTarget.scrollHeight, 200)}px`;
                    }}
                    onKeyDown={(event) => {
                      if (
                        event.key === 'Enter' &&
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing
                      ) {
                        event.preventDefault();
                        void sendMessage();
                      }
                    }}
                    placeholder={
                      streaming
                        ? t('chat.placeholderStreaming')
                        : !hasModel
                          ? t('chat.placeholderNoModel')
                          : t('chat.placeholder')
                    }
                    rows={1}
                    disabled={streaming || loadingConversation || !hasModel}
                    aria-label={t('chat.placeholder')}
                  />
                  <button
                    type="submit"
                    className={`chat-composer__send${input.trim() && !streaming && hasModel ? ' active' : ''}`}
                    disabled={!input.trim() || streaming || loadingConversation || !hasModel}
                    title={t('chat.send')}
                    aria-label={t('chat.send')}
                  >
                    <Send size={16} aria-hidden="true" />
                  </button>
                </form>
                {streaming && (
                  <button
                    type="button"
                    className="chat-stop-btn"
                    onClick={() => void stopGeneration()}
                    disabled={stopping}
                    title={t('chat.stop')}
                    aria-label={t('chat.stop')}
                  >
                    {stopping ? (
                      <Spinner size="sm" />
                    ) : (
                      <Square size={14} fill="currentColor" aria-hidden="true" />
                    )}
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      <Modal
        open={pendingApproval !== null}
        title={t('chat.approvalTitle')}
        onClose={() => {
          if (!approvalBusy) void handleApproval(false);
        }}
        footer={
          <>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => void handleApproval(false)}
              disabled={approvalBusy}
            >
              {t('chat.approvalDeny')}
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void handleApproval(true)}
              disabled={approvalBusy}
            >
              {approvalBusy ? <Spinner size="sm" /> : null}
              <span>{approvalBusy ? t('chat.approvalSubmitting') : t('chat.approvalApprove')}</span>
            </button>
          </>
        }
      >
        {pendingApproval && (
          <div className="approval">
            <p className="approval__lead">
              {t('chat.approvalBody', {
                server: displayToolServerName(pendingApproval.toolCall.serverName, t),
                tool: displayToolName(
                  pendingApproval.toolCall.serverName,
                  pendingApproval.toolCall.toolName,
                  t,
                ),
              })}
            </p>
            {pendingApproval.toolCall.preview && (
              <div className="approval__preview">
                <span className="approval__label">{t('chat.approvalChanges')}</span>
                <p className="approval__hint">
                  <code>
                    {pendingApproval.toolCall.preview.method}{' '}
                    {pendingApproval.toolCall.preview.path}
                  </code>
                </p>
                <ConnectorDiff fields={pendingApproval.toolCall.preview.fields} />
                <p className="approval__hint">
                  {pendingApproval.toolCall.preview.readBackCapabilityName
                    ? t('chat.approvalVerifyWith', {
                        capability: pendingApproval.toolCall.preview.readBackCapabilityName,
                      })
                    : t('chat.approvalVerifyNone')}
                </p>
                {pendingApproval.toolCall.preview.verifiedFields.length > 0 && (
                  <p className="approval__hint">
                    {t('chat.approvalVerifiedFields', {
                      fields: pendingApproval.toolCall.preview.verifiedFields.join(', '),
                    })}
                  </p>
                )}
                {pendingApproval.toolCall.preview.unverifiedFields.length > 0 && (
                  <p className="approval__hint approval__hint--warn">
                    {t('chat.approvalUnverifiedFields', {
                      fields: pendingApproval.toolCall.preview.unverifiedFields.join(', '),
                    })}
                  </p>
                )}
                {pendingApproval.toolCall.preview.rollbackAvailable &&
                pendingApproval.toolCall.preview.rollbackExpiresAt ? (
                  <p className="approval__hint approval__hint--ok">
                    {t('chat.approvalRollbackUntil', {
                      time: formatDateTime(
                        pendingApproval.toolCall.preview.rollbackExpiresAt,
                        locale,
                      ),
                    })}
                  </p>
                ) : (
                  <p className="approval__hint approval__hint--warn">
                    {t('chat.approvalRollbackUnavailable', {
                      reason: pendingApproval.toolCall.preview.rollbackReason
                        ? t(
                            `connectors.rollbackReason.${pendingApproval.toolCall.preview.rollbackReason}`,
                          )
                        : t('connectors.rollbackReason.unmapped-fields'),
                    })}
                  </p>
                )}
              </div>
            )}
            <span className="approval__label">{t('chat.approvalArgs')}</span>
            <pre className="approval__pre">
              {typeof pendingApproval.toolCall.arguments === 'string'
                ? pendingApproval.toolCall.arguments
                : JSON.stringify(pendingApproval.toolCall.arguments, null, 2)}
            </pre>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={deleting !== null}
        title={t('chat.deleteTitle')}
        confirmLabel={t('chat.deleteConfirm')}
        onConfirm={() => void submitDelete()}
        onClose={() => {
          if (!deleteBusy) setDeleting(null);
        }}
        busy={deleteBusy}
      >
        <p>{t('chat.deleteBody')}</p>
        {deleting && <strong className="confirm-name">{deleting.title}</strong>}
      </ConfirmDialog>
    </div>
  );
}

function UserMessage({ message }: { message: ChatMessage }) {
  return (
    <div className="chat-message chat-message-user">
      <div className="chat-avatar">
        <UserRound size={18} aria-hidden="true" />
      </div>
      <div className="chat-bubble-wrap">
        <div className="chat-bubble chat-bubble--user">{message.content}</div>
      </div>
    </div>
  );
}

function AssistantMessage({
  message,
  locale,
  copyLabel,
  copiedLabel,
  onCopy,
}: {
  message: ChatMessage;
  locale: 'zh-CN' | 'en-US';
  copyLabel: string;
  copiedLabel: string;
  onCopy: () => void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  const handleCopy = (): void => {
    onCopy();
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1_600);
  };

  return (
    <div className="chat-message chat-message-assistant">
      <div className="chat-avatar">
        <Bot size={18} aria-hidden="true" />
      </div>
      <div className="chat-bubble-wrap">
        <div className="chat-message-model">
          <span className="chat-message-model__chip">
            <Bot size={12} aria-hidden="true" />
            {message.model || 'LoomWork'}
          </span>
          <span className="chat-message-model__time">
            {formatMessageTime(message.createdAt, locale)}
          </span>
          {message.content && (
            <button
              type="button"
              className="chat-copy-btn"
              onClick={handleCopy}
              aria-label={copyLabel}
              title={copied ? copiedLabel : copyLabel}
            >
              {copied ? (
                <Check size={14} aria-hidden="true" />
              ) : (
                <Copy size={14} aria-hidden="true" />
              )}
            </button>
          )}
        </div>

        {message.thinking && (
          <details className="thinking-panel">
            <summary>
              <Brain size={15} aria-hidden="true" />
              <span>{t('chat.thinking')}</span>
              <ChevronDown size={15} className="thinking-panel__chevron" aria-hidden="true" />
            </summary>
            <div className="thinking-panel__content">{message.thinking}</div>
          </details>
        )}

        {message.toolCalls && message.toolCalls.length > 0 && (
          <ToolTimeline toolCalls={message.toolCalls} />
        )}

        <div className="chat-bubble chat-bubble--assistant">
          {message.content ? (
            <MarkdownView content={message.content} />
          ) : (
            <p className="empty-response">{t('chat.emptyResponse')}</p>
          )}
          {message.aborted && (
            <div className="aborted-note">
              <Square size={11} fill="currentColor" aria-hidden="true" />
              <span>{t('chat.abortedNote')}</span>
            </div>
          )}
          {message.limitReached && (
            <div className="limit-note" role="status">
              <AlertCircle size={13} aria-hidden="true" />
              <span>{t('chat.limitReached', { max: LIMITS.agentIterations })}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
