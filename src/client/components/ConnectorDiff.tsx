import { useTranslation } from 'react-i18next';
import type { ConnectorPreviewField } from '@shared/connectors';

function formatValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined) return '—';
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Field-level before/after view shared by the approval dialog and audit cards. */
export function ConnectorDiff({ fields }: { fields: ConnectorPreviewField[] }) {
  const { t } = useTranslation();
  if (fields.length === 0) {
    return <p className="connector-diff__empty">{t('connectors.noFieldChanges')}</p>;
  }
  return (
    <div className="connector-diff" role="group" aria-label={t('connectors.fields')}>
      {fields.map((field) => (
        <div className="connector-diff__row" key={field.field}>
          <div className="connector-diff__field">
            <code>{field.field}</code>
          </div>
          <div className="connector-diff__col connector-diff__col--before">
            <span className="connector-diff__tag">{t('connectors.before')}</span>
            {field.oldValueAvailable ? (
              <pre className="connector-diff__value">{formatValue(field.before)}</pre>
            ) : (
              <span className="connector-diff__unknown">{t('connectors.oldValueUnavailable')}</span>
            )}
          </div>
          <div className="connector-diff__col connector-diff__col--after">
            <span className="connector-diff__tag">{t('connectors.after')}</span>
            <pre className="connector-diff__value">{formatValue(field.after)}</pre>
          </div>
        </div>
      ))}
    </div>
  );
}
