import { useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import {
  DEFAULT_FONT_SIZE,
  FONT_SIZE_PRESETS,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  normalizeFontSize,
  type ThemePreference,
} from '@shared/appearance';
import { Check, Languages, Moon, Palette, Sun, Type } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { applyUiAppearance } from '@/lib/appearance';
import { getUiPrefs, updateUiPrefs } from '@/lib/prefs';
import { Modal } from './Modal';
import { Spinner } from './Spinner';

interface AppearanceSettingsProps {
  open: boolean;
  onClose: () => void;
  pageLeading?: ReactNode;
}

interface ThemeOption {
  value: ThemePreference;
  icon: LucideIcon;
  labelKey: string;
}

const THEME_OPTIONS: ThemeOption[] = [
  { value: 'dark', icon: Moon, labelKey: 'appearance.themeDark' },
  { value: 'light', icon: Sun, labelKey: 'appearance.themeLight' },
];

const LANGUAGE_OPTIONS = [
  { value: 'zh-CN', code: 'CN', nameKey: 'languages.zh-CN' },
  { value: 'en-US', code: 'EN', nameKey: 'languages.en-US' },
] as const;

export function AppearanceSettings({ open, onClose, pageLeading }: AppearanceSettingsProps) {
  const { t, i18n } = useTranslation();
  const uid = useId();
  const [theme, setTheme] = useState<ThemePreference>('dark');
  const [fontSize, setFontSize] = useState(DEFAULT_FONT_SIZE);
  const [customDraft, setCustomDraft] = useState(String(DEFAULT_FONT_SIZE));
  const [customError, setCustomError] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoaded(false);
    void getUiPrefs()
      .then((prefs) => {
        if (!active) return;
        setTheme(prefs.theme);
        setFontSize(prefs.fontSize);
        setCustomDraft(String(prefs.fontSize));
        setCustomError(false);
        setLoaded(true);
      })
      .catch(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [open]);

  const commit = async (patch: { theme?: ThemePreference; fontSize?: number }): Promise<void> => {
    const next = await updateUiPrefs(patch);
    applyUiAppearance(next);
    setTheme(next.theme);
    setFontSize(next.fontSize);
  };

  const choosePreset = (size: number): void => {
    setCustomDraft(String(size));
    setCustomError(false);
    void commit({ fontSize: size });
  };

  const handleCustomDraft = (raw: string): void => {
    setCustomDraft(raw);
    const value = Number(raw);
    const valid = /^\d+$/.test(raw.trim()) && value >= MIN_FONT_SIZE && value <= MAX_FONT_SIZE;
    setCustomError(raw.trim() !== '' && !valid);
    if (valid) void commit({ fontSize: value });
  };

  const commitCustomDraft = (): void => {
    const value = Number(customDraft);
    const valid =
      /^\d+$/.test(customDraft.trim()) && value >= MIN_FONT_SIZE && value <= MAX_FONT_SIZE;
    if (!valid) {
      setCustomDraft(String(fontSize));
      setCustomError(false);
      return;
    }
    const normalized = normalizeFontSize(value);
    setCustomDraft(String(normalized));
    setCustomError(false);
    if (normalized !== fontSize) void commit({ fontSize: normalized });
  };

  const currentLocale = i18n.language === 'zh-CN' ? 'zh-CN' : 'en-US';
  const themeGroup = `${uid}-theme`;
  const languageGroup = `${uid}-language`;
  const themeHintId = `${uid}-theme-hint`;
  const languageHintId = `${uid}-language-hint`;
  const fontSizeHintId = `${uid}-fontsize-hint`;
  const customId = `${uid}-custom-size`;
  const customErrorId = `${uid}-custom-error`;
  const isPreset = FONT_SIZE_PRESETS.some((preset) => preset === fontSize);

  return (
    <Modal
      open={open}
      title={t('appearance.title')}
      onClose={onClose}
      size="md"
      variant="page"
      pageLeading={pageLeading}
      footer={
        <button type="button" className="btn btn--primary" onClick={onClose}>
          {t('common.backToChat')}
        </button>
      }
    >
      {!loaded ? (
        <div className="settings-loading">
          <Spinner size="sm" />
          <span>{t('common.loading')}</span>
        </div>
      ) : (
        <div className="appearance-panel">
          <section className="appearance-section" aria-labelledby={`${uid}-theme-heading`}>
            <div className="appearance-section__head">
              <span className="appearance-section__icon" aria-hidden="true">
                <Palette size={18} />
              </span>
              <div>
                <h3 id={`${uid}-theme-heading`}>{t('appearance.theme')}</h3>
                <p id={themeHintId}>{t('appearance.themeHint')}</p>
              </div>
            </div>
            <div
              className="appearance-options"
              role="radiogroup"
              aria-labelledby={`${uid}-theme-heading`}
              aria-describedby={themeHintId}
            >
              {THEME_OPTIONS.map((option) => {
                const Icon = option.icon;
                const active = theme === option.value;
                return (
                  <label
                    key={option.value}
                    className={`appearance-choice${active ? ' appearance-choice--active' : ''}`}
                  >
                    <input
                      className="appearance-choice__input"
                      type="radio"
                      name={themeGroup}
                      value={option.value}
                      checked={active}
                      onChange={() => void commit({ theme: option.value })}
                    />
                    <span className="appearance-choice__icon" aria-hidden="true">
                      <Icon size={19} />
                    </span>
                    <span className="appearance-choice__copy">
                      <strong>{t(option.labelKey)}</strong>
                    </span>
                    <span className="appearance-choice__check" aria-hidden="true">
                      {active && <Check size={16} />}
                    </span>
                  </label>
                );
              })}
            </div>
          </section>

          <section className="appearance-section" aria-labelledby={`${uid}-language-heading`}>
            <div className="appearance-section__head">
              <span className="appearance-section__icon" aria-hidden="true">
                <Languages size={18} />
              </span>
              <div>
                <h3 id={`${uid}-language-heading`}>{t('appearance.language')}</h3>
                <p id={languageHintId}>{t('appearance.languageHint')}</p>
              </div>
            </div>
            <div
              className="appearance-options"
              role="radiogroup"
              aria-labelledby={`${uid}-language-heading`}
              aria-describedby={languageHintId}
            >
              {LANGUAGE_OPTIONS.map((option) => {
                const active = currentLocale === option.value;
                return (
                  <label
                    key={option.value}
                    className={`appearance-choice${active ? ' appearance-choice--active' : ''}`}
                  >
                    <input
                      className="appearance-choice__input"
                      type="radio"
                      name={languageGroup}
                      value={option.value}
                      checked={active}
                      onChange={() => {
                        void i18n.changeLanguage(option.value);
                      }}
                    />
                    <span className="appearance-choice__code" aria-hidden="true">
                      {option.code}
                    </span>
                    <span className="appearance-choice__copy">
                      <strong>{t(option.nameKey)}</strong>
                    </span>
                    <span className="appearance-choice__check" aria-hidden="true">
                      {active && <Check size={16} />}
                    </span>
                  </label>
                );
              })}
            </div>
          </section>

          <section className="appearance-section" aria-labelledby={`${uid}-fontsize-heading`}>
            <div className="appearance-section__head">
              <span className="appearance-section__icon" aria-hidden="true">
                <Type size={18} />
              </span>
              <div>
                <h3 id={`${uid}-fontsize-heading`}>{t('appearance.fontSize')}</h3>
                <p id={fontSizeHintId}>
                  {t('appearance.fontSizeHint', { min: MIN_FONT_SIZE, max: MAX_FONT_SIZE })}
                </p>
              </div>
              <span className="appearance-section__value">{fontSize} px</span>
            </div>
            <div
              className="appearance-sizes"
              role="group"
              aria-labelledby={`${uid}-fontsize-heading`}
            >
              {FONT_SIZE_PRESETS.map((preset) => {
                const active = fontSize === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    className={`appearance-size-chip${active ? ' appearance-size-chip--active' : ''}`}
                    aria-pressed={active}
                    aria-label={`${t('appearance.fontSize')} ${preset} px`}
                    onClick={() => choosePreset(preset)}
                  >
                    {preset}
                    <span>px</span>
                  </button>
                );
              })}
              <label
                className={`appearance-custom${isPreset ? '' : ' appearance-custom--active'}`}
                htmlFor={customId}
              >
                <span className="appearance-custom__label">{t('appearance.custom')}</span>
                <span className="appearance-custom__control">
                  <input
                    id={customId}
                    className="input appearance-custom__input"
                    type="number"
                    min={MIN_FONT_SIZE}
                    max={MAX_FONT_SIZE}
                    step={1}
                    inputMode="numeric"
                    value={customDraft}
                    aria-label={t('appearance.customLabel')}
                    aria-invalid={customError || undefined}
                    aria-describedby={`${fontSizeHintId}${customError ? ` ${customErrorId}` : ''}`}
                    onChange={(event) => handleCustomDraft(event.target.value)}
                    onBlur={commitCustomDraft}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        event.currentTarget.blur();
                      }
                    }}
                  />
                  <span className="appearance-custom__unit" aria-hidden="true">
                    px
                  </span>
                </span>
              </label>
            </div>
            {customError && (
              <p id={customErrorId} className="appearance-fontsize-error" role="alert">
                {t('appearance.customInvalid', { min: MIN_FONT_SIZE, max: MAX_FONT_SIZE })}
              </p>
            )}
          </section>

          <p className="appearance-note">{t('appearance.localNote')}</p>
        </div>
      )}
    </Modal>
  );
}
