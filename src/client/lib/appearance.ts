import type { ThemePreference } from '@shared/appearance';

const THEME_COLORS: Record<ThemePreference, string> = {
  dark: '#12121e',
  light: '#f4f6fb',
};

/** Apply device-local appearance preferences before the first React render. */
export function applyUiAppearance(prefs: { theme: ThemePreference; fontSize: number }): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = prefs.theme;
  root.style.colorScheme = prefs.theme;
  root.style.setProperty('--ui-font-size', `${prefs.fontSize}px`);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', THEME_COLORS[prefs.theme]);
}
