import {
  CheckCircle2,
  ChevronDown,
  CircleSlash,
  Clock3,
  LoaderCircle,
  ShieldAlert,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ToolCallStatus, ToolCallView } from '@shared/types';
import { displayToolName, displayToolServerName } from '@/lib/tool-labels';

function StatusIcon({ status }: { status: ToolCallStatus }) {
  switch (status) {
    case 'running':
    case 'approved':
      return <LoaderCircle size={15} className="spin" aria-hidden="true" />;
    case 'pending_approval':
      return <Clock3 size={15} aria-hidden="true" />;
    case 'completed':
      return <CheckCircle2 size={15} aria-hidden="true" />;
    case 'denied':
      return <CircleSlash size={15} aria-hidden="true" />;
    case 'error':
      return <XCircle size={15} aria-hidden="true" />;
    default:
      return <ShieldAlert size={15} aria-hidden="true" />;
  }
}

function formatArguments(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function ToolTimeline({ toolCalls }: { toolCalls: ToolCallView[] }) {
  const { t } = useTranslation();
  if (toolCalls.length === 0) return null;

  return (
    <div className="tool-timeline">
      <div className="tool-timeline__label">
        <Wrench size={14} aria-hidden="true" />
        <span>{t('chat.toolTimeline')}</span>
      </div>
      <div className="tool-timeline__list">
        {toolCalls.map((view) => (
          <details
            key={view.id}
            className={`tool-card tool-card--${view.status}`}
            open={view.status === 'pending_approval' ? true : undefined}
          >
            <summary className="tool-card__summary">
              <span className="tool-card__status-icon">
                <StatusIcon status={view.status} />
              </span>
              <span className="tool-card__name">
                <span className="tool-card__server">
                  {view.serverName
                    ? displayToolServerName(view.serverName, t)
                    : t('chat.toolBuiltin')}
                </span>
                <code title={view.toolName}>
                  {displayToolName(view.serverName, view.toolName, t)}
                </code>
              </span>
              <span className={`tool-status tool-status--${view.status}`}>
                {t(`chat.toolStatus.${view.status}`)}
              </span>
              <ChevronDown size={15} className="tool-card__chevron" aria-hidden="true" />
            </summary>
            <div className="tool-card__body">
              <div>
                <span className="tool-card__field-label">{t('chat.toolArguments')}</span>
                <pre className="tool-card__pre">{formatArguments(view.arguments)}</pre>
              </div>
              {view.error || view.resultPreview ? (
                <div>
                  <span className="tool-card__field-label">{t('chat.toolResult')}</span>
                  <pre className="tool-card__pre tool-card__pre--result">
                    {view.error || view.resultPreview}
                  </pre>
                </div>
              ) : null}
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}
