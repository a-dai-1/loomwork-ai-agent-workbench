import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AuthConfig, PublicUser } from '@shared/types';
import { ApiError, api } from '@/lib/api';
import { describeError } from '@/lib/errors';
import { AppHeader } from '@/components/AppHeader';
import { InlineNotice } from '@/components/InlineNotice';
import { Spinner } from '@/components/Spinner';
import ChatPage from '@/pages/ChatPage';
import LoginPage from '@/pages/LoginPage';

type AuthState =
  | { status: 'loading' }
  | { status: 'unauthorized'; authConfig: AuthConfig }
  | { status: 'authenticated'; user: PublicUser; authConfig: AuthConfig }
  | { status: 'error'; error: unknown };

interface MeResponse {
  user: PublicUser;
  authConfig: AuthConfig;
}

export default function App() {
  const { t } = useTranslation();
  const [auth, setAuth] = useState<AuthState>({ status: 'loading' });

  const boot = useCallback(async (): Promise<void> => {
    setAuth({ status: 'loading' });
    try {
      const authConfig = await api<AuthConfig>('/auth/config');
      try {
        const me = await api<MeResponse>('/auth/me');
        setAuth({ status: 'authenticated', user: me.user, authConfig: me.authConfig });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          setAuth({ status: 'unauthorized', authConfig });
        } else {
          setAuth({ status: 'error', error });
        }
      }
    } catch (error) {
      setAuth({ status: 'error', error });
    }
  }, []);

  useEffect(() => {
    void boot();
  }, [boot]);

  useEffect(() => {
    document.title = 'LoomWork';
    const handleUnauthorized = (): void => {
      setAuth((current) =>
        current.status === 'authenticated'
          ? { status: 'unauthorized', authConfig: current.authConfig }
          : current,
      );
    };
    window.addEventListener('workloom:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('workloom:unauthorized', handleUnauthorized);
  }, []);

  const handleAuthenticated = (user: PublicUser, authConfig: AuthConfig): void => {
    setAuth({ status: 'authenticated', user, authConfig });
  };

  const handleAuthConfigChange = (authConfig: AuthConfig): void => {
    setAuth((current) =>
      current.status === 'unauthorized' ? { ...current, authConfig } : current,
    );
  };

  const handleSignedOut = (): void => {
    if (auth.status === 'authenticated') {
      setAuth({ status: 'unauthorized', authConfig: auth.authConfig });
    }
  };

  const headerUser = auth.status === 'authenticated' ? auth.user : null;

  return (
    <div className="app-shell">
      <AppHeader user={headerUser} onSignedOut={handleSignedOut} />
      <main className="app-main">
        {auth.status === 'loading' && (
          <div className="app-center-state">
            <Spinner />
            <span>{t('common.loading')}</span>
          </div>
        )}
        {auth.status === 'error' && (
          <div className="app-center-state">
            <InlineNotice tone="error">{describeError(t, auth.error)}</InlineNotice>
            <button type="button" className="btn btn--primary" onClick={() => void boot()}>
              {t('common.retry')}
            </button>
          </div>
        )}
        {auth.status === 'unauthorized' && (
          <LoginPage
            authConfig={auth.authConfig}
            onAuthenticated={handleAuthenticated}
            onAuthConfigChange={handleAuthConfigChange}
          />
        )}
        {auth.status === 'authenticated' && <ChatPage key={auth.user.id} />}
      </main>
    </div>
  );
}
