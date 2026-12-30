import type { RunRegistry } from './chat/run-registry';
import type { ServerConfig } from './config';
import type { LocalWorkspace } from './workspace';

export interface AppServices {
  config: ServerConfig;
  registry: RunRegistry;
  workspace: LocalWorkspace;
}
