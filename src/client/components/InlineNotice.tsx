import type { ReactNode } from 'react';
import { AlertCircle, Info } from 'lucide-react';

export function InlineNotice({
  children,
  tone = 'info',
}: {
  children: ReactNode;
  tone?: 'info' | 'error' | 'warning';
}) {
  return (
    <div
      className={`inline-notice inline-notice--${tone}`}
      role={tone === 'error' ? 'alert' : 'note'}
    >
      {tone === 'info' ? (
        <Info size={16} aria-hidden="true" />
      ) : (
        <AlertCircle size={16} aria-hidden="true" />
      )}
      <div>{children}</div>
    </div>
  );
}
