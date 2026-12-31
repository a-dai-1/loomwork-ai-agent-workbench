import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { ChevronDown, ChevronRight, FileText, FileUp, FolderOpen, Sparkles, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LIMITS } from '@shared/constants';
import type { ConnectorGeneratedSpec, ConnectorSourceDocument } from '@shared/connectors';
import type { ProvidersState } from '@shared/types';
import { ApiError, api } from '@/lib/api';
import { describeError } from '@/lib/errors';
import { ApiDocumentTable } from './ApiDocumentTable';
import { InlineNotice } from './InlineNotice';
import { Modal } from './Modal';
import { Spinner } from './Spinner';

type GeneratorStep = 'input' | 'generating' | 'review';

const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  'vendor',
  'target',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.cache',
  '.parcel-cache',
  '__pycache__',
  '.venv',
  'venv',
  '.tox',
  '.mypy_cache',
  '.pytest_cache',
  '.idea',
  '.vs',
]);

const BLOCKED_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'ico',
  'svg',
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'zip',
  'gz',
  'tgz',
  'tar',
  'rar',
  '7z',
  'exe',
  'dll',
  'so',
  'dylib',
  'class',
  'jar',
  'war',
  'wasm',
  'mp3',
  'mp4',
  'mov',
  'avi',
  'mkv',
  'woff',
  'woff2',
  'ttf',
  'otf',
  'eot',
  'db',
  'sqlite',
  'sqlite3',
  'bin',
  'dat',
]);

function extensionOf(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? name;
  const index = base.lastIndexOf('.');
  return index > 0 ? base.slice(index + 1).toLowerCase() : '';
}

function isIgnoredPath(name: string): boolean {
  const segments = name.replace(/\\/g, '/').split('/');
  return segments.some((segment) => IGNORED_DIRECTORIES.has(segment.toLowerCase()));
}

interface ConnectorSpecGeneratorProps {
  open: boolean;
  onClose: () => void;
  onUse: (draft: ConnectorGeneratedSpec) => void;
}

/**
 * Multi-step modal: upload or paste source material, call the configured
 * model, review the imported OpenAPI table, then explicitly apply it.
 */
export function ConnectorSpecGenerator({ open, onClose, onUse }: ConnectorSpecGeneratorProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<GeneratorStep>('input');
  const [sources, setSources] = useState<ConnectorSourceDocument[]>([]);
  const [pasted, setPasted] = useState('');
  const [instructions, setInstructions] = useState('');
  const [skippedCount, setSkippedCount] = useState(0);
  const [providerState, setProviderState] = useState<ProvidersState | null>(null);
  const [providerLoading, setProviderLoading] = useState(false);
  const [providerError, setProviderError] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<ConnectorGeneratedSpec | null>(null);
  const [showRaw, setShowRaw] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      return;
    }
    setStep('input');
    setSources([]);
    setPasted('');
    setInstructions('');
    setSkippedCount(0);
    setError('');
    setDraft(null);
    setShowRaw(false);
    setProviderState(null);
    setProviderError(false);
    setProviderLoading(true);
    let cancelled = false;
    api<ProvidersState>('/providers')
      .then((state) => {
        if (!cancelled) setProviderState(state);
      })
      .catch(() => {
        if (!cancelled) setProviderError(true);
      })
      .finally(() => {
        if (!cancelled) setProviderLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const input = folderInputRef.current;
    if (input) {
      input.setAttribute('webkitdirectory', '');
      input.setAttribute('directory', '');
    }
  }, [open]);

  const activeProvider =
    providerState?.providers.find((provider) => provider.id === providerState.activeProviderId) ??
    null;
  const activeModel =
    activeProvider && providerState
      ? providerState.activeModel && activeProvider.models.includes(providerState.activeModel)
        ? providerState.activeModel
        : activeProvider.defaultModel
      : null;
  const modelReady = Boolean(activeProvider && activeModel);
  const totalChars =
    sources.reduce((sum, source) => sum + source.content.length, 0) + pasted.length;
  const hasPasted = pasted.trim().length > 0;
  const hasSource = sources.length > 0 || hasPasted;
  const sourceCount = sources.length + (hasPasted ? 1 : 0);
  const tooLarge =
    sourceCount > LIMITS.connectorSourceFiles ||
    totalChars > LIMITS.connectorSourceChars ||
    sources.some((source) => source.content.length > LIMITS.connectorSourceFileChars) ||
    pasted.length > LIMITS.connectorSourceFileChars;
  const limitValues = {
    files: LIMITS.connectorSourceFiles,
    perFile: LIMITS.connectorSourceFileChars.toLocaleString(),
    total: LIMITS.connectorSourceChars.toLocaleString(),
  };

  const addFiles = async (files: File[]): Promise<void> => {
    if (files.length === 0) return;
    const nextSources = [...sources];
    let total = sources.reduce((sum, source) => sum + source.content.length, 0) + pasted.length;
    let skipped = 0;
    for (const file of files) {
      const rawName = file.webkitRelativePath || file.name;
      const name = rawName.length > 300 ? rawName.slice(rawName.length - 300) : rawName;
      if (
        file.size === 0 ||
        file.size > LIMITS.connectorSourceFileChars * 4 ||
        isIgnoredPath(rawName) ||
        BLOCKED_EXTENSIONS.has(extensionOf(rawName)) ||
        nextSources.some((source) => source.name === name) ||
        nextSources.length + (hasPasted ? 1 : 0) >= LIMITS.connectorSourceFiles
      ) {
        skipped += 1;
        continue;
      }
      let text: string;
      try {
        text = await file.text();
      } catch {
        skipped += 1;
        continue;
      }
      if (
        text.length === 0 ||
        text.includes('\u0000') ||
        text.length > LIMITS.connectorSourceFileChars ||
        total + text.length > LIMITS.connectorSourceChars
      ) {
        skipped += 1;
        continue;
      }
      nextSources.push({ name, content: text });
      total += text.length;
    }
    setSources(nextSources);
    setSkippedCount(skipped);
    setError('');
  };

  const handleFileInput = (event: ChangeEvent<HTMLInputElement>): void => {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    input.value = '';
    void addFiles(files);
  };

  const removeSource = (index: number): void => {
    setSources((current) => current.filter((_, itemIndex) => itemIndex !== index));
    setSkippedCount(0);
  };

  const stopGeneration = (): void => {
    abortRef.current?.abort();
    abortRef.current = null;
    setError('');
    setStep('input');
  };

  const handleClose = (): void => {
    if (step === 'generating') {
      abortRef.current?.abort();
      abortRef.current = null;
    }
    onClose();
  };

  const generate = async (): Promise<void> => {
    if (step === 'generating' || !modelReady || !hasSource || tooLarge) return;
    const allSources: ConnectorSourceDocument[] = [...sources];
    if (hasPasted) {
      allSources.push({ name: t('connectors.aiPastedSourceName'), content: pasted });
    }
    setError('');
    setStep('generating');
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const result = await api<{ draft: ConnectorGeneratedSpec }>('/connectors/generate', {
        method: 'POST',
        body: {
          sources: allSources,
          ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
        },
        signal: controller.signal,
        timeoutMs: LIMITS.connectorAiTimeoutMs,
      });
      if (controller.signal.aborted) return;
      setDraft(result.draft);
      setShowRaw(false);
      setStep('review');
    } catch (caught) {
      if (controller.signal.aborted) return;
      let message = describeError(t, caught) || t('errors.UNKNOWN');
      if (
        caught instanceof ApiError &&
        caught.message &&
        ['CONNECTOR_AI_INVALID', 'CONNECTOR_AI_EMPTY', 'CONNECTOR_SPEC_INVALID'].includes(
          caught.code,
        )
      ) {
        message = `${message} ${caught.message.slice(0, 500)}`;
      }
      setError(message);
      setStep('input');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const reviewFooter = (
    <>
      <button
        type="button"
        className="btn btn--secondary modal-footer__left"
        onClick={() => {
          setError('');
          setStep('input');
        }}
      >
        {t('connectors.aiBackToInput')}
      </button>
      <button type="button" className="btn btn--secondary" onClick={handleClose}>
        {t('connectors.aiDiscard')}
      </button>
      <button
        type="button"
        className="btn btn--primary"
        disabled={!draft}
        onClick={() => {
          if (draft) onUse(draft);
        }}
      >
        {t('connectors.aiUse')}
      </button>
    </>
  );

  const inputFooter = (
    <>
      <button type="button" className="btn btn--secondary modal-footer__left" onClick={handleClose}>
        {t('common.cancel')}
      </button>
      <button
        type="button"
        className="btn btn--primary"
        disabled={providerLoading || !modelReady || !hasSource || tooLarge}
        onClick={() => void generate()}
      >
        <Sparkles size={14} aria-hidden="true" />
        {t('connectors.aiGenerateAction')}
      </button>
    </>
  );

  const generatingFooter = (
    <>
      <button
        type="button"
        className="btn btn--secondary modal-footer__left"
        onClick={stopGeneration}
      >
        {t('connectors.aiStop')}
      </button>
      <button type="button" className="btn btn--primary" disabled>
        <Spinner size="sm" />
        {t('connectors.aiGenerating')}
      </button>
    </>
  );

  const footer =
    step === 'review' ? reviewFooter : step === 'generating' ? generatingFooter : inputFooter;

  const readCount = draft?.operations.filter((operation) => operation.readOnly).length ?? 0;
  const writeCount = (draft?.operations.length ?? 0) - readCount;

  return (
    <Modal
      open={open}
      title={t(step === 'review' ? 'connectors.aiReviewTitle' : 'connectors.aiTitle')}
      onClose={handleClose}
      size="xl"
      footer={footer}
    >
      {step === 'input' && (
        <div className="api-generator">
          <p className="api-generator__intro">{t('connectors.aiDescription')}</p>
          <InlineNotice tone="info">{t('connectors.aiPrivacy')}</InlineNotice>

          <div className="api-generator__model">
            {providerLoading ? (
              <>
                <Spinner size="sm" />
                <span>{t('connectors.aiModelLoading')}</span>
              </>
            ) : providerError ? (
              <span>{t('connectors.aiModelUnavailable')}</span>
            ) : modelReady ? (
              <>
                <Sparkles size={15} aria-hidden="true" />
                <span>{t('connectors.aiCurrentModel')}</span>
                <strong>{activeProvider?.name}</strong>
                <code>{activeModel}</code>
              </>
            ) : (
              <span>{t('connectors.aiNoModel')}</span>
            )}
          </div>

          {error && <InlineNotice tone="error">{error}</InlineNotice>}
          {skippedCount > 0 && (
            <InlineNotice tone="warning">
              {t('connectors.aiSkippedFiles', { count: skippedCount })}
            </InlineNotice>
          )}
          {tooLarge && (
            <InlineNotice tone="warning">
              {t('connectors.aiSourceTooLarge', limitValues)}
            </InlineNotice>
          )}

          <section className="api-generator__section">
            <div className="api-generator__section-head">
              <h3>{t('connectors.aiSourcesTitle')}</h3>
              <span>{t('connectors.aiSourcesHint')}</span>
            </div>
            <div className="api-generator__actions">
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => fileInputRef.current?.click()}
              >
                <FileUp size={14} aria-hidden="true" />
                {t('connectors.aiAddFiles')}
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => folderInputRef.current?.click()}
              >
                <FolderOpen size={14} aria-hidden="true" />
                {t('connectors.aiAddFolder')}
              </button>
              <input
                ref={fileInputRef}
                data-testid="connector-ai-file-input"
                type="file"
                multiple
                className="sr-only"
                tabIndex={-1}
                aria-label={t('connectors.aiAddFiles')}
                onChange={handleFileInput}
              />
              <input
                ref={folderInputRef}
                data-testid="connector-ai-folder-input"
                type="file"
                multiple
                className="sr-only"
                tabIndex={-1}
                aria-label={t('connectors.aiAddFolder')}
                onChange={handleFileInput}
              />
            </div>
            <p className="field__hint">{t('connectors.aiDropHint')}</p>
            <p className="field__hint">{t('connectors.aiLimits', limitValues)}</p>

            <div className="api-generator__files-head">
              <span>{t('connectors.aiFilesCount', { count: sourceCount })}</span>
              <span className={tooLarge ? 'api-generator__chars--over' : undefined}>
                {t('connectors.aiCharacters', {
                  count: totalChars.toLocaleString(),
                  max: LIMITS.connectorSourceChars.toLocaleString(),
                })}
              </span>
            </div>
            {sources.length === 0 ? (
              <p className="api-generator__empty">{t('connectors.aiNoFiles')}</p>
            ) : (
              <ul className="api-generator__files">
                {sources.map((source, index) => (
                  <li key={`${index}-${source.name}`}>
                    <FileText size={14} aria-hidden="true" />
                    <span className="api-generator__file-name" title={source.name}>
                      {source.name}
                    </span>
                    <span className="api-generator__file-chars">
                      {t('connectors.aiCharsShort', { count: source.content.length })}
                    </span>
                    <button
                      type="button"
                      className="btn btn--icon btn--ghost api-generator__remove"
                      aria-label={t('connectors.aiRemoveSource', { name: source.name })}
                      title={t('connectors.aiRemoveSource', { name: source.name })}
                      onClick={() => removeSource(index)}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <label className="field">
            <span className="field__label">{t('connectors.aiPasteLabel')}</span>
            <textarea
              className="input textarea textarea--mono api-generator__paste"
              rows={5}
              value={pasted}
              onChange={(event) => {
                setPasted(event.target.value);
                setError('');
              }}
              placeholder={t('connectors.aiPastePlaceholder')}
              maxLength={LIMITS.connectorSourceFileChars}
              spellCheck={false}
            />
            <span className="field__hint">{t('connectors.aiPasteHint')}</span>
          </label>

          <label className="field">
            <span className="field__label">{t('connectors.aiInstructionsLabel')}</span>
            <input
              className="input"
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
              placeholder={t('connectors.aiInstructionsPlaceholder')}
              maxLength={LIMITS.connectorSourceInstructionsChars}
              autoComplete="off"
            />
            <span className="field__hint">{t('connectors.aiInstructionsHint')}</span>
          </label>
        </div>
      )}

      {step === 'generating' && (
        <div className="api-generator api-generator--busy" aria-live="polite">
          <Spinner size="md" />
          <strong>{t('connectors.aiGeneratingTitle')}</strong>
          <p>{t('connectors.aiGeneratingBody', { model: activeModel ?? '' })}</p>
          <InlineNotice tone="info">{t('connectors.aiGeneratingNote')}</InlineNotice>
        </div>
      )}

      {step === 'review' && draft && (
        <div className="api-generator api-generator--review">
          <InlineNotice tone="info">{t('connectors.aiReviewNote')}</InlineNotice>
          <p className="api-generator__intro">{t('connectors.aiReviewBody')}</p>

          <div className="api-generator__summary">
            <div>
              <span>{t('connectors.aiGeneratedBy')}</span>
              <strong>{draft.providerName}</strong>
              <code>{draft.model}</code>
            </div>
            <div>
              <span>{t('connectors.aiDocumentInfo')}</span>
              <strong>{draft.title}</strong>
              <span className="api-generator__meta">
                v{draft.version} · {draft.format}
              </span>
            </div>
            <div>
              <span>{t('connectors.aiOperationCountLabel')}</span>
              <strong>
                {t('connectors.aiOperationCount', { count: draft.operations.length })}
              </strong>
              <span className="api-generator__meta">
                {t('connectors.aiReadWrite', { read: readCount, write: writeCount })}
              </span>
            </div>
            {draft.baseUrlSuggestion && (
              <div>
                <span>{t('connectors.aiBaseUrlSuggestion')}</span>
                <code>{draft.baseUrlSuggestion}</code>
              </div>
            )}
          </div>

          {draft.warnings.length > 0 && (
            <div className="api-generator__warnings">
              <strong>{t('connectors.documentWarnings', { count: draft.warnings.length })}</strong>
              <ul className="connector-warning-list">
                {draft.warnings.map((warning, index) => (
                  <li key={`${index}-${warning}`}>{warning}</li>
                ))}
              </ul>
            </div>
          )}

          <section className="api-generator__review">
            <div className="api-generator__section-head">
              <h3>{t('connectors.aiReviewTable')}</h3>
            </div>
            <ApiDocumentTable operations={draft.operations} />
          </section>

          <button
            type="button"
            className="btn btn--ghost btn--sm api-generator__raw-toggle"
            aria-expanded={showRaw}
            onClick={() => setShowRaw((current) => !current)}
          >
            {showRaw ? (
              <ChevronDown size={14} aria-hidden="true" />
            ) : (
              <ChevronRight size={14} aria-hidden="true" />
            )}
            {t('connectors.aiReviewRaw')}
          </button>
          {showRaw && <pre className="api-generator__raw">{draft.specText}</pre>}
        </div>
      )}
    </Modal>
  );
}
