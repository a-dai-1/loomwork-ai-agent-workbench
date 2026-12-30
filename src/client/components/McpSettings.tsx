import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronDown, Lock, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LIMITS, SAFE_ENV_KEY_PATTERN, SAFE_HEADER_NAME_PATTERN } from '@shared/constants';
import type { McpServerView, McpTestResult, McpTransport } from '@shared/types';
import { api } from '@/lib/api';
import { describeError } from '@/lib/errors';
import { ConfirmDialog } from './ConfirmDialog';
import { InlineNotice } from './InlineNotice';
import { Modal } from './Modal';
import { Spinner } from './Spinner';
import { Switch } from './Switch';
import { useToast } from './toast-context';

interface McpFormState {
  name: string;
  description: string;
  transport: McpTransport;
  command: string;
  argsText: string;
  envText: string;
  url: string;
  headersText: string;
  enabled: boolean;
  autoApprove: boolean;
}

const EMPTY_FORM: McpFormState = {
  name: '',
  description: '',
  transport: 'stdio',
  command: '',
  argsText: '',
  envText: '',
  url: '',
  headersText: '',
  enabled: true,
  autoApprove: false,
};

interface McpSettingsProps {
  open: boolean;
  onClose: () => void;
  pageLeading?: ReactNode;
}

function validHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password
    );
  } catch {
    return false;
  }
}

function mapToLines(map: Record<string, string>, separator: string): string {
  return Object.entries(map)
    .map(([key, value]) => `${key}${separator}${value}`)
    .join('\n');
}

function parseKeyValueLines(
  text: string,
  separator: '=' | ':',
  keyPattern: RegExp,
): { ok: true; value: Record<string, string> } | { ok: false; line: string } {
  const result: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const index = line.indexOf(separator);
    if (index <= 0) return { ok: false, line: rawLine.trim() };
    const key = line.slice(0, index).trim();
    const value = line.slice(index + 1).trim();
    if (!keyPattern.test(key)) return { ok: false, line: rawLine.trim() };
    result[key] = value;
  }
  return { ok: true, value: result };
}

export function McpSettings({ open, onClose, pageLeading }: McpSettingsProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [servers, setServers] = useState<McpServerView[]>([]);
  const [builtin, setBuiltin] = useState<McpServerView | null>(null);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<'list' | 'form'>('list');
  const [editing, setEditing] = useState<McpServerView | null>(null);
  const [form, setForm] = useState<McpFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<McpTestResult | null>(null);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [toolBusy, setToolBusy] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState<McpServerView | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const refresh = async (): Promise<void> => {
    setLoading(true);
    try {
      const result = await api<{ servers: McpServerView[]; builtin?: McpServerView | null }>(
        '/mcp',
      );
      setServers(result.servers);
      setBuiltin(result.builtin ?? null);
    } catch (error) {
      toast.push(describeError(t, error) || t('toast.loadFailed'), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setView('list');
    setEditing(null);
    setFormError(null);
    setTestResult(null);
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const transportLabel = (transport: McpTransport): string => {
    if (transport === 'stdio') return t('mcp.transportStdio');
    if (transport === 'sse') return t('mcp.transportSse');
    return t('mcp.transportStreamableHttp');
  };

  const replaceServer = (server: McpServerView): void => {
    setServers((current) => {
      const index = current.findIndex((item) => item.id === server.id);
      if (index < 0) return [...current, server];
      const copy = [...current];
      copy[index] = server;
      return copy;
    });
  };

  const setBusy = (id: string, busy: boolean): void => {
    setBusyIds((current) => {
      const next = new Set(current);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const openCreate = (): void => {
    setEditing(null);
    setForm({ ...EMPTY_FORM });
    setFormError(null);
    setTestResult(null);
    setView('form');
  };

  const openEdit = (server: McpServerView): void => {
    setEditing(server);
    setForm({
      name: server.name,
      description: server.description,
      transport: server.transport,
      command: server.command,
      argsText: server.args.join('\n'),
      envText: mapToLines(server.env, '='),
      url: server.url,
      headersText: mapToLines(server.headers, ': '),
      enabled: server.enabled,
      autoApprove: server.autoApprove,
    });
    setFormError(null);
    setTestResult(null);
    setView('form');
  };

  const buildPayload = ():
    { ok: true; payload: Record<string, unknown> } | { ok: false; error: string } => {
    const name = form.name.trim();
    if (!name) return { ok: false, error: t('mcp.validationName') };
    if (form.transport === 'stdio') {
      const command = form.command.trim();
      if (!command) return { ok: false, error: t('mcp.validationCommand') };
      const args = form.argsText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      if (args.length > LIMITS.mcpArgs) return { ok: false, error: t('mcp.validationArgs') };
      const env = parseKeyValueLines(form.envText, '=', SAFE_ENV_KEY_PATTERN);
      if (!env.ok) return { ok: false, error: t('mcp.validationEnv', { line: env.line }) };
      return {
        ok: true,
        payload: {
          name,
          description: form.description.trim(),
          transport: 'stdio',
          command,
          args,
          env: env.value,
          enabled: form.enabled,
          autoApprove: form.autoApprove,
        },
      };
    }
    const url = form.url.trim();
    if (!validHttpUrl(url)) return { ok: false, error: t('mcp.validationUrl') };
    const headers = parseKeyValueLines(form.headersText, ':', SAFE_HEADER_NAME_PATTERN);
    if (!headers.ok) return { ok: false, error: t('mcp.validationHeader', { line: headers.line }) };
    return {
      ok: true,
      payload: {
        name,
        description: form.description.trim(),
        transport: form.transport,
        url,
        headers: headers.value,
        enabled: form.enabled,
        autoApprove: form.autoApprove,
      },
    };
  };

  const testConnection = async (): Promise<void> => {
    const built = buildPayload();
    if (!built.ok) {
      setFormError(built.error);
      return;
    }
    setFormError(null);
    setTesting(true);
    setTestResult(null);
    try {
      const result = await api<McpTestResult>('/mcp/test', {
        method: 'POST',
        body: { ...built.payload, ...(editing ? { id: editing.id } : {}) },
      });
      setTestResult(result);
    } catch (error) {
      setTestResult({ connected: false, tools: [], error: describeError(t, error) });
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (): Promise<void> => {
    if (saving) return;
    const built = buildPayload();
    if (!built.ok) {
      setFormError(built.error);
      return;
    }
    setFormError(null);
    setSaving(true);
    try {
      const result = await api<{ server: McpServerView }>(
        editing ? `/mcp/${encodeURIComponent(editing.id)}` : '/mcp',
        { method: editing ? 'PUT' : 'POST', body: built.payload },
      );
      replaceServer(result.server);
      toast.push(t('mcp.saved'));
      setEditing(null);
      setView('list');
    } catch (error) {
      setFormError(describeError(t, error));
    } finally {
      setSaving(false);
    }
  };

  const patchServer = async (
    server: McpServerView,
    patch: { enabled?: boolean; autoApprove?: boolean },
    messageKey: string,
  ): Promise<void> => {
    if (busyIds.has(server.id)) return;
    setBusy(server.id, true);
    try {
      const result = await api<{ server: McpServerView }>(`/mcp/${encodeURIComponent(server.id)}`, {
        method: 'PATCH',
        body: patch,
      });
      replaceServer(result.server);
      toast.push(t(messageKey));
    } catch (error) {
      toast.push(describeError(t, error) || t('toast.saveFailed'), 'error');
    } finally {
      setBusy(server.id, false);
    }
  };

  const setBuiltinToolApproval = async (
    toolName: string,
    requiresApproval: boolean,
  ): Promise<void> => {
    if (toolBusy.has(toolName)) return;
    setToolBusy((current) => new Set(current).add(toolName));
    try {
      const result = await api<{ builtin?: McpServerView | null }>(
        `/mcp/builtin/tools/${encodeURIComponent(toolName)}`,
        { method: 'PATCH', body: { requiresApproval } },
      );
      if (result.builtin) setBuiltin(result.builtin);
      toast.push(t('mcp.toolApprovalUpdated'));
    } catch (error) {
      toast.push(describeError(t, error) || t('toast.saveFailed'), 'error');
    } finally {
      setToolBusy((current) => {
        const next = new Set(current);
        next.delete(toolName);
        return next;
      });
    }
  };

  const reconnect = async (server: McpServerView): Promise<void> => {
    if (busyIds.has(server.id)) return;
    setBusy(server.id, true);
    try {
      const result = await api<{ server: McpServerView }>(
        `/mcp/${encodeURIComponent(server.id)}/reconnect`,
        { method: 'POST' },
      );
      replaceServer(result.server);
      toast.push(
        t(result.server.connected ? 'mcp.reconnected' : 'mcp.reconnectFailed'),
        result.server.connected ? 'default' : 'error',
      );
    } catch (error) {
      toast.push(describeError(t, error) || t('toast.loadFailed'), 'error');
    } finally {
      setBusy(server.id, false);
    }
  };

  const confirmDelete = async (): Promise<void> => {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await api<void>(`/mcp/${encodeURIComponent(deleting.id)}`, { method: 'DELETE' });
      setServers((current) => current.filter((item) => item.id !== deleting.id));
      setDeleting(null);
      toast.push(t('mcp.deleted'));
    } catch (error) {
      toast.push(describeError(t, error) || t('toast.deleteFailed'), 'error');
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleBack = (): void => {
    if (saving) return;
    if (view === 'form') {
      setView('list');
      setEditing(null);
    } else {
      onClose();
    }
  };

  const footer =
    view === 'form' ? (
      <>
        <button
          type="button"
          className="btn btn--secondary modal-footer__left"
          onClick={() => void testConnection()}
          disabled={saving || testing}
        >
          {testing && <Spinner size="sm" />}
          <span>{testing ? t('common.testing') : t('mcp.testConnection')}</span>
        </button>
        <button
          type="button"
          className="btn btn--secondary"
          onClick={() => {
            setView('list');
            setEditing(null);
          }}
          disabled={saving}
        >
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          form="mcp-settings-form"
          className="btn btn--primary"
          disabled={saving || testing}
        >
          {saving && <Spinner size="sm" />}
          <span>
            {saving ? t('common.saving') : editing ? t('mcp.saveSubmit') : t('mcp.addSubmit')}
          </span>
        </button>
      </>
    ) : (
      <button type="button" className="btn btn--secondary" onClick={onClose}>
        {t('common.backToChat')}
      </button>
    );

  return (
    <>
      <Modal
        open={open}
        title={
          view === 'form' ? t(editing ? 'mcp.modalEditTitle' : 'mcp.modalAddTitle') : t('mcp.title')
        }
        onClose={handleBack}
        size="xl"
        variant="page"
        pageLeading={pageLeading}
        footer={footer}
      >
        {view === 'list' ? (
          <div className="settings-stack">
            <div className="settings-toolbar">
              <p className="settings-tip">{t('mcp.subtitle')}</p>
              <button type="button" className="btn btn--primary btn--sm" onClick={openCreate}>
                <Plus size={15} aria-hidden="true" />
                {t('mcp.add')}
              </button>
            </div>

            {loading ? (
              <div className="settings-loading">
                <Spinner />
                <span>{t('common.loading')}</span>
              </div>
            ) : (
              <>
                <div className="mcp-settings-list">
                  {builtin && (
                    <article className="mcp-row mcp-builtin-row" data-testid="builtin-mcp-row">
                      <div className="mcp-row__top">
                        <div className="mcp-row__title">
                          <div>
                            <span className="mcp-builtin-row__icon">
                              <Lock size={15} aria-hidden="true" />
                            </span>
                            <strong>{t('mcp.builtinName')}</strong>
                            <span className="tag tag--blue">{t('mcp.builtinBadge')}</span>
                            <span className="tag tag--green">
                              {t('mcp.builtinAlwaysAvailable')}
                            </span>
                          </div>
                          <p>{t('mcp.builtinDescription')}</p>
                        </div>
                      </div>

                      {builtin.localPath && (
                        <div className="mcp-builtin-row__path">
                          <span>{t('mcp.builtinWorkspace')}</span>
                          <code>{builtin.localPath}</code>
                        </div>
                      )}

                      <p className="mcp-builtin-row__approval-hint">
                        {t('mcp.builtinApprovalHint')}
                      </p>

                      {builtin.tools.length > 0 && (
                        <details className="mcp-builtin__tools">
                          <summary>
                            <span>
                              {t('mcp.builtinToolCount', { count: builtin.tools.length })}
                            </span>
                            <ChevronDown size={14} aria-hidden="true" />
                          </summary>
                          <div className="mcp-row__tool-list">
                            {builtin.tools.map((tool) => {
                              const label = t(`mcp.builtinTools.${tool.name}`, {
                                defaultValue: tool.description || tool.name,
                              });
                              const requiresApproval = tool.requiresApproval === true;
                              return (
                                <div
                                  key={tool.name}
                                  className="mcp-row__tool mcp-approval-tool"
                                  data-testid={`builtin-tool-${tool.name}`}
                                >
                                  <div className="mcp-approval-tool__copy">
                                    <div className="mcp-approval-tool__title">
                                      <code>{tool.name}</code>
                                      <span
                                        className={`tag ${
                                          requiresApproval ? 'tag--sand' : 'tag--muted'
                                        }`}
                                      >
                                        {requiresApproval
                                          ? t('mcp.toolApprovalOn')
                                          : t('mcp.toolApprovalOff')}
                                      </span>
                                    </div>
                                    <span className="mcp-approval-tool__label">{label}</span>
                                  </div>
                                  <Switch
                                    checked={requiresApproval}
                                    onChange={(next) =>
                                      void setBuiltinToolApproval(tool.name, next)
                                    }
                                    label={t('mcp.toolApprovalLabel', { tool: label })}
                                    busy={toolBusy.has(tool.name)}
                                  />
                                </div>
                              );
                            })}
                          </div>
                        </details>
                      )}

                      <p className="mcp-builtin-row__note">{t('mcp.builtinImmutable')}</p>
                    </article>
                  )}

                  {servers.map((server) => {
                    const busy = busyIds.has(server.id);
                    const statusText = !server.enabled
                      ? t('mcp.disabledStatus')
                      : server.connected
                        ? t('mcp.connected')
                        : t('mcp.disconnected');
                    const tone = !server.enabled ? 'off' : server.connected ? 'on' : 'error';
                    return (
                      <article
                        key={server.id}
                        className={`mcp-row${server.enabled ? '' : ' mcp-row--disabled'}`}
                      >
                        <div className="mcp-row__top">
                          <div className="mcp-row__title">
                            <div>
                              <strong>{server.name}</strong>
                              <span className="tag tag--muted">
                                {transportLabel(server.transport)}
                              </span>
                            </div>
                            {server.description && <p>{server.description}</p>}
                          </div>
                          <div className="mcp-row__enable">
                            <span className={`status-dot status-dot--${tone}`} />
                            <span>{statusText}</span>
                            <Switch
                              checked={server.enabled}
                              onChange={(next) =>
                                void patchServer(
                                  server,
                                  { enabled: next },
                                  next ? 'mcp.connectedToast' : 'mcp.disabledToast',
                                )
                              }
                              label={`${t('mcp.enableServer')}: ${server.name}`}
                              busy={busy}
                            />
                          </div>
                        </div>

                        {server.error && server.enabled && (
                          <InlineNotice tone="error">
                            <span>
                              {t('mcp.errorLabel')}: {server.error}
                            </span>
                          </InlineNotice>
                        )}

                        {server.enabled && server.tools.length > 0 && (
                          <details className="mcp-row__tools">
                            <summary>
                              <span>
                                {t('mcp.connected')} ·{' '}
                                {t('mcp.toolCount', { count: server.tools.length })}
                              </span>
                              <ChevronDown size={14} aria-hidden="true" />
                            </summary>
                            <div className="mcp-row__tool-list">
                              {server.tools.map((tool) => (
                                <div key={tool.name} className="mcp-row__tool">
                                  <code>{tool.name}</code>
                                  {tool.description && <span>{tool.description}</span>}
                                </div>
                              ))}
                            </div>
                          </details>
                        )}

                        <div className="mcp-row__auto">
                          <label className="check-row">
                            <input
                              type="checkbox"
                              checked={server.autoApprove}
                              disabled={busy}
                              onChange={(event) =>
                                void patchServer(
                                  server,
                                  { autoApprove: event.target.checked },
                                  event.target.checked ? 'mcp.autoOn' : 'mcp.autoOff',
                                )
                              }
                            />
                            <span>{t('mcp.autoApprove')}</span>
                            <span className="mcp-row__auto-hint">{t('mcp.autoApproveHint')}</span>
                          </label>
                          <div className="mcp-row__actions">
                            {server.enabled && (
                              <button
                                type="button"
                                className="btn btn--ghost btn--sm"
                                onClick={() => void reconnect(server)}
                                disabled={busy}
                              >
                                {busy ? (
                                  <Spinner size="sm" />
                                ) : (
                                  <RefreshCw size={13} aria-hidden="true" />
                                )}
                                {t('mcp.reconnect')}
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              onClick={() => openEdit(server)}
                            >
                              <Pencil size={13} aria-hidden="true" />
                              {t('mcp.edit')}
                            </button>
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm btn--ghost-danger"
                              onClick={() => setDeleting(server)}
                            >
                              <Trash2 size={13} aria-hidden="true" />
                              {t('mcp.delete')}
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
                {servers.length === 0 && (
                  <div className="settings-empty">
                    <strong>{t('mcp.emptyTitle')}</strong>
                    <span>{t('mcp.emptyBody')}</span>
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <form
            id="mcp-settings-form"
            className="settings-stack"
            onSubmit={(event) => {
              event.preventDefault();
              void handleSubmit();
            }}
          >
            {formError && <InlineNotice tone="error">{formError}</InlineNotice>}
            {testResult && (
              <InlineNotice tone={testResult.connected ? 'info' : 'error'}>
                {testResult.connected
                  ? t('mcp.testSuccess', { count: testResult.tools.length })
                  : t('mcp.testFailed', {
                      detail: testResult.error || t('mcp.testFailedGeneric'),
                    })}
              </InlineNotice>
            )}

            <div className="form-grid-2">
              <label className="field">
                <span className="field__label">{t('mcp.name')}</span>
                <input
                  className="input"
                  value={form.name}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, name: event.target.value }))
                  }
                  placeholder={t('mcp.namePlaceholder')}
                  maxLength={LIMITS.mcpServerNameChars}
                  autoComplete="off"
                />
              </label>
              <label className="field">
                <span className="field__label">{t('mcp.description')}</span>
                <input
                  className="input"
                  value={form.description}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, description: event.target.value }))
                  }
                  maxLength={LIMITS.mcpDescriptionChars}
                />
              </label>
            </div>

            <div className="field">
              <span className="field__label">{t('mcp.transportLabel')}</span>
              <div className="segmented" role="group" aria-label={t('mcp.transportLabel')}>
                {(['stdio', 'sse', 'streamable-http'] as McpTransport[]).map((transport) => (
                  <button
                    key={transport}
                    type="button"
                    className={`segmented__item${form.transport === transport ? ' segmented__item--active' : ''}`}
                    aria-pressed={form.transport === transport}
                    onClick={() => {
                      setForm((current) => ({ ...current, transport }));
                      setTestResult(null);
                    }}
                  >
                    {transportLabel(transport)}
                  </button>
                ))}
              </div>
            </div>

            {form.transport === 'stdio' ? (
              <>
                <label className="field">
                  <span className="field__label">{t('mcp.command')}</span>
                  <input
                    className="input input--mono"
                    value={form.command}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, command: event.target.value }))
                    }
                    placeholder={t('mcp.commandPlaceholder')}
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
                <label className="field">
                  <span className="field__label">{t('mcp.args')}</span>
                  <textarea
                    className="input textarea textarea--mono"
                    value={form.argsText}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, argsText: event.target.value }))
                    }
                    rows={3}
                    spellCheck={false}
                  />
                  <span className="field__hint">{t('mcp.argsHint')}</span>
                </label>
                <label className="field">
                  <span className="field__label">{t('mcp.env')}</span>
                  <textarea
                    className="input textarea textarea--mono"
                    value={form.envText}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, envText: event.target.value }))
                    }
                    rows={3}
                    spellCheck={false}
                    placeholder="API_KEY=••••••••"
                  />
                  <span className="field__hint">{t('mcp.envHint')}</span>
                </label>
              </>
            ) : (
              <>
                <label className="field">
                  <span className="field__label">{t('mcp.url')}</span>
                  <input
                    className="input input--mono"
                    value={form.url}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, url: event.target.value }))
                    }
                    placeholder={t('mcp.urlPlaceholder')}
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
                <label className="field">
                  <span className="field__label">{t('mcp.headers')}</span>
                  <textarea
                    className="input textarea textarea--mono"
                    value={form.headersText}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, headersText: event.target.value }))
                    }
                    rows={3}
                    spellCheck={false}
                    placeholder="Authorization: Bearer ••••••••"
                  />
                  <span className="field__hint">{t('mcp.headersHint')}</span>
                </label>
              </>
            )}

            <div className="check-stack">
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, enabled: event.target.checked }))
                  }
                />
                <span>{t('mcp.enabledOnCreate')}</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={form.autoApprove}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, autoApprove: event.target.checked }))
                  }
                />
                <span>{t('mcp.autoApproveOnCreate')}</span>
              </label>
            </div>
            <p className="form-note">{t('mcp.secretsNote')}</p>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={deleting !== null}
        title={t('mcp.deleteTitle')}
        confirmLabel={t('mcp.deleteConfirm')}
        onConfirm={() => void confirmDelete()}
        onClose={() => {
          if (!deleteBusy) setDeleting(null);
        }}
        busy={deleteBusy}
      >
        <p>{t('mcp.deleteBody', { name: deleting?.name ?? '' })}</p>
      </ConfirmDialog>
    </>
  );
}
