import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { BookOpen, Database, HardDrive, Lock, Search, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '@/lib/api';
import { Modal } from './Modal';

interface KbSettingsProps {
  open: boolean;
  onClose: () => void;
  pageLeading?: ReactNode;
}

const PHASES = [
  { number: '01', title: 'knowledge.phase1Title', body: 'knowledge.phase1Body', icon: BookOpen },
  { number: '02', title: 'knowledge.phase2Title', body: 'knowledge.phase2Body', icon: Database },
  { number: '03', title: 'knowledge.phase3Title', body: 'knowledge.phase3Body', icon: Search },
] as const;

export function KbSettings({ open, onClose, pageLeading }: KbSettingsProps) {
  const { t } = useTranslation();

  useEffect(() => {
    if (!open) return;
    void api('/knowledge').catch(() => undefined);
  }, [open]);

  return (
    <Modal
      open={open}
      title={t('knowledge.title')}
      onClose={onClose}
      size="lg"
      variant="page"
      pageLeading={pageLeading}
      footer={
        <button type="button" className="btn btn--secondary" onClick={onClose}>
          {t('common.backToChat')}
        </button>
      }
    >
      <div className="kb-settings">
        <div className="kb-settings__hero">
          <div className="kb-settings__top">
            <span className="kb-settings__icon">
              <BookOpen size={25} aria-hidden="true" />
            </span>
            <span className="pill pill--amber">{t('knowledge.badge')}</span>
          </div>
          <h3>{t('knowledge.heroTitle')}</h3>
          <p>{t('knowledge.heroBody')}</p>
          <button type="button" className="btn btn--secondary" disabled title={t('knowledge.note')}>
            <Lock size={15} aria-hidden="true" />
            <span>{t('knowledge.disabledAction')}</span>
          </button>
          <p className="kb-settings__note">{t('knowledge.note')}</p>
        </div>

        <div className="kb-settings__principles">
          <span>
            <ShieldCheck size={15} aria-hidden="true" />
            {t('knowledge.principle1')}
          </span>
          <span>
            <HardDrive size={15} aria-hidden="true" />
            {t('knowledge.principle2')}
          </span>
          <span>
            <Search size={15} aria-hidden="true" />
            {t('knowledge.principle3')}
          </span>
        </div>

        <div className="kb-settings__phases">
          {PHASES.map((phase) => {
            const Icon = phase.icon;
            return (
              <div key={phase.number} className="kb-settings__phase">
                <div>
                  <span>{phase.number}</span>
                  <Icon size={16} aria-hidden="true" />
                </div>
                <strong>{t(phase.title)}</strong>
                <p>{t(phase.body)}</p>
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
