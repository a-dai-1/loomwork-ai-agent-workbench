import type { AuthConfig } from '../shared/types';
import type { GitHubOAuthService } from './auth/github';
import type { GoogleOAuthService } from './auth/google';
import type { SessionStore } from './auth/session-store';
import type { UserStore } from './auth/user-store';
import type { RunRegistry } from './chat/run-registry';
import type { ServerConfig } from './config';
import type { UserContextRegistry } from './user-context';

export interface AppServices {
  config: ServerConfig;
  users: UserStore;
  sessions: SessionStore;
  github: GitHubOAuthService;
  google: GoogleOAuthService;
  registry: RunRegistry;
  contexts: UserContextRegistry;
}

export function getAuthConfig(services: AppServices): AuthConfig {
  const demoEnabled = services.config.authMode === 'demo';
  return {
    githubEnabled: services.config.authMode === 'github' && services.github.enabled,
    googleEnabled: services.config.authMode === 'github' && services.google.enabled,
    demoEnabled,
    demoProfiles: demoEnabled
      ? services.config.demoProfiles.map((profile) => ({ ...profile }))
      : [],
  };
}
