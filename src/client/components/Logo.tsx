import { useId } from 'react';
import type { CSSProperties } from 'react';

interface LogoProps {
  compact?: boolean;
  className?: string;
  markSize?: number;
}

export function LogoMark({ size = 36, style }: { size?: number; style?: CSSProperties }) {
  const gradientId = `lw-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <svg
      className="logo-mark"
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      style={style}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7c6cf0" />
          <stop offset="1" stopColor="#4d9fff" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="11" fill={`url(#${gradientId})`} />
      <path
        d="M9 13.5c5.8.8 10.8 4.1 14.3 9M31 13.5c-5.8.8-10.8 4.1-14.3 9M9 26.5c5.8-.8 10.8-4.1 14.3-9M31 26.5c-5.8-.8-10.8-4.1-14.3-9"
        stroke="#ffffff"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <circle cx="20" cy="21.5" r="2.8" fill="#ffffff" />
    </svg>
  );
}

export function Logo({ compact = false, className = '', markSize = 36 }: LogoProps) {
  return (
    <div className={`brand ${className}`.trim()}>
      <LogoMark size={markSize} />
      {!compact && (
        <div className="brand__text">
          <span className="brand__name">LoomWork</span>
        </div>
      )}
    </div>
  );
}
