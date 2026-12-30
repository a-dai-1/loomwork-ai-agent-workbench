import { useState } from 'react';
import { LogOut } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { PublicUser } from '@shared/types';
import { api } from '@/lib/api';
import { describeError } from '@/lib/errors';
import { Avatar } from './Avatar';
import { LogoMark } from './Logo';
import { Spinner } from './Spinner';
import { useToast } from './toast-context';

interface AppHeaderProps {
  user: PublicUser | null;
  onSignedOut: () => void;
}

export function AppHeader({ user, onSignedOut }: AppHeaderProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [signingOut, setSigningOut] = useState(false);

  const handleLogout = async (): Promise<void> => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await api<void>('/auth/logout', { method: 'POST' });
      onSignedOut();
    } catch (error) {
      toast.push(describeError(t, error) || t('toast.signOutFailed'), 'error');
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <header className="app-header">
      <div className="app-header__brand">
        <LogoMark size={22} />
        <span className="app-header__title">LoomWork</span>
        {window.loomworkDesktop?.isElectron && (
          <span className="app-header__desktop">{t('header.desktop')}</span>
        )}
      </div>
      <div className="app-header__right">
        {user && (
          <>
            <span className="app-header__user">
              <Avatar name={user.name} url={user.avatarUrl} size={22} />
              <span className="app-header__username">{user.name}</span>
              {user.provider === 'demo' && (
                <span className="app-header__preview">{t('nav.previewBadge')}</span>
              )}
            </span>
            <button
              type="button"
              className="app-header__logout"
              onClick={() => void handleLogout()}
              disabled={signingOut}
            >
              {signingOut ? <Spinner size="sm" /> : <LogOut size={13} aria-hidden="true" />}
              <span>{t('nav.signOut')}</span>
            </button>
          </>
        )}
      </div>
    </header>
  );
}
