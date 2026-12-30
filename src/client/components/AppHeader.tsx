import { useTranslation } from 'react-i18next';
import { LogoMark } from './Logo';

export function AppHeader() {
  const { t } = useTranslation();

  return (
    <header className="app-header">
      <div className="app-header__brand">
        <LogoMark size={22} />
        <span className="app-header__title">LoomWork</span>
        {window.loomworkDesktop?.isElectron && (
          <span className="app-header__desktop">{t('header.desktop')}</span>
        )}
      </div>
    </header>
  );
}
