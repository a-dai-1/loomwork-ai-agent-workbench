import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';

interface AvatarProps {
  name: string;
  url?: string | null;
  size?: number;
  className?: string;
}

function initials(name: string): string {
  const clean = name.trim();
  if (!clean) return '?';
  if (/[\u3400-\u9fff]/.test(clean)) return clean.slice(0, 2);
  return clean
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function Avatar({ name, url, size = 36, className = '' }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  const style: CSSProperties = { width: size, height: size, fontSize: Math.max(11, size * 0.34) };
  return (
    <span className={`avatar ${className}`.trim()} style={style} aria-hidden="true" title={name}>
      {url && !failed ? (
        <img
          src={url}
          alt=""
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <span>{initials(name)}</span>
      )}
    </span>
  );
}
