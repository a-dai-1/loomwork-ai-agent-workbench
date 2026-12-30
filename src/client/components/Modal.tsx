import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  size?: 'md' | 'lg' | 'xl';
  footer?: ReactNode;
  variant?: 'modal' | 'page';
  pageLeading?: ReactNode;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal({
  open,
  title,
  onClose,
  children,
  size = 'md',
  footer,
  variant = 'modal',
  pageLeading,
}: ModalProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open || variant !== 'modal') return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const panel = panelRef.current;
    const focusables = panel ? Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)) : [];
    const initial = focusables.find((element) => !element.hasAttribute('disabled')) ?? panel;
    window.setTimeout(() => initial?.focus(), 0);

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (element) => element.offsetParent !== null,
      );
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previous?.focus?.();
    };
  }, [open, variant]);

  useEffect(() => {
    if (!open || variant !== 'page') return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const timer = window.setTimeout(() => pageRef.current?.focus({ preventScroll: true }), 0);
    return () => {
      window.clearTimeout(timer);
      previous?.focus?.();
    };
  }, [open, variant]);

  // The stable scrollbar gutter can differ between platforms. Measure it so the
  // body keeps the same visual 24px gutter as the header and footer.
  useLayoutEffect(() => {
    if (!open || variant !== 'page') return;
    const page = pageRef.current;
    const scroll = page?.querySelector<HTMLElement>('.settings-page__scroll');
    if (!page || !scroll) return;
    const gutter = Math.max(0, scroll.offsetWidth - scroll.clientWidth);
    page.style.setProperty('--settings-scrollbar-width', `${gutter}px`);
  }, [open, variant]);

  if (!open) return null;
  if (variant === 'page') {
    return (
      <section
        ref={pageRef}
        className={`settings-page settings-page--${size}`}
        role="region"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="settings-page__header">
          <div className="settings-page__header-inner">
            {pageLeading}
            <button
              type="button"
              className="btn btn--icon btn--ghost settings-page__back"
              aria-label={t('common.back')}
              title={t('common.back')}
              onClick={onClose}
            >
              <ArrowLeft size={18} aria-hidden="true" />
            </button>
            <h2 id={titleId}>{title}</h2>
          </div>
        </header>
        <div className="settings-page__scroll">
          <div className="settings-page__body">{children}</div>
        </div>
        {footer && (
          <footer className="settings-page__footer">
            <div className="settings-page__footer-inner">{footer}</div>
          </footer>
        )}
      </section>
    );
  }
  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={`modal-panel modal-panel--${size}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="modal-header">
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="btn btn--icon btn--ghost"
            aria-label={t('common.closeDialog')}
            onClick={onClose}
          >
            <X size={19} aria-hidden="true" />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-footer">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}
