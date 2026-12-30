import { mkdir } from 'node:fs/promises';
import type { UserRecord } from './auth/user-store';
import { AgentService } from './chat/agent';
import { ConversationStore } from './chat/conversations';
import { BuiltinMcpService } from './builtin-mcp/service';
import { ConnectorChangeStore } from './connectors/changes';
import { ConnectorService } from './connectors/service';
import { ConnectorStore } from './connectors/store';
import { McpManager } from './mcp/manager';
import { ProviderStore } from './providers/store';
import { SkillStore } from './skills/store';
import { userDataRoot } from './storage/paths';

export interface UserContext {
  root: string;
  providers: ProviderStore;
  mcp: McpManager;
  skills: SkillStore;
  conversations: ConversationStore;
  connectors: ConnectorStore;
  connectorChanges: ConnectorChangeStore;
  connectorService: ConnectorService;
  builtinMcp: BuiltinMcpService;
  agent: AgentService;
}

export class UserContextRegistry {
  private readonly contexts = new Map<string, UserContext>();

  constructor(private readonly dataDir: string) {}

  async forUser(user: UserRecord): Promise<UserContext> {
    const existing = this.contexts.get(user.storageKey);
    if (existing) return existing;
    const root = userDataRoot(this.dataDir, user.storageKey);
    await mkdir(root, { recursive: true, mode: 0o700 });
    const providers = new ProviderStore(root);
    const skills = new SkillStore(root);
    const conversations = new ConversationStore(root);
    const connectors = new ConnectorStore(root);
    const connectorChanges = new ConnectorChangeStore(root);
    const connectorService = new ConnectorService(connectors, connectorChanges);
    const builtinMcp = new BuiltinMcpService(root, connectors, connectorService, skills);
    const mcp = new McpManager(root, builtinMcp);
    const agent = new AgentService(providers, mcp, skills, conversations, connectorService);
    const context: UserContext = {
      root,
      providers,
      mcp,
      skills,
      conversations,
      connectors,
      connectorChanges,
      connectorService,
      builtinMcp,
      agent,
    };
    this.contexts.set(user.storageKey, context);
    return context;
  }

  async closeAll(): Promise<void> {
    await Promise.allSettled([...this.contexts.values()].map((context) => context.mcp.shutdown()));
    this.contexts.clear();
  }
}
