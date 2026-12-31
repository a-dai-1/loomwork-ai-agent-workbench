import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent, ReactNode } from 'react';
import {
  BookOpen,
  Cable,
  ChevronDown,
  FileJson,
  FileUp,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Table2,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import yaml from 'js-yaml';
import { LIMITS, SAFE_HEADER_NAME_PATTERN } from '@shared/constants';
import type {
  ConnectorAuthType,
  ConnectorCapabilityView,
  ConnectorChangeView,
  ConnectorGeneratedSpec,
  ConnectorSpecPreview,
  ConnectorTestResult,
  ConnectorView,
} from '@shared/connectors';
import type { Locale } from '@shared/types';
import { ApiError, api } from '@/lib/api';
import { describeError } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { getUiPrefs, updateUiPrefs } from '@/lib/prefs';
import { ApiDocumentTable } from './ApiDocumentTable';
import { ConfirmDialog } from './ConfirmDialog';
import { ConnectorDiff } from './ConnectorDiff';
import { ConnectorSpecGenerator } from './ConnectorSpecGenerator';
import { InlineNotice } from './InlineNotice';
import { Modal } from './Modal';
import { Select } from './Select';
import { Spinner } from './Spinner';
import { Switch } from './Switch';
import { useToast } from './toast-context';

interface ConnectorsState {
  connectors: ConnectorView[];
  changes: ConnectorChangeView[];
}

interface ArchivedConnectorHistory {
  connectorId: string;
  connectorName: string;
  changes: ConnectorChangeView[];
}

type ConnectorSettingsView = 'list' | 'form' | 'guide';

function connectorTabKey(id: string): string {
  return `connector:${id}`;
}

function archivedTabKey(id: string): string {
  return `deleted:${id}`;
}

function tabDomId(tabKey: string): string {
  return `connector-tab-${tabKey.replace(/^(connector|deleted):/, '$1-')}`;
}

interface ConnectorFormState {
  name: string;
  description: string;
  baseUrl: string;
  authType: ConnectorAuthType;
  headerName: string;
  credential: string;
  specText: string;
  enabled: boolean;
}

const EMPTY_FORM: ConnectorFormState = {
  name: '',
  description: '',
  baseUrl: '',
  authType: 'bearer',
  headerName: 'X-API-Key',
  credential: '',
  specText: '',
  enabled: true,
};

const VISIBLE_CHANGES = 20;

function previewFromConnector(connector: ConnectorView): ConnectorSpecPreview {
  return {
    title: connector.document.title,
    version: connector.document.version,
    format: connector.document.format,
    baseUrlSuggestion: connector.baseUrl,
    warnings: connector.document.warnings,
    operations: connector.capabilities.map((capability) => ({
      title: capability.title,
      description: capability.description,
      method: capability.method,
      path: capability.path,
      readOnly: capability.readOnly,
      inputSchema: capability.inputSchema,
      parameters: capability.parameters,
      tags: capability.tags,
      requestContentType: capability.requestContentType,
    })),
  };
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

/** Client-side convenience only; the server importer is authoritative. */
function suggestBaseUrl(specText: string): string | null {
  try {
    let root: unknown;
    try {
      root = JSON.parse(specText);
    } catch {
      root = yaml.load(specText, { schema: yaml.JSON_SCHEMA });
    }
    if (typeof root !== 'object' || root === null) return null;
    const doc = root as Record<string, unknown>;
    if (Array.isArray(doc.servers)) {
      const first = doc.servers[0];
      if (typeof first === 'object' && first !== null) {
        const url = (first as Record<string, unknown>).url;
        if (typeof url === 'string' && /^https?:\/\//i.test(url) && !url.includes('{')) {
          return url.replace(/\/+$/, '');
        }
      }
    }
    if (typeof doc.host === 'string' && doc.host.trim()) {
      const scheme =
        Array.isArray(doc.schemes) && typeof doc.schemes[0] === 'string' ? doc.schemes[0] : 'https';
      const basePath = typeof doc.basePath === 'string' ? doc.basePath.trim() : '';
      return `${scheme}://${doc.host.trim()}${basePath}`.replace(/\/+$/, '');
    }
    return null;
  } catch {
    return null;
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

const GUIDE_STEPS = [
  { key: 'step1', Icon: FileJson },
  { key: 'step2', Icon: Cable },
  { key: 'step3', Icon: MessageSquare },
  { key: 'step4', Icon: RotateCcw },
] as const;

interface ConnectorSettingsProps {
  open: boolean;
  onClose: () => void;
  pageLeading?: ReactNode;
}

export function ConnectorSettings({ open, onClose, pageLeading }: ConnectorSettingsProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const locale: Locale = i18n.language === 'zh-CN' ? 'zh-CN' : 'en-US';

  const [connectors, setConnectors] = useState<ConnectorView[]>([]);
  const [changes, setChanges] = useState<ConnectorChangeView[]>([]);
  const [loading, setLoading] = useState(false);
  const [view, setViewState] = useState<ConnectorSettingsView>('list');
  const [guideStep, setGuideStep] = useState(0);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [editing, setEditing] = useState<ConnectorView | null>(null);
  const [form, setForm] = useState<ConnectorFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [testingIds, setTestingIds] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState<ConnectorView | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [rollbackTarget, setRollbackTarget] = useState<ConnectorChangeView | null>(null);
  const [rollbackBusy, setRollbackBusy] = useState(false);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [documentTable, setDocumentTable] = useState<ConnectorSpecPreview | null>(null);
  const [inspectBusy, setInspectBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const wasOpenRef = useRef(false);
  const openGenerationRef = useRef(0);
  const viewRef = useRef<ConnectorSettingsView>('list');

  const setView = useCallback(
    (
      next: ConnectorSettingsView | ((current: ConnectorSettingsView) => ConnectorSettingsView),
    ): void => {
      const resolved = typeof next === 'function' ? next(viewRef.current) : next;
      viewRef.current = resolved;
      setViewState(resolved);
    },
    [],
  );

  const setMembership = useCallback((setter: typeof setBusyIds, id: string, on: boolean) => {
    setter((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const load = useCallback(
    async (silent = false, preferredTabId?: string): Promise<ConnectorsState | null> => {
      if (!silent) setLoading(true);
      try {
        const result = await api<ConnectorsState>('/connectors');
        setConnectors(result.connectors);
        setChanges(result.changes);
        setActiveTabId((current) => {
          const connectorKeys = new Set(result.connectors.map((item) => connectorTabKey(item.id)));
          const knownConnectorIds = new Set(result.connectors.map((item) => item.id));
          const archivedKeys = new Set(
            result.changes
              .filter((change) => !knownConnectorIds.has(change.connectorId))
              .map((change) => archivedTabKey(change.connectorId)),
          );
          const preferred = preferredTabId ?? current;
          if (preferred && (connectorKeys.has(preferred) || archivedKeys.has(preferred))) {
            return preferred;
          }
          if (result.connectors.length > 0) return connectorTabKey(result.connectors[0].id);
          const firstArchived = result.changes.find(
            (change) => !knownConnectorIds.has(change.connectorId),
          );
          return firstArchived ? archivedTabKey(firstArchived.connectorId) : null;
        });
        return result;
      } catch (error) {
        if (!isAbortError(error)) {
          toast.push(describeError(t, error) || t('toast.loadFailed'), 'error');
        }
        return null;
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [t, toast],
  );

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      openGenerationRef.current += 1;
      setGeneratorOpen(false);
      setDocumentTable(null);
      setInspectBusy(false);
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    const generation = ++openGenerationRef.current;
    setView('list');
    setGuideStep(0);
    setEditing(null);
    setFormError('');
    setForm(EMPTY_FORM);
    void load().then(async (result) => {
      if (generation !== openGenerationRef.current || !result || result.connectors.length > 0) {
        return;
      }
      const prefs = await getUiPrefs();
      if (
        generation !== openGenerationRef.current ||
        prefs.connectorGuideSeen ||
        viewRef.current !== 'list'
      ) {
        return;
      }
      setGuideStep(0);
      setView('guide');
      void updateUiPrefs({ connectorGuideSeen: true });
    });
  }, [open, load, setView]);

  const openGuide = (): void => {
    setGuideStep(0);
    setView('guide');
    void updateUiPrefs({ connectorGuideSeen: true });
  };

  const openCreate = (): void => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError('');
    setView('form');
  };

  const openEdit = (connector: ConnectorView): void => {
    setEditing(connector);
    setForm({
      name: connector.name,
      description: connector.description,
      baseUrl: connector.baseUrl,
      authType: connector.authType,
      headerName: connector.headerName || 'X-API-Key',
      credential: '',
      specText: '',
      enabled: connector.enabled,
    });
    setFormError('');
    setView('form');
  };

  const handleFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      if (text.length > LIMITS.connectorSpecChars) {
        toast.push(t('connectors.fileTooLarge', { max: LIMITS.connectorSpecChars }), 'error');
        return;
      }
      const suggestion = suggestBaseUrl(text);
      setForm((current) => ({
        ...current,
        specText: text,
        baseUrl: current.baseUrl.trim() ? current.baseUrl : (suggestion ?? current.baseUrl),
      }));
      toast.push(t('connectors.fileLoaded', { name: file.name }));
    } catch {
      toast.push(t('toast.loadFailed'), 'error');
    }
  };

  const openFormTable = async (): Promise<void> => {
    if (inspectBusy) return;
    const specText = form.specText;
    if (specText.trim()) {
      setInspectBusy(true);
      try {
        const result = await api<{ preview: ConnectorSpecPreview }>('/connectors/inspect', {
          method: 'POST',
          body: { specText },
        });
        setDocumentTable(result.preview);
      } catch (error) {
        let message = describeError(t, error) || t('toast.loadFailed');
        if (error instanceof ApiError && error.code === 'CONNECTOR_SPEC_INVALID' && error.message) {
          message = `${message} ${error.message}`;
        }
        toast.push(message, 'error');
      } finally {
        setInspectBusy(false);
      }
      return;
    }
    if (editing && editing.capabilities.length > 0) {
      setDocumentTable(previewFromConnector(editing));
    }
  };

  const applyGeneratedSpec = (draft: ConnectorGeneratedSpec): void => {
    setForm((current) => ({
      ...current,
      name: current.name.trim()
        ? current.name
        : draft.title.trim().slice(0, LIMITS.connectorNameChars),
      baseUrl: current.baseUrl.trim() ? current.baseUrl : (draft.baseUrlSuggestion ?? ''),
      specText: draft.specText,
    }));
    setFormError('');
    setGeneratorOpen(false);
    toast.push(t('connectors.aiApplied'));
  };

  const handleSubmit = async (): Promise<void> => {
    if (saving) return;
    setFormError('');
    const name = form.name.trim();
    const description = form.description.trim();
    const baseUrl = form.baseUrl.trim();
    const credential = form.credential.trim();
    const specText = form.specText;
    const headerName = form.headerName.trim();
    if (!name) {
      setFormError(t('connectors.nameRequired'));
      return;
    }
    if (!validHttpUrl(baseUrl)) {
      setFormError(t('connectors.baseUrlRequired'));
      return;
    }
    if (form.authType === 'header' && !SAFE_HEADER_NAME_PATTERN.test(headerName)) {
      setFormError(t('connectors.headerRequired'));
      return;
    }
    const typeChanged = editing !== null && editing.authType !== form.authType;
    if (
      form.authType !== 'none' &&
      !credential &&
      (!editing || !editing.hasCredential || typeChanged)
    ) {
      setFormError(t('connectors.credentialRequired'));
      return;
    }
    if (!editing && !specText.trim()) {
      setFormError(t('connectors.specRequired'));
      return;
    }

    const payload: Record<string, unknown> = {
      name,
      description,
      baseUrl,
      authType: form.authType,
      enabled: form.enabled,
    };
    if (form.authType === 'header') payload.headerName = headerName;
    if (credential) payload.credential = credential;
    if (specText.trim()) payload.specText = specText;

    setSaving(true);
    try {
      const result = await api<{ connector: ConnectorView }>(
        editing ? `/connectors/${editing.id}` : '/connectors',
        {
          method: editing ? 'PUT' : 'POST',
          body: payload,
        },
      );
      setSaving(false);
      setEditing(null);
      setView('list');
      await load(true, connectorTabKey(result.connector.id));
      toast.push(t('connectors.saved'));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'CONNECTOR_SPEC_INVALID' && error.message) {
        setFormError(`${describeError(t, error)} ${error.message}`);
      } else {
        setFormError(describeError(t, error));
      }
    } finally {
      setSaving(false);
    }
  };

  const toggleConnector = async (connector: ConnectorView, enabled: boolean): Promise<void> => {
    if (busyIds.has(connector.id) || testingIds.has(connector.id)) return;
    setMembership(setBusyIds, connector.id, true);
    try {
      await api<{ connector: ConnectorView }>(`/connectors/${connector.id}`, {
        method: 'PATCH',
        body: { enabled },
      });
      await load(true);
      toast.push(t(enabled ? 'connectors.enabledToast' : 'connectors.disabledToast'));
    } catch (error) {
      toast.push(describeError(t, error) || t('toast.saveFailed'), 'error');
    } finally {
      setMembership(setBusyIds, connector.id, false);
    }
  };

  const toggleCapability = async (
    connector: ConnectorView,
    capability: ConnectorCapabilityView,
    enabled: boolean,
  ): Promise<void> => {
    if (busyIds.has(connector.id) || testingIds.has(connector.id)) return;
    setMembership(setBusyIds, connector.id, true);
    try {
      await api<{ connector: ConnectorView }>(
        `/connectors/${connector.id}/capabilities/${capability.id}`,
        { method: 'PATCH', body: { enabled } },
      );
      await load(true);
      toast.push(
        t(enabled ? 'connectors.capabilityEnabledToast' : 'connectors.capabilityDisabledToast'),
      );
    } catch (error) {
      toast.push(describeError(t, error) || t('toast.saveFailed'), 'error');
    } finally {
      setMembership(setBusyIds, connector.id, false);
    }
  };

  const testConnector = async (connector: ConnectorView): Promise<void> => {
    if (busyIds.has(connector.id) || testingIds.has(connector.id)) return;
    setMembership(setTestingIds, connector.id, true);
    try {
      const result = await api<ConnectorTestResult>(`/connectors/${connector.id}/test`, {
        method: 'POST',
      });
      if (result.ok) {
        toast.push(
          t('connectors.testOk', {
            status: result.status ?? 0,
            ms: result.latencyMs ?? 0,
          }),
        );
      } else {
        toast.push(
          t('connectors.testFailed', {
            detail: result.detail || result.error || t('connectors.testFailedGeneric'),
          }),
          'error',
        );
      }
      await load(true);
    } catch (error) {
      toast.push(describeError(t, error) || t('toast.loadFailed'), 'error');
      await load(true);
    } finally {
      setMembership(setTestingIds, connector.id, false);
    }
  };

  const toggleCapabilityApproval = async (
    connector: ConnectorView,
    capability: ConnectorCapabilityView,
    requiresApproval: boolean,
  ): Promise<void> => {
    if (busyIds.has(connector.id) || testingIds.has(connector.id)) return;
    setMembership(setBusyIds, connector.id, true);
    try {
      await api<{ connector: ConnectorView }>(
        `/connectors/${connector.id}/capabilities/${capability.id}`,
        { method: 'PATCH', body: { requiresApproval } },
      );
      await load(true);
      toast.push(
        t(
          requiresApproval
            ? 'connectors.capabilityApprovalOnToast'
            : 'connectors.capabilityApprovalOffToast',
        ),
      );
    } catch (error) {
      toast.push(describeError(t, error) || t('toast.saveFailed'), 'error');
    } finally {
      setMembership(setBusyIds, connector.id, false);
    }
  };

  const confirmDelete = async (): Promise<void> => {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await api<void>(`/connectors/${deleting.id}`, { method: 'DELETE' });
      setConnectors((current) => current.filter((item) => item.id !== deleting.id));
      setActiveTabId((current) => (current === connectorTabKey(deleting.id) ? null : current));
      setChanges((current) =>
        current.map((change) =>
          change.connectorId === deleting.id
            ? {
                ...change,
                rollbackAvailable: false,
                rollbackReason: 'connector-unavailable' as const,
              }
            : change,
        ),
      );
      setDeleting(null);
      toast.push(t('connectors.deleted'));
      await load(true);
    } catch (error) {
      toast.push(describeError(t, error) || t('toast.deleteFailed'), 'error');
    } finally {
      setDeleteBusy(false);
    }
  };

  const confirmRollback = async (): Promise<void> => {
    if (!rollbackTarget || rollbackBusy) return;
    setRollbackBusy(true);
    try {
      const result = await api<{ change: ConnectorChangeView }>(
        `/connectors/changes/${rollbackTarget.id}/rollback`,
        { method: 'POST' },
      );
      setChanges((current) =>
        current.map((change) => (change.id === result.change.id ? result.change : change)),
      );
      setRollbackTarget(null);
      toast.push(t('connectors.rollbackDone'));
      await load(true);
    } catch (error) {
      toast.push(describeError(t, error) || t('connectors.rollbackFailedToast'), 'error');
      await load(true);
    } finally {
      setRollbackBusy(false);
    }
  };

  const handleBack = (): void => {
    if (saving) return;
    if (view !== 'list') {
      setView('list');
      if (view === 'form') setEditing(null);
      return;
    }
    onClose();
  };

  const footer =
    view === 'form' ? (
      <>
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
          form="connector-settings-form"
          className="btn btn--primary"
          disabled={saving}
        >
          {saving && <Spinner size="sm" />}
          <span>
            {saving
              ? t('common.saving')
              : editing
                ? t('connectors.saveSubmit')
                : t('connectors.addSubmit')}
          </span>
        </button>
      </>
    ) : view === 'guide' ? (
      <>
        <button
          type="button"
          className="btn btn--secondary modal-footer__left"
          onClick={() => setView('list')}
        >
          {t('connectors.guide.skip')}
        </button>
        <button
          type="button"
          className="btn btn--secondary"
          onClick={() => setGuideStep((step) => Math.max(0, step - 1))}
          disabled={guideStep === 0}
        >
          {t('connectors.guide.back')}
        </button>
        {guideStep < GUIDE_STEPS.length - 1 ? (
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => setGuideStep((step) => Math.min(GUIDE_STEPS.length - 1, step + 1))}
          >
            {t('connectors.guide.next')}
          </button>
        ) : (
          <button type="button" className="btn btn--primary" onClick={openCreate}>
            {t('connectors.guide.start')}
          </button>
        )}
      </>
    ) : (
      <button type="button" className="btn btn--secondary" onClick={onClose}>
        {t('common.backToChat')}
      </button>
    );

  const knownConnectorIds = new Set(connectors.map((connector) => connector.id));
  const archivedGroups = new Map<string, ArchivedConnectorHistory>();
  for (const change of changes) {
    if (knownConnectorIds.has(change.connectorId)) continue;
    const group = archivedGroups.get(change.connectorId);
    if (group) group.changes.push(change);
    else {
      archivedGroups.set(change.connectorId, {
        connectorId: change.connectorId,
        connectorName: change.connectorName,
        changes: [change],
      });
    }
  }
  const archivedTabs = [...archivedGroups.values()];
  const tabKeys = [
    ...connectors.map((connector) => connectorTabKey(connector.id)),
    ...archivedTabs.map((group) => archivedTabKey(group.connectorId)),
  ];
  const hasTabs = tabKeys.length > 0;
  const resolvedActiveTabId =
    activeTabId && tabKeys.includes(activeTabId) ? activeTabId : (tabKeys[0] ?? null);
  const activeConnector =
    connectors.find((connector) => connectorTabKey(connector.id) === resolvedActiveTabId) ?? null;
  const activeArchived =
    archivedTabs.find((group) => archivedTabKey(group.connectorId) === resolvedActiveTabId) ?? null;
  const activeChanges = activeConnector
    ? changes.filter((change) => change.connectorId === activeConnector.id)
    : (activeArchived?.changes ?? []);
  const visibleChanges = activeChanges.slice(0, VISIBLE_CHANGES);
  const activeTabDomId = resolvedActiveTabId ? tabDomId(resolvedActiveTabId) : undefined;

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const nextIndex =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? tabKeys.length - 1
          : event.key === 'ArrowRight'
            ? (index + 1 + tabKeys.length) % tabKeys.length
            : (index - 1 + tabKeys.length) % tabKeys.length;
    const nextTabKey = tabKeys[nextIndex];
    setActiveTabId(nextTabKey);
    document.getElementById(tabDomId(nextTabKey))?.focus();
  };
  const currentGuide = GUIDE_STEPS[guideStep] ?? GUIDE_STEPS[0];
  const CurrentGuideIcon = currentGuide.Icon;

  return (
    <>
      <Modal
        open={open}
        title={
          view === 'form'
            ? t(editing ? 'connectors.modalEditTitle' : 'connectors.modalAddTitle')
            : view === 'guide'
              ? t('connectors.guide.title')
              : t('connectors.title')
        }
        onClose={handleBack}
        size="xl"
        variant="page"
        pageLeading={pageLeading}
        footer={footer}
      >
        {view === 'list' ? (
          <div className="settings-stack connector-settings">
            <div className="settings-toolbar">
              <p className="settings-tip">{t('connectors.subtitle')}</p>
              <button type="button" className="btn btn--secondary btn--sm" onClick={openGuide}>
                <BookOpen size={15} aria-hidden="true" />
                {t('connectors.guide.open')}
              </button>
              <button type="button" className="btn btn--primary btn--sm" onClick={openCreate}>
                <Plus size={15} aria-hidden="true" />
                {t('connectors.add')}
              </button>
            </div>

            {loading ? (
              <div className="settings-loading">
                <Spinner />
                <span>{t('common.loading')}</span>
              </div>
            ) : !hasTabs ? (
              <div className="settings-empty">
                <Cable size={22} aria-hidden="true" />
                <strong>{t('connectors.emptyTitle')}</strong>
                <span>{t('connectors.emptyBody')}</span>
              </div>
            ) : (
              <>
                <div
                  className="connector-tabs"
                  role="tablist"
                  aria-label={t('connectors.tabListLabel')}
                >
                  {connectors.map((connector, index) => {
                    const key = connectorTabKey(connector.id);
                    const selected = resolvedActiveTabId === key;
                    return (
                      <button
                        key={key}
                        id={tabDomId(key)}
                        type="button"
                        role="tab"
                        className={`connector-tab${selected ? ' connector-tab--active' : ''}`}
                        aria-selected={selected}
                        aria-controls="connector-active-panel"
                        aria-label={t('connectors.tabAria', {
                          name: connector.name,
                          count: connector.capabilities.length,
                        })}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => setActiveTabId(key)}
                        onKeyDown={(event) => handleTabKeyDown(event, index)}
                      >
                        <span
                          className={`status-dot status-dot--${connector.enabled ? 'on' : 'off'}`}
                          aria-hidden="true"
                        />
                        <span className="connector-tab__label">{connector.name}</span>
                        <span className="connector-tab__count" aria-hidden="true">
                          {connector.capabilities.length}
                        </span>
                      </button>
                    );
                  })}
                  {archivedTabs.map((group, archivedIndex) => {
                    const key = archivedTabKey(group.connectorId);
                    const selected = resolvedActiveTabId === key;
                    return (
                      <button
                        key={key}
                        id={tabDomId(key)}
                        type="button"
                        role="tab"
                        className={`connector-tab connector-tab--archived${
                          selected ? ' connector-tab--active' : ''
                        }`}
                        aria-selected={selected}
                        aria-controls="connector-active-panel"
                        tabIndex={selected ? 0 : -1}
                        onClick={() => setActiveTabId(key)}
                        onKeyDown={(event) =>
                          handleTabKeyDown(event, connectors.length + archivedIndex)
                        }
                      >
                        <span className="status-dot status-dot--off" aria-hidden="true" />
                        <span className="connector-tab__label">{group.connectorName}</span>
                        <span className="connector-tab__archived">
                          {t('connectors.deletedBadge')}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div
                  className="connector-tab-panel"
                  id="connector-active-panel"
                  role="tabpanel"
                  aria-labelledby={activeTabDomId}
                >
                  {activeConnector ? (
                    <div className="mcp-settings-list">
                      {connectors
                        .filter((connector) => connector.id === activeConnector.id)
                        .map((connector) => {
                          const rowBusy = busyIds.has(connector.id) || testingIds.has(connector.id);
                          const testing = testingIds.has(connector.id);
                          const writes = connector.capabilities.filter(
                            (capability) => !capability.readOnly,
                          );
                          const reads = connector.capabilities.filter(
                            (capability) => capability.readOnly,
                          );
                          return (
                            <article
                              key={connector.id}
                              className={`mcp-row connector-row${connector.enabled ? '' : ' mcp-row--disabled'}`}
                              data-testid={`connector-row-${connector.id}`}
                            >
                              <div className="mcp-row__top">
                                <div className="mcp-row__title">
                                  <div>
                                    <strong>{connector.name}</strong>
                                    <span className="tag tag--muted">
                                      {connector.authType === 'bearer'
                                        ? t('connectors.authBearer')
                                        : connector.authType === 'header'
                                          ? `${t('connectors.authHeader')} · ${connector.headerName}`
                                          : t('connectors.authNone')}
                                    </span>
                                    {connector.hasCredential && (
                                      <span className="tag tag--green">
                                        {t('connectors.credentialStored')}
                                      </span>
                                    )}
                                  </div>
                                  {connector.description && <p>{connector.description}</p>}
                                  <div className="connector-row__meta">
                                    <span>
                                      {t('connectors.baseUrlLabel')}:{' '}
                                      <code>{connector.baseUrl}</code>
                                    </span>
                                    <span>
                                      {connector.lastTest
                                        ? connector.lastTest.ok
                                          ? t('connectors.lastTestOk', {
                                              status: connector.lastTest.status ?? 0,
                                            })
                                          : `${t('connectors.lastTestFailed')}${
                                              connector.lastTest.detail
                                                ? ` · ${connector.lastTest.detail}`
                                                : ''
                                            }`
                                        : t('connectors.lastTestNone')}
                                    </span>
                                  </div>
                                </div>
                                <div className="mcp-row__enable">
                                  <span
                                    className={`status-dot status-dot--${connector.enabled ? 'on' : 'off'}`}
                                  />
                                  <span>
                                    {connector.enabled
                                      ? t('connectors.connectorEnabled')
                                      : t('connectors.connectorDisabled')}
                                  </span>
                                  <Switch
                                    checked={connector.enabled}
                                    onChange={(next) => void toggleConnector(connector, next)}
                                    label={`${t('connectors.enableConnector')}: ${connector.name}`}
                                    busy={rowBusy}
                                  />
                                </div>
                              </div>

                              <div className="connector-doc">
                                <span>{t('connectors.document')}</span>
                                <strong>
                                  {t('connectors.documentTitle', {
                                    title: connector.document.title,
                                    version: connector.document.version,
                                    format: connector.document.format,
                                  })}
                                </strong>
                                <code title={connector.document.hash}>
                                  {t('connectors.documentHash', {
                                    hash: connector.document.hash.slice(0, 12),
                                  })}
                                </code>
                                <span>
                                  {t('connectors.documentImported', {
                                    date: formatDateTime(connector.document.importedAt, locale),
                                  })}
                                </span>
                                <button
                                  type="button"
                                  className="btn btn--secondary btn--sm connector-doc__table"
                                  onClick={() => setDocumentTable(previewFromConnector(connector))}
                                >
                                  <Table2 size={13} aria-hidden="true" />
                                  {t('connectors.viewTable')}
                                </button>
                              </div>

                              {connector.document.warnings.length > 0 && (
                                <details className="mcp-row__tools connector-warnings">
                                  <summary>
                                    <span>
                                      {t('connectors.documentWarnings', {
                                        count: connector.document.warnings.length,
                                      })}
                                    </span>
                                    <ChevronDown size={14} aria-hidden="true" />
                                  </summary>
                                  <ul className="connector-warning-list">
                                    {connector.document.warnings.map((warning, index) => (
                                      <li key={`${connector.id}-warning-${index}`}>{warning}</li>
                                    ))}
                                  </ul>
                                </details>
                              )}

                              <section className="connector-capabilities">
                                <div className="connector-section-heading">
                                  <strong>
                                    {t('connectors.capabilities', {
                                      count: connector.capabilities.length,
                                    })}
                                  </strong>
                                  <span>{t('connectors.capabilitiesHint')}</span>
                                </div>
                                {connector.capabilities.length === 0 ? (
                                  <p className="connector-muted">
                                    {t('connectors.noCapabilities')}
                                  </p>
                                ) : (
                                  <>
                                    {[
                                      {
                                        key: 'read',
                                        label: t('connectors.readGroup'),
                                        items: reads,
                                      },
                                      {
                                        key: 'write',
                                        label: t('connectors.writeGroup'),
                                        items: writes,
                                      },
                                    ].map((group) =>
                                      group.items.length === 0 ? null : (
                                        <div className="connector-cap-group" key={group.key}>
                                          <div className="connector-cap-group__head">
                                            <span>{group.label}</span>
                                            <span>{group.items.length}</span>
                                          </div>
                                          {group.items.map((capability) => (
                                            <div
                                              className="connector-cap"
                                              key={capability.id}
                                              data-testid={`connector-capability-${capability.id}`}
                                            >
                                              <div className="connector-cap__main">
                                                <div className="connector-cap__title">
                                                  <span
                                                    className={`connector-method connector-method--${capability.method.toLowerCase()}`}
                                                  >
                                                    {capability.method}
                                                  </span>
                                                  <code>{capability.path}</code>
                                                  <span
                                                    className={`tag ${
                                                      capability.readOnly
                                                        ? 'tag--green'
                                                        : 'tag--sand'
                                                    }`}
                                                  >
                                                    {capability.readOnly
                                                      ? t('connectors.readOnlyBadge')
                                                      : t('connectors.writeBadge')}
                                                  </span>
                                                  <span
                                                    className={`tag ${
                                                      capability.requiresApproval
                                                        ? 'tag--sand'
                                                        : 'tag--muted'
                                                    }`}
                                                  >
                                                    {capability.requiresApproval
                                                      ? t('connectors.approvalRequiredBadge')
                                                      : t('connectors.approvalNotRequiredBadge')}
                                                  </span>
                                                  {!capability.enabled && (
                                                    <span className="tag tag--muted">
                                                      {t('connectors.capabilityDisabledBadge')}
                                                    </span>
                                                  )}
                                                </div>
                                                <p className="connector-cap__name">
                                                  <strong>{capability.title}</strong>
                                                  {capability.description && (
                                                    <span>{capability.description}</span>
                                                  )}
                                                </p>
                                                <div className="connector-cap__meta">
                                                  <span>
                                                    {capability.readOnly
                                                      ? capability.requiresApproval
                                                        ? t('connectors.capabilityReadApprovalHint')
                                                        : t('connectors.capabilityReadHint')
                                                      : capability.requiresApproval
                                                        ? t(
                                                            'connectors.capabilityWriteApprovalHint',
                                                          )
                                                        : t('connectors.capabilityWriteHint')}
                                                  </span>
                                                  {!capability.readOnly && (
                                                    <>
                                                      <span>
                                                        {capability.verifyCapabilityName
                                                          ? t('connectors.verifyWith', {
                                                              capability:
                                                                capability.verifyCapabilityName,
                                                            })
                                                          : t('connectors.verifyNone')}
                                                      </span>
                                                      {capability.verifyCapabilityName &&
                                                        capability.verifyFields.length > 0 && (
                                                          <span>
                                                            {t('connectors.verifyFields', {
                                                              fields:
                                                                capability.verifyFields.join(', '),
                                                            })}
                                                          </span>
                                                        )}
                                                      <span>
                                                        {capability.rollbackExpected
                                                          ? t('connectors.rollbackExpected')
                                                          : t('connectors.rollbackNotExpected')}
                                                      </span>
                                                    </>
                                                  )}
                                                </div>
                                              </div>
                                              <div className="connector-cap__controls">
                                                <div className="connector-cap__control">
                                                  <span>{t('connectors.availableLabel')}</span>
                                                  <Switch
                                                    checked={capability.enabled}
                                                    onChange={(next) =>
                                                      void toggleCapability(
                                                        connector,
                                                        capability,
                                                        next,
                                                      )
                                                    }
                                                    label={`${t('connectors.enableCapability')}: ${capability.title}`}
                                                    busy={rowBusy}
                                                  />
                                                </div>
                                                <div className="connector-cap__control">
                                                  <span>
                                                    {t('connectors.requiresApprovalLabel')}
                                                  </span>
                                                  <Switch
                                                    checked={capability.requiresApproval}
                                                    onChange={(next) =>
                                                      void toggleCapabilityApproval(
                                                        connector,
                                                        capability,
                                                        next,
                                                      )
                                                    }
                                                    label={`${t('connectors.requiresApprovalLabel')}: ${capability.title}`}
                                                    busy={rowBusy}
                                                  />
                                                </div>
                                              </div>
                                            </div>
                                          ))}
                                        </div>
                                      ),
                                    )}
                                  </>
                                )}
                              </section>

                              <div className="mcp-row__actions connector-row__actions">
                                <button
                                  type="button"
                                  className="btn btn--ghost btn--sm"
                                  onClick={() => void testConnector(connector)}
                                  disabled={rowBusy}
                                >
                                  {testing ? (
                                    <Spinner size="sm" />
                                  ) : (
                                    <RefreshCw size={13} aria-hidden="true" />
                                  )}
                                  {t('connectors.test')}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn--ghost btn--sm"
                                  onClick={() => openEdit(connector)}
                                  disabled={rowBusy}
                                >
                                  <Pencil size={13} aria-hidden="true" />
                                  {t('connectors.edit')}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn--ghost btn--sm btn--ghost-danger"
                                  onClick={() => setDeleting(connector)}
                                  disabled={rowBusy}
                                >
                                  <Trash2 size={13} aria-hidden="true" />
                                  {t('connectors.delete')}
                                </button>
                              </div>
                            </article>
                          );
                        })}
                    </div>
                  ) : activeArchived ? (
                    <InlineNotice tone="info">{t('connectors.archivedNotice')}</InlineNotice>
                  ) : null}

                  <section className="connector-changes" data-testid="connector-changes">
                    <div className="connector-section-heading">
                      <strong>{t('connectors.changes', { count: activeChanges.length })}</strong>
                      <span>{t('connectors.changesHint')}</span>
                    </div>
                    {activeChanges.length === 0 ? (
                      <p className="connector-changes__empty">{t('connectors.noChanges')}</p>
                    ) : (
                      <div className="connector-change-list">
                        {visibleChanges.map((change) => (
                          <article className="connector-change" key={change.id}>
                            <div className="connector-change__head">
                              <div>
                                <strong>{change.connectorName}</strong>
                                <span className="connector-change__title">
                                  {t('connectors.changeTitle', {
                                    capability: change.capabilityTitle,
                                  })}
                                </span>
                              </div>
                              <span
                                className={`tag connector-status connector-status--${change.status}`}
                              >
                                {t(`connectors.statusLabel.${change.status}`)}
                              </span>
                            </div>
                            <div className="connector-change__meta">
                              <span>
                                {t('connectors.changeBy', {
                                  actor: change.actorName,
                                  source:
                                    change.source === 'agent'
                                      ? t('connectors.sourceAgent')
                                      : t('connectors.sourceUi'),
                                  time: formatDateTime(change.createdAt, locale),
                                })}
                              </span>
                              <span>
                                {t('connectors.fieldCount', { count: change.fields.length })}
                              </span>
                            </div>
                            <ConnectorDiff fields={change.fields} />
                            <div className="connector-change__verify">
                              <span className="connector-change__label">
                                {t('connectors.verifyLabel')}
                              </span>
                              <span
                                className={`connector-verify connector-verify--${change.verification.status}`}
                              >
                                {t(`connectors.verifyStatus.${change.verification.status}`)}
                              </span>
                              <span>{change.verification.detail}</span>
                            </div>
                            <div className="connector-change__foot">
                              <div className="connector-rollback-notes">
                                {change.rollbackAvailable && change.rollbackExpiresAt && (
                                  <span className="connector-rollback-note connector-rollback-note--available">
                                    {t('connectors.rollbackAvailableUntil', {
                                      time: formatDateTime(change.rollbackExpiresAt, locale),
                                    })}
                                  </span>
                                )}
                                {!change.rollbackAvailable && change.rollbackReason && (
                                  <span className="connector-rollback-note">
                                    {t('connectors.rollbackUnavailable')} ·{' '}
                                    {t(`connectors.rollbackReason.${change.rollbackReason}`)}
                                  </span>
                                )}
                                {change.rolledBackAt && (
                                  <span className="connector-rollback-note">
                                    {t('connectors.rolledBackBy', {
                                      actor: change.rolledBackBy ?? '',
                                      time: formatDateTime(change.rolledBackAt, locale),
                                    })}
                                  </span>
                                )}
                              </div>
                              {change.rollbackAvailable && (
                                <button
                                  type="button"
                                  className="btn btn--secondary btn--sm"
                                  onClick={() => setRollbackTarget(change)}
                                >
                                  <RotateCcw size={13} aria-hidden="true" />
                                  {t('connectors.rollback')}
                                </button>
                              )}
                            </div>
                          </article>
                        ))}
                        {activeChanges.length > visibleChanges.length && (
                          <p className="connector-muted">
                            {t('connectors.moreChanges', {
                              shown: visibleChanges.length,
                              total: activeChanges.length,
                            })}
                          </p>
                        )}
                      </div>
                    )}
                  </section>
                </div>
              </>
            )}
          </div>
        ) : view === 'guide' ? (
          <div className="connector-guide">
            <nav className="connector-guide__steps" aria-label={t('connectors.guide.title')}>
              {GUIDE_STEPS.map((step, index) => (
                <button
                  key={step.key}
                  type="button"
                  className={`connector-guide__step${
                    index === guideStep ? ' connector-guide__step--active' : ''
                  }${index < guideStep ? ' connector-guide__step--done' : ''}`}
                  aria-current={index === guideStep ? 'step' : undefined}
                  onClick={() => setGuideStep(index)}
                >
                  <span className="connector-guide__number">{index + 1}</span>
                  <span className="connector-guide__step-title">
                    {t(`connectors.guide.${step.key}Title`)}
                  </span>
                </button>
              ))}
            </nav>

            <section className="connector-guide__card" aria-live="polite">
              <span className="connector-guide__icon">
                <CurrentGuideIcon size={24} aria-hidden="true" />
              </span>
              <div className="connector-guide__copy">
                <span className="connector-guide__eyebrow">
                  {t('connectors.guide.stepLabel', {
                    current: guideStep + 1,
                    total: GUIDE_STEPS.length,
                  })}
                </span>
                <h3>{t(`connectors.guide.${currentGuide.key}Title`)}</h3>
                <p>{t(`connectors.guide.${currentGuide.key}Body`)}</p>
                <InlineNotice tone="info">
                  {t(`connectors.guide.${currentGuide.key}Tip`)}
                </InlineNotice>
              </div>
            </section>
          </div>
        ) : (
          <form
            id="connector-settings-form"
            className="settings-stack connector-form"
            onSubmit={(event) => {
              event.preventDefault();
              void handleSubmit();
            }}
          >
            {formError && <InlineNotice tone="error">{formError}</InlineNotice>}

            <div className="form-grid-2">
              <label className="field">
                <span className="field__label">{t('connectors.name')}</span>
                <input
                  className="input"
                  value={form.name}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, name: event.target.value }))
                  }
                  placeholder={t('connectors.namePlaceholder')}
                  maxLength={LIMITS.connectorNameChars}
                  autoComplete="off"
                />
              </label>
              <label className="field">
                <span className="field__label">{t('connectors.description')}</span>
                <input
                  className="input"
                  value={form.description}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, description: event.target.value }))
                  }
                  maxLength={LIMITS.connectorDescriptionChars}
                />
              </label>
            </div>

            <label className="field">
              <span className="field__label">{t('connectors.baseUrl')}</span>
              <input
                className="input input--mono"
                value={form.baseUrl}
                onChange={(event) =>
                  setForm((current) => ({ ...current, baseUrl: event.target.value }))
                }
                placeholder={t('connectors.baseUrlPlaceholder')}
                spellCheck={false}
                autoComplete="off"
              />
              <span className="field__hint">{t('connectors.baseUrlHint')}</span>
            </label>

            <div className="form-grid-2">
              <label className="field">
                <span className="field__label">{t('connectors.authType')}</span>
                <Select
                  wrapperClassName="select-shell--block"
                  value={form.authType}
                  aria-label={t('connectors.authType')}
                  onChange={(event) => {
                    const authType = event.target.value as ConnectorAuthType;
                    setForm((current) => ({
                      ...current,
                      authType,
                      headerName: current.headerName.trim() ? current.headerName : 'X-API-Key',
                    }));
                  }}
                >
                  <option value="none">{t('connectors.authNone')}</option>
                  <option value="bearer">{t('connectors.authBearer')}</option>
                  <option value="header">{t('connectors.authHeader')}</option>
                </Select>
              </label>
              {form.authType === 'header' && (
                <label className="field">
                  <span className="field__label">{t('connectors.headerName')}</span>
                  <input
                    className="input input--mono"
                    value={form.headerName}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, headerName: event.target.value }))
                    }
                    placeholder={t('connectors.headerNamePlaceholder')}
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
              )}
            </div>

            {form.authType !== 'none' && (
              <label className="field">
                <span className="field__label">{t('connectors.credential')}</span>
                <input
                  className="input"
                  type="password"
                  value={form.credential}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, credential: event.target.value }))
                  }
                  placeholder={
                    editing && editing.authType === form.authType
                      ? t('connectors.credentialPlaceholderEdit')
                      : t('connectors.credentialPlaceholderNew')
                  }
                  autoComplete="new-password"
                  spellCheck={false}
                  maxLength={LIMITS.connectorCredentialChars}
                />
                <span className="field__hint">{t('connectors.credentialNote')}</span>
              </label>
            )}

            <div className="field">
              <div className="connector-doc-field__head">
                <span className="field__label">{t('connectors.document')}</span>
                <div className="connector-doc-field__actions">
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => void openFormTable()}
                    disabled={
                      inspectBusy ||
                      !(
                        form.specText.trim().length > 0 ||
                        (editing !== null && editing.capabilities.length > 0)
                      )
                    }
                  >
                    {inspectBusy ? <Spinner size="sm" /> : <Table2 size={13} aria-hidden="true" />}
                    {t('connectors.viewTable')}
                  </button>
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => setGeneratorOpen(true)}
                  >
                    <Sparkles size={13} aria-hidden="true" />
                    {t('connectors.aiGenerate')}
                  </button>
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <FileUp size={13} aria-hidden="true" />
                    {t('connectors.loadFile')}
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="sr-only"
                    accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml,text/x-yaml"
                    tabIndex={-1}
                    aria-label={t('connectors.loadFile')}
                    onChange={(event) => void handleFile(event)}
                  />
                </div>
              </div>
              <textarea
                className="input textarea textarea--mono connector-spec"
                aria-label={t('connectors.document')}
                value={form.specText}
                onChange={(event) =>
                  setForm((current) => ({ ...current, specText: event.target.value }))
                }
                rows={8}
                spellCheck={false}
                placeholder={t('connectors.documentHint')}
                maxLength={LIMITS.connectorSpecChars}
              />
              <span className="field__hint">
                {editing ? t('connectors.documentEditHint') : t('connectors.documentHint')}
              </span>
              {editing && (
                <span className="field__hint">
                  {t('connectors.currentDocument', {
                    title: editing.document.title,
                    version: editing.document.version,
                  })}
                </span>
              )}
            </div>

            <div className="check-stack">
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, enabled: event.target.checked }))
                  }
                />
                <span>{t('connectors.enableConnector')}</span>
              </label>
            </div>
          </form>
        )}
      </Modal>

      <ConnectorSpecGenerator
        open={generatorOpen}
        onClose={() => setGeneratorOpen(false)}
        onUse={applyGeneratedSpec}
      />

      <Modal
        open={documentTable !== null}
        title={t('connectors.tableTitle')}
        onClose={() => setDocumentTable(null)}
        size="xl"
        footer={
          <button
            type="button"
            className="btn btn--secondary"
            onClick={() => setDocumentTable(null)}
          >
            {t('common.close')}
          </button>
        }
      >
        {documentTable && (
          <div className="api-doc-preview">
            <div className="api-doc-preview__head">
              <div>
                <strong>{documentTable.title}</strong>
                <span className="api-doc-preview__meta">
                  v{documentTable.version} · {documentTable.format}
                </span>
              </div>
              <div className="api-doc-preview__meta">
                <span>
                  {t('connectors.table.operationSummary', {
                    count: documentTable.operations.length,
                  })}
                </span>
                {documentTable.baseUrlSuggestion && <code>{documentTable.baseUrlSuggestion}</code>}
              </div>
            </div>
            {documentTable.warnings.length > 0 && (
              <details className="mcp-row__tools connector-warnings">
                <summary>
                  <span>
                    {t('connectors.documentWarnings', {
                      count: documentTable.warnings.length,
                    })}
                  </span>
                  <ChevronDown size={14} aria-hidden="true" />
                </summary>
                <ul className="connector-warning-list">
                  {documentTable.warnings.map((warning, index) => (
                    <li key={`${index}-${warning}`}>{warning}</li>
                  ))}
                </ul>
              </details>
            )}
            <ApiDocumentTable operations={documentTable.operations} />
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={deleting !== null}
        title={t('connectors.deleteTitle')}
        confirmLabel={t('connectors.deleteConfirm')}
        onConfirm={() => void confirmDelete()}
        onClose={() => {
          if (!deleteBusy) setDeleting(null);
        }}
        busy={deleteBusy}
      >
        <p>{t('connectors.deleteBody', { name: deleting?.name ?? '' })}</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={rollbackTarget !== null}
        title={t('connectors.rollbackTitle')}
        confirmLabel={t('connectors.rollbackConfirm')}
        onConfirm={() => void confirmRollback()}
        onClose={() => {
          if (!rollbackBusy) setRollbackTarget(null);
        }}
        busy={rollbackBusy}
      >
        {rollbackTarget && (
          <>
            <p>{t('connectors.rollbackBody', { connector: rollbackTarget.connectorName })}</p>
            <strong className="confirm-name">{rollbackTarget.capabilityTitle}</strong>
            <ConnectorDiff fields={rollbackTarget.fields} />
          </>
        )}
      </ConfirmDialog>
    </>
  );
}
