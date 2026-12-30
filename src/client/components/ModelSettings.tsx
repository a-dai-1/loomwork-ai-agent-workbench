import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ModelTestResult, ProvidersState } from '@shared/types';
import { api } from '@/lib/api';
import { describeError } from '@/lib/errors';
import { InlineNotice } from './InlineNotice';
import { Modal } from './Modal';
import { Select } from './Select';
import { Spinner } from './Spinner';
import { useToast } from './toast-context';

interface Preset {
  key: string;
  label: string;
  baseUrl: string;
  models: string[];
}

const PRESETS: Preset[] = [
  {
    key: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    key: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4.1-mini', 'gpt-4.1'],
  },
  {
    key: 'ollama',
    label: 'Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    models: ['qwen2.5:7b'],
  },
  {
    key: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: ['openai/gpt-4.1-mini'],
  },
];

const MASKED_API_KEY = '••••••••••••';

interface ModelSettingsProps {
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
  pageLeading?: ReactNode;
}

function parseModels(text: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of text.split(/[\n,]+/)) {
    const model = part.trim();
    if (model && !seen.has(model)) {
      seen.add(model);
      result.push(model);
    }
  }
  return result;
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

function fallbackProviderName(baseUrl: string, presetKey: string): string {
  const preset = PRESETS.find((item) => item.key === presetKey);
  if (preset) return preset.label;
  try {
    return new URL(baseUrl).hostname || 'OpenAI Compatible';
  } catch {
    return 'OpenAI Compatible';
  }
}

export function ModelSettings({ open, onClose, onChanged, pageLeading }: ModelSettingsProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [providerId, setProviderId] = useState<string | null>(null);
  const [providerName, setProviderName] = useState('');
  const [presetKey, setPresetKey] = useState('custom');
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [editingKey, setEditingKey] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [modelsText, setModelsText] = useState('');
  const [defaultModel, setDefaultModel] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ModelTestResult | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const models = useMemo(() => parseModels(modelsText), [modelsText]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setTestResult(null);
    setFormError(null);
    setApiKey('');
    setEditingKey(false);
    setLoading(true);
    api<ProvidersState>('/providers')
      .then((state) => {
        if (cancelled) return;
        const active =
          state.providers.find((provider) => provider.id === state.activeProviderId) ??
          state.providers[0] ??
          null;
        if (active) {
          setProviderId(active.id);
          setProviderName(active.name);
          setPresetKey('custom');
          setHasSavedKey(active.hasApiKey);
          setBaseUrl(active.baseUrl);
          setModelsText(active.models.join('\n'));
          setDefaultModel(active.defaultModel);
        } else {
          setProviderId(null);
          setProviderName('');
          setPresetKey('custom');
          setHasSavedKey(false);
          setBaseUrl('');
          setModelsText('');
          setDefaultModel('');
        }
      })
      .catch((error) => {
        if (!cancelled) setFormError(describeError(t, error) || t('toast.loadFailed'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, t]);

  const applyPreset = (preset: Preset): void => {
    setPresetKey(preset.key);
    setBaseUrl(preset.baseUrl);
    setModelsText(preset.models.join('\n'));
    setDefaultModel(preset.models[0] ?? '');
    if (!providerId) setProviderName(preset.label);
    setTestResult(null);
  };

  const validate = (): string | null => {
    if (!validHttpUrl(baseUrl.trim())) return t('models.validationBaseUrl');
    if (models.length === 0) return t('models.validationModels');
    if (!models.includes(defaultModel)) return t('models.validationDefault');
    if (apiKey.length > 500) return t('models.validationApiKey');
    return null;
  };

  const buildPayload = (): Record<string, unknown> => ({
    name: (providerName || fallbackProviderName(baseUrl, presetKey)).trim(),
    baseUrl: baseUrl.trim(),
    ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
    models,
    defaultModel,
  });

  const testConnection = async (): Promise<void> => {
    const validation = validate();
    if (validation) {
      setFormError(validation);
      return;
    }
    setFormError(null);
    setTesting(true);
    setTestResult(null);
    try {
      const result = await api<ModelTestResult>('/providers/test', {
        method: 'POST',
        body: { ...buildPayload(), ...(providerId ? { id: providerId } : {}) },
      });
      setTestResult(result);
    } catch (error) {
      setTestResult({ ok: false, detail: describeError(t, error) });
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (): Promise<void> => {
    if (saving) return;
    const validation = validate();
    if (validation) {
      setFormError(validation);
      return;
    }
    setFormError(null);
    setSaving(true);
    try {
      await api<ProvidersState>(providerId ? `/providers/${providerId}` : '/providers', {
        method: providerId ? 'PUT' : 'POST',
        body: buildPayload(),
      });
      toast.push(t(providerId ? 'models.updated' : 'models.created'));
      onChanged();
      onClose();
    } catch (error) {
      setFormError(describeError(t, error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={t('models.title')}
      onClose={() => {
        if (!saving) onClose();
      }}
      size="md"
      variant="page"
      pageLeading={pageLeading}
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={saving}>
            {t('common.backToChat')}
          </button>
          <button
            type="button"
            className="btn btn--secondary"
            onClick={() => void testConnection()}
            disabled={loading || saving || testing}
          >
            {testing && <Spinner size="sm" />}
            <span>{testing ? t('common.testing') : t('models.testConnection')}</span>
          </button>
          <button
            type="submit"
            form="model-settings-form"
            className="btn btn--primary"
            disabled={loading || saving || testing}
          >
            {saving && <Spinner size="sm" />}
            <span>{saving ? t('common.saving') : t('models.saveSubmit')}</span>
          </button>
        </>
      }
    >
      {loading ? (
        <div className="settings-loading">
          <Spinner />
          <span>{t('common.loading')}</span>
        </div>
      ) : (
        <form
          id="model-settings-form"
          className="settings-stack"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSubmit();
          }}
        >
          <p className="settings-tip">{t('models.subtitle')}</p>
          <div className="preset-row">
            <span className="preset-row__label">{t('models.preset')}</span>
            {PRESETS.map((preset) => (
              <button
                key={preset.key}
                type="button"
                className={`preset-chip${presetKey === preset.key ? ' preset-chip--active' : ''}`}
                onClick={() => applyPreset(preset)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          {formError && <InlineNotice tone="error">{formError}</InlineNotice>}
          {testResult && (
            <InlineNotice tone={testResult.ok ? 'info' : 'error'}>
              {testResult.ok
                ? t('models.testSuccess', { ms: testResult.latencyMs ?? 0 })
                : t('models.testFailed', {
                    detail: testResult.detail || t('models.testFailedGeneric'),
                  })}
            </InlineNotice>
          )}

          <label className="field">
            <span className="field__label">{t('models.baseUrl')}</span>
            <input
              className="input input--mono"
              value={baseUrl}
              onChange={(event) => {
                setBaseUrl(event.target.value);
                setPresetKey('custom');
                setTestResult(null);
              }}
              placeholder="https://api.deepseek.com/v1"
              spellCheck={false}
              autoComplete="off"
              maxLength={500}
            />
            <span className="field__hint">{t('models.baseUrlHint')}</span>
          </label>

          <div className="field">
            <div className="field__label-row">
              {hasSavedKey && !editingKey ? (
                <span className="field__label">{t('models.apiKey')}</span>
              ) : (
                <label className="field__label" htmlFor="model-api-key">
                  {t('models.apiKey')}
                </label>
              )}
              <span className={`pill ${hasSavedKey ? 'pill--green' : 'pill--neutral'}`}>
                {hasSavedKey ? t('models.keyStored') : t('models.noKey')}
              </span>
            </div>
            {hasSavedKey && !editingKey ? (
              <>
                <div className="api-key-saved">
                  <span className="api-key-saved__value" aria-label={t('models.apiKeyMaskedLabel')}>
                    {MASKED_API_KEY}
                  </span>
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => {
                      setEditingKey(true);
                      setApiKey('');
                      setTestResult(null);
                    }}
                  >
                    {t('models.apiKeyChange')}
                  </button>
                </div>
                <span className="field__hint">{t('models.apiKeyWriteOnly')}</span>
              </>
            ) : (
              <>
                <input
                  id="model-api-key"
                  className="input input--mono"
                  type="password"
                  value={apiKey}
                  onChange={(event) => {
                    setApiKey(event.target.value);
                    setTestResult(null);
                  }}
                  placeholder={
                    hasSavedKey
                      ? t('models.apiKeyPlaceholderEdit')
                      : t('models.apiKeyPlaceholderNew')
                  }
                  autoComplete="new-password"
                  spellCheck={false}
                  maxLength={500}
                />
                <div className="api-key-edit-note">
                  <span className="field__hint">
                    {hasSavedKey && editingKey
                      ? t('models.apiKeyReplaceHint')
                      : t('models.apiKeyWriteOnly')}
                  </span>
                  {hasSavedKey && editingKey && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => {
                        setEditingKey(false);
                        setApiKey('');
                        setTestResult(null);
                      }}
                    >
                      {t('models.apiKeyCancel')}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          <label className="field">
            <span className="field__label">{t('models.modelsLabel')}</span>
            <textarea
              className="input textarea textarea--mono"
              value={modelsText}
              onChange={(event) => {
                const text = event.target.value;
                const nextModels = parseModels(text);
                setModelsText(text);
                setDefaultModel((current) =>
                  nextModels.includes(current) ? current : (nextModels[0] ?? ''),
                );
                setTestResult(null);
              }}
              rows={3}
              placeholder={'deepseek-chat\ndeepseek-reasoner'}
              spellCheck={false}
            />
            <span className="field__hint">{t('models.modelsHint')}</span>
          </label>

          <label className="field">
            <span className="field__label">{t('models.defaultModel')}</span>
            <Select
              wrapperClassName="select-shell--block"
              value={models.includes(defaultModel) ? defaultModel : (models[0] ?? '')}
              onChange={(event) => setDefaultModel(event.target.value)}
              disabled={models.length === 0}
            >
              {models.length === 0 && <option value="">—</option>}
              {models.map((model) => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))}
            </Select>
          </label>
        </form>
      )}
    </Modal>
  );
}
