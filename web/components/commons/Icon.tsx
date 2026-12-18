import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type IconName =
  | 'back'
  | 'search'
  | 'plus'
  | 'mic'
  | 'send'
  | 'more'
  | 'photo'
  | 'sticker'
  | 'poll'
  | 'event'
  | 'gauge'
  | 'archive'
  | 'close'
  | 'settings'
  | 'bell'
  | 'message'
  | 'video'
  | 'screen'
  | 'phone'
  | 'file'
  | 'lock';

export function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {mark(name)}
    </svg>
  );
}

function mark(name: IconName): ReactNode {
  switch (name) {
    case 'back':
      return <path d="M15 18 9 12l6-6" />;
    case 'search':
      return (
        <>
          <circle cx="11" cy="11" r="7" />
          <path d="m20.5 20.5-3.8-3.8" />
        </>
      );
    case 'plus':
      return (
        <>
          <path d="M12 5v14" />
          <path d="M5 12h14" />
        </>
      );
    case 'mic':
      return (
        <>
          <path d="M12 3.5a2.8 2.8 0 0 0-2.8 2.8v5.4a2.8 2.8 0 0 0 5.6 0V6.3A2.8 2.8 0 0 0 12 3.5Z" />
          <path d="M18.2 11.2a6.2 6.2 0 0 1-12.4 0" />
          <path d="M12 17.4V20.5" />
        </>
      );
    case 'send':
      return (
        <>
          <path d="M12 19V5" />
          <path d="m6 11 6-6 6 6" />
        </>
      );
    case 'more':
      return (
        <>
          <circle cx="6" cy="12" r="1" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
          <circle cx="18" cy="12" r="1" fill="currentColor" stroke="none" />
        </>
      );
    case 'photo':
      return (
        <>
          <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
          <circle cx="8.5" cy="9.5" r="1.4" />
          <path d="m20.2 15.5-3.7-3.6a1.5 1.5 0 0 0-2.1 0L7 19" />
        </>
      );
    case 'sticker':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M8.2 14.2c.8 1.3 2.2 2 3.8 2s3-.7 3.8-2" />
          <path d="M9 10h.01M15 10h.01" />
        </>
      );
    case 'poll':
      return (
        <>
          <path d="M4 20V10" />
          <path d="M10 20V4" />
          <path d="M16 20v-6" />
          <path d="M3 20h18" />
        </>
      );
    case 'event':
      return (
        <>
          <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
          <path d="M3.5 10h17" />
          <path d="M8 3.5V7" />
          <path d="M16 3.5V7" />
        </>
      );
    case 'gauge':
      return (
        <>
          <path d="M4.2 17.5a8 8 0 1 1 15.6 0" />
          <path d="m12 13.2 3.2-3.2" />
        </>
      );
    case 'archive':
      return (
        <>
          <path d="M4 7h16" />
          <path d="M6 7v11.5A1.5 1.5 0 0 0 7.5 20h9a1.5 1.5 0 0 0 1.5-1.5V7" />
          <path d="M9.5 12h5" />
          <path d="M8 7 9.2 4h5.6L16 7" />
        </>
      );
    case 'close':
      return (
        <>
          <path d="M6 6 18 18" />
          <path d="M18 6 6 18" />
        </>
      );
    case 'settings':
      return (
        <>
          <circle cx="12" cy="12" r="3" />
          <path d="M12 3.2v2.2M12 18.6v2.2M3.2 12h2.2M18.6 12h2.2M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8 5.6 18.4" />
        </>
      );
    case 'bell':
      return (
        <>
          <path d="M6 9.2a6 6 0 1 1 12 0c0 6.2 1.8 7.3 1.8 7.3H4.2S6 15.4 6 9.2" />
          <path d="M10 19.2a2 2 0 0 0 4 0" />
        </>
      );
    case 'message':
      return <path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6A2.5 2.5 0 0 1 16.5 15H9l-4 3.5V6.5" />;
    case 'video':
      return (
        <>
          <rect x="3" y="6.5" width="12" height="11" rx="2" />
          <path d="m15 10 5.5-2.5v9L15 14" />
        </>
      );
    case 'screen':
      return (
        <>
          <rect x="3" y="4" width="18" height="12" rx="2" />
          <path d="M8 20h8M12 16v4" />
        </>
      );
    case 'phone':
      return <path d="M8 4.5h2.6l1 3.6-2 1.2a11 11 0 0 0 5.1 5.1l1.2-2 3.6 1V16a1.8 1.8 0 0 1-2 1.8C10.2 17.2 6.8 13.8 6.2 6.5A1.8 1.8 0 0 1 8 4.5z" />;
    case 'file':
      return (
        <>
          <path d="M7 3.5h6.2L19 9.2V20a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 6 20V5A1.5 1.5 0 0 1 7.5 3.5H7z" />
          <path d="M13 3.6V9h5.4" />
        </>
      );
    case 'lock':
      return (
        <>
          <rect x="5" y="10" width="14" height="10" rx="2" />
          <path d="M8 10V7.5a4 4 0 0 1 8 0V10" />
        </>
      );
    default:
      return null;
  }
}

export function IconButton({
  label,
  className,
  children,
  type = 'button',
  ...rest
}: { label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} className={className ? `icon-btn ${className}` : 'icon-btn'} aria-label={label} title={label} {...rest}>
      {children}
      <span className="sr-only">{label}</span>
    </button>
  );
}

export function IconLink({ href, label, children, className }: { href: string; label: string; children: ReactNode; className?: string }) {
  return (
    <a className={className ? `icon-btn ${className}` : 'icon-btn'} href={href} aria-label={label} title={label}>
      {children}
      <span className="sr-only">{label}</span>
    </a>
  );
}
