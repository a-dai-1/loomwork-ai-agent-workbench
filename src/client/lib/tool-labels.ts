import type { TFunction } from 'i18next';
import { BUILTIN_MCP_NAME } from '@shared/constants';

export function displayToolServerName(serverName: string | null, t: TFunction): string {
  if (!serverName) return '';
  return serverName === BUILTIN_MCP_NAME ? t('mcp.builtinName') : serverName;
}

export function displayToolName(serverName: string | null, toolName: string, t: TFunction): string {
  if (serverName !== BUILTIN_MCP_NAME) return toolName;
  return t(`mcp.builtinTools.${toolName}`, { defaultValue: toolName });
}
