import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Check, Copy, ExternalLink, KeyRound } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isValidGitHubClientId } from '@shared/auth-config';
import type { AuthConfig, DeviceFlowPollResult, DeviceFlowStart, PublicUser } from '@shared/types';
import { ApiError, api } from '@/lib/api';
import { describeError } from '@/lib/errors';
import { Avatar } from '@/components/Avatar';
import { InlineNotice } from '@/components/InlineNotice';
import { useToast } from '@/components/toast-context';
import { LogoMark } from '@/components/Logo';
import { Spinner } from '@/components/Spinner';

interface LoginPageProps {
  authConfig: AuthConfig;
  onAuthenticated: (user: PublicUser, authConfig: AuthConfig) => void;
  onAuthConfigChange: (authConfig: AuthConfig) => void;
}

type NoticeKind = 'expired' | 'denied' | 'cancelled' | 'unavailable' | 'error';

const NOTICE_KEYS: Record<NoticeKind, string> = {
  expired: 'login.flowExpired',
  denied: 'login.flowDenied',
  cancelled: 'login.flowCancelled',
  unavailable: 'login.flowUnavailable',
  error: 'login.flowError',
};

export default function LoginPage({
  authConfig,
  onAuthenticated,
  onAuthConfigChange,
}: LoginPageProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [flow, setFlow] = useState<DeviceFlowStart | null>(null);
  const [starting, setStarting] = useState(false);
  const [notice, setNotice] = useState<NoticeKind | null>(null);
  const [copied, setCopied] = useState(false);
  const [demoBusy, setDemoBusy] = useState<string | null>(null);
  const [githubClientId, setGithubClientId] = useState('');
  const [githubSetupSaving, setGithubSetupSaving] = useState(false);
  const [githubSetupError, setGithubSetupError] = useState<string | null>(null);
  const generationRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const stopPolling = (): void => {
    generationRef.current += 1;
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    abortRef.current?.abort();
    abortRef.current = null;
  };

  useEffect(
    () => () => {
      generationRef.current += 1;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      abortRef.current?.abort();
    },
    [],
  );

  const saveGithubConfig = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (githubSetupSaving) return;
    const clientId = githubClientId.trim();
    if (!isValidGitHubClientId(clientId)) {
      setGithubSetupError(t('login.githubClientIdInvalid'));
      return;
    }
    setGithubSetupError(null);
    setGithubSetupSaving(true);
    try {
      const nextConfig = await api<AuthConfig>('/auth/github/config', {
        method: 'PUT',
        body: { clientId },
      });
      setGithubClientId('');
      onAuthConfigChange(nextConfig);
    } catch (error) {
      setGithubSetupError(describeError(t, error));
    } finally {
      setGithubSetupSaving(false);
    }
  };

  const beginGithub = async (): Promise<void> => {
    if (!authConfig.githubEnabled || starting) return;
    stopPolling();
    const generation = generationRef.current;
    setNotice(null);
    setStarting(true);
    setFlow(null);
    try {
      const started = await api<DeviceFlowStart>('/auth/github/start', { method: 'POST' });
      if (generation !== generationRef.current) return;
      setFlow(started);
      setStarting(false);

      let interval = started.interval;
      const tick = async (): Promise<void> => {
        if (generation !== generationRef.current) return;
        const controller = new AbortController();
        abortRef.current = controller;
        try {
          const result = await api<DeviceFlowPollResult>('/auth/github/poll', {
            method: 'POST',
            body: { flowId: started.flowId },
            signal: controller.signal,
          });
          if (generation !== generationRef.current) return;
          if (result.status === 'authenticated') {
            stopPolling();
            setFlow(null);
            onAuthenticated(result.user, result.authConfig);
            return;
          }
          if (result.status === 'expired' || result.status === 'denied') {
            stopPolling();
            setFlow(null);
            setNotice(result.status);
            return;
          }
          if (result.status === 'slow_down') interval = result.interval;
          timerRef.current = window.setTimeout(() => void tick(), Math.max(1, interval) * 1_000);
        } catch (error) {
          if (generation !== generationRef.current || controller.signal.aborted) return;
          stopPolling();
          setFlow(null);
          setNotice(
            error instanceof ApiError && error.code === 'UPSTREAM_UNAVAILABLE'
              ? 'unavailable'
              : 'error',
          );
          console.warn(
            'GitHub device flow polling failed:',
            error instanceof Error ? error.name : 'unknown',
          );
        }
      };
      await tick();
    } catch (error) {
      if (generation !== generationRef.current) return;
      setStarting(false);
      setNotice(
        error instanceof ApiError && error.code === 'UPSTREAM_UNAVAILABLE'
          ? 'unavailable'
          : 'error',
      );
      console.warn(
        'GitHub device flow start failed:',
        error instanceof Error ? error.name : 'unknown',
      );
    }
  };

  const cancelGithub = (): void => {
    stopPolling();
    setFlow(null);
    setStarting(false);
    setNotice('cancelled');
  };

  const copyCode = async (): Promise<void> => {
    if (!flow) return;
    try {
      await navigator.clipboard.writeText(flow.userCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_800);
    } catch {
      toast.push(t('toast.copyFailed'), 'error');
    }
  };

  const continueDemo = async (profileKey: string): Promise<void> => {
    if (demoBusy) return;
    setDemoBusy(profileKey);
    setNotice(null);
    try {
      const result = await api<{ user: PublicUser; authConfig: AuthConfig }>('/auth/demo', {
        method: 'POST',
        body: { profile: profileKey },
      });
      onAuthenticated(result.user, result.authConfig);
    } catch (error) {
      toast.push(describeError(t, error), 'error');
    } finally {
      setDemoBusy(null);
    }
  };

  return (
    <div className="login-overlay">
      <div className="login-card">
        <div className="login-card__brand">
          <span className="login-card__logo">
            <LogoMark size={46} />
          </span>
          <h1>LoomWork</h1>
          <p>{t('login.subtitle')}</p>
        </div>

        {notice && (
          <InlineNotice tone={notice === 'cancelled' ? 'warning' : 'error'}>
            {t(NOTICE_KEYS[notice])}
          </InlineNotice>
        )}

        {authConfig.demoEnabled ? (
          <div className="demo-login">
            <div className="demo-login__head">
              <span className="pill pill--amber">{t('login.demoBadge')}</span>
              <h3>{t('login.demoTitle')}</h3>
              <p>{t('login.demoBody')}</p>
            </div>
            <div className="demo-login__list">
              {authConfig.demoProfiles.map((profile) => (
                <button
                  key={profile.key}
                  type="button"
                  className="demo-profile"
                  onClick={() => void continueDemo(profile.key)}
                  disabled={demoBusy !== null}
                >
                  <Avatar name={profile.name} size={36} />
                  <span className="demo-profile__copy">
                    <strong>{profile.name}</strong>
                    <small>@{profile.login}</small>
                  </span>
                  {demoBusy === profile.key ? (
                    <Spinner size="sm" />
                  ) : (
                    <ArrowRight size={17} aria-hidden="true" />
                  )}
                </button>
              ))}
            </div>
          </div>
        ) : flow ? (
          <div className="device-flow" aria-live="polite">
            <div className="device-flow__head">
              <span className="device-flow__icon">
                <KeyRound size={18} aria-hidden="true" />
              </span>
              <div>
                <h3>{t('login.deviceTitle')}</h3>
                <p>{t('login.deviceBody')}</p>
              </div>
            </div>
            <div className="device-flow__code-wrap">
              <span className="device-flow__label">{t('login.deviceCodeLabel')}</span>
              <div className="device-flow__code-row">
                <code className="device-flow__code">{flow.userCode}</code>
                <button
                  type="button"
                  className="btn btn--secondary device-flow__copy"
                  onClick={() => void copyCode()}
                  aria-label={copied ? t('common.copied') : t('login.deviceCodeLabel')}
                >
                  {copied ? (
                    <Check size={16} aria-hidden="true" />
                  ) : (
                    <Copy size={16} aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
            <a
              className="login-submit login-submit--link"
              href={flow.verificationUri}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span>{t('login.openGithub')}</span>
              <ExternalLink size={15} aria-hidden="true" />
            </a>
            <div className="device-flow__waiting">
              <Spinner size="sm" />
              <span>{t('login.waiting')}</span>
            </div>
            <button type="button" className="link-button" onClick={cancelGithub}>
              {t('login.cancelFlow')}
            </button>
          </div>
        ) : (
          <div className="login-providers">
            {authConfig.githubEnabled ? (
              <>
                <button
                  type="button"
                  className="login-submit"
                  onClick={() => void beginGithub()}
                  disabled={starting}
                >
                  {starting ? <Spinner size="sm" /> : <GithubMark />}
                  <span>{starting ? t('login.githubStarting') : t('login.githubButton')}</span>
                </button>
                <p className="login-card__hint">{t('login.githubHint')}</p>
              </>
            ) : (
              <form
                className="github-setup github-setup--form"
                onSubmit={(event) => void saveGithubConfig(event)}
                noValidate
              >
                <span className="github-setup__icon">
                  <GithubMark />
                </span>
                <h3>{t('login.githubUnavailableTitle')}</h3>
                <p>{t('login.githubUnavailableBody')}</p>
                <label className="github-setup__label" htmlFor="github-client-id">
                  {t('login.githubClientIdLabel')}
                </label>
                <input
                  id="github-client-id"
                  className="input input--mono github-setup__input"
                  type="text"
                  name="githubClientId"
                  value={githubClientId}
                  onChange={(event) => setGithubClientId(event.target.value)}
                  placeholder={t('login.githubClientIdPlaceholder')}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  aria-describedby="github-setup-help"
                  aria-invalid={githubSetupError ? true : undefined}
                  required
                  disabled={githubSetupSaving}
                />
                <p id="github-setup-help" className="github-setup__help">
                  {t('login.githubSetupHelp')}
                </p>
                {githubSetupError && (
                  <p className="github-setup__error" role="alert">
                    {githubSetupError}
                  </p>
                )}
                <button
                  type="submit"
                  className="login-submit github-setup__submit"
                  disabled={githubSetupSaving}
                >
                  {githubSetupSaving ? <Spinner size="sm" /> : <GithubMark />}
                  <span>
                    {githubSetupSaving ? t('login.githubSetupSaving') : t('login.githubSetupSave')}
                  </span>
                </button>
                <a
                  className="github-setup__link"
                  href="https://github.com/settings/applications/new"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span>{t('login.githubSetupCreateApp')}</span>
                  <ExternalLink size={13} aria-hidden="true" />
                </a>
              </form>
            )}
          </div>
        )}

        <p className="login-tip">
          {t('login.localBadge')} · {t('login.footer')}
        </p>
      </div>
    </div>
  );
}

function GithubMark() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
      <path d="M12 .8a11.2 11.2 0 0 0-3.54 21.83c.56.1.77-.24.77-.54v-2.1c-3.13.68-3.79-1.33-3.79-1.33-.51-1.3-1.25-1.65-1.25-1.65-1.02-.7.08-.68.08-.68 1.13.08 1.72 1.16 1.72 1.16 1 1.72 2.63 1.22 3.27.93.1-.73.39-1.22.71-1.5-2.5-.29-5.13-1.25-5.13-5.57 0-1.23.44-2.24 1.16-3.03-.12-.28-.5-1.43.11-2.99 0 0 .95-.3 3.1 1.16a10.8 10.8 0 0 1 5.64 0c2.15-1.46 3.1-1.16 3.1-1.16.61 1.56.23 2.71.11 2.99.72.79 1.16 1.8 1.16 3.03 0 4.33-2.64 5.27-5.15 5.56.4.35.76 1.03.76 2.08v3.08c0 .3.2.65.78.54A11.2 11.2 0 0 0 12 .8Z" />
    </svg>
  );
}
