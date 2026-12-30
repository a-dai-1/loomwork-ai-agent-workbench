import { ChevronDown } from 'lucide-react';
import type { SelectHTMLAttributes } from 'react';

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  wrapperClassName?: string;
}

export function Select({ wrapperClassName = '', className = '', children, ...props }: SelectProps) {
  return (
    <span className={['select-shell', wrapperClassName].filter(Boolean).join(' ')}>
      <select {...props} className={['select-shell__control', className].filter(Boolean).join(' ')}>
        {children}
      </select>
      <ChevronDown className="select-shell__chevron" size={15} aria-hidden="true" />
    </span>
  );
}
