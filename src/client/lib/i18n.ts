import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { enUS } from '../locales/en-US';
import { zhCN } from '../locales/zh-CN';
import { applyUiAppearance } from './appearance';
import { getUiPrefs, updateUiPrefs } from './prefs';

let initialized = false;

export async function initI18n(): Promise<typeof i18n> {
  const prefs = await getUiPrefs();
  applyUiAppearance(prefs);
  if (!initialized) {
    await i18n.use(initReactI18next).init({
      resources: {
        'zh-CN': { translation: zhCN },
        'en-US': { translation: enUS },
      },
      lng: prefs.locale,
      fallbackLng: 'en-US',
      supportedLngs: ['zh-CN', 'en-US'],
      interpolation: { escapeValue: false },
      returnNull: false,
    });
    initialized = true;
    i18n.on('languageChanged', (language) => {
      const locale = language === 'zh-CN' ? 'zh-CN' : 'en-US';
      if (typeof document !== 'undefined') document.documentElement.lang = locale;
      void updateUiPrefs({ locale });
    });
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = i18n.language === 'zh-CN' ? 'zh-CN' : 'en-US';
  }
  return i18n;
}
