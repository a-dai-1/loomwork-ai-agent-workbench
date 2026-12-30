import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Download, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LIMITS, SKILL_NAME_PATTERN } from '@shared/constants';
import { parseSkillMarkdown, serializeSkillMarkdown } from '@shared/skill-markdown';
import type { Skill } from '@shared/types';
import { api } from '@/lib/api';
import { downloadTextFile } from '@/lib/download';
import { describeError } from '@/lib/errors';
import { ConfirmDialog } from './ConfirmDialog';
import { InlineNotice } from './InlineNotice';
import { Modal } from './Modal';
import { Spinner } from './Spinner';
import { Switch } from './Switch';
import { useToast } from './toast-context';

interface SkillFormState {
  name: string;
  title: string;
  description: string;
  content: string;
  enabled: boolean;
}

const EMPTY_FORM: SkillFormState = {
  name: '',
  title: '',
  description: '',
  content: '',
  enabled: true,
};

interface SkillSettingsProps {
  open: boolean;
  onClose: () => void;
  pageLeading?: ReactNode;
}

export function SkillSettings({ open, onClose, pageLeading }: SkillSettingsProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [skills, setSkills] = useState<Skill[]>([]);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<'list' | 'form'>('list');
  const [editing, setEditing] = useState<Skill | null>(null);
  const [form, setForm] = useState<SkillFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState<Skill | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = async (): Promise<void> => {
    setLoading(true);
    try {
      const result = await api<{ skills: Skill[] }>('/skills');
      setSkills(result.skills);
    } catch (error) {
      toast.push(describeError(t, error) || t('toast.loadFailed'), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setView('list');
    setEditing(null);
    setFormError(null);
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const replaceSkill = (skill: Skill): void => {
    setSkills((current) => {
      const index = current.findIndex((item) => item.id === skill.id);
      if (index < 0) return [...current, skill];
      const copy = [...current];
      copy[index] = skill;
      return copy;
    });
  };

  const setBusy = (id: string, busy: boolean): void => {
    setBusyIds((current) => {
      const next = new Set(current);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const openCreate = (): void => {
    setEditing(null);
    setForm({ ...EMPTY_FORM });
    setFormError(null);
    setView('form');
  };

  const openEdit = (skill: Skill): void => {
    setEditing(skill);
    setForm({
      name: skill.name,
      title: skill.title,
      description: skill.description,
      content: skill.content,
      enabled: skill.enabled,
    });
    setFormError(null);
    setView('form');
  };

  const validate = (): string | null => {
    if (!editing && !SKILL_NAME_PATTERN.test(form.name.trim())) return t('skills.validationName');
    if (!form.title.trim()) return t('skills.validationTitle');
    if (form.description.trim().length > 300) return t('skills.validationDesc');
    if (!form.content.trim()) return t('skills.validationContent');
    if (form.content.length > LIMITS.skillContentChars) return t('skills.validationContent');
    return null;
  };

  const handleSubmit = async (): Promise<void> => {
    if (saving) return;
    const validation = validate();
    if (validation) {
      setFormError(validation);
      return;
    }
    setFormError(null);
    setSaving(true);
    try {
      const body = {
        ...(editing ? {} : { name: form.name.trim() }),
        title: form.title.trim(),
        description: form.description.trim(),
        content: form.content.trim(),
        enabled: form.enabled,
      };
      const result = await api<{ skill: Skill }>(
        editing ? `/skills/${encodeURIComponent(editing.id)}` : '/skills',
        { method: editing ? 'PUT' : 'POST', body },
      );
      replaceSkill(result.skill);
      toast.push(t(editing ? 'skills.updated' : 'skills.created'));
      setEditing(null);
      setView('list');
    } catch (error) {
      setFormError(describeError(t, error));
    } finally {
      setSaving(false);
    }
  };

  const toggleSkill = async (skill: Skill): Promise<void> => {
    if (busyIds.has(skill.id)) return;
    setBusy(skill.id, true);
    const next = !skill.enabled;
    try {
      const result = await api<{ skill: Skill }>(`/skills/${encodeURIComponent(skill.id)}`, {
        method: 'PUT',
        body: { enabled: next },
      });
      replaceSkill(result.skill);
      toast.push(t(next ? 'skills.enabledToast' : 'skills.disabledToast', { title: skill.title }));
    } catch (error) {
      toast.push(describeError(t, error) || t('toast.saveFailed'), 'error');
    } finally {
      setBusy(skill.id, false);
    }
  };

  const exportSkill = (skill: Skill): void => {
    const filename = `${skill.name}.md`;
    downloadTextFile(
      filename,
      serializeSkillMarkdown({
        name: skill.name,
        title: skill.title,
        description: skill.description,
        content: skill.content,
      }),
    );
    toast.push(t('skills.exported', { file: filename }));
  };

  const handleImportFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    try {
      const parsed = parseSkillMarkdown(await file.text(), file.name);
      if (!parsed) {
        toast.push(t('skills.importError'), 'error');
        return;
      }
      setEditing(null);
      setForm({
        name: SKILL_NAME_PATTERN.test(parsed.name)
          ? parsed.name
          : `imported-${Date.now().toString(36)}`,
        title: parsed.title || file.name,
        description: parsed.description,
        content: parsed.content,
        enabled: true,
      });
      setFormError(null);
      setView('form');
      toast.push(t('skills.importSuccess'));
    } catch {
      toast.push(t('skills.importError'), 'error');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const confirmDelete = async (): Promise<void> => {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await api<void>(`/skills/${encodeURIComponent(deleting.id)}`, { method: 'DELETE' });
      setSkills((current) => current.filter((item) => item.id !== deleting.id));
      setDeleting(null);
      toast.push(t('skills.deleted'));
    } catch (error) {
      toast.push(describeError(t, error) || t('toast.deleteFailed'), 'error');
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleBack = (): void => {
    if (saving) return;
    if (view === 'form') {
      setView('list');
      setEditing(null);
    } else {
      onClose();
    }
  };

  const footer =
    view === 'form' ? (
      <>
        <button
          type="button"
          className="btn btn--secondary"
          onClick={() => {
            setView('list');
            setEditing(null);
          }}
          disabled={saving}
        >
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          form="skill-settings-form"
          className="btn btn--primary"
          disabled={saving}
        >
          {saving && <Spinner size="sm" />}
          <span>
            {saving ? t('common.saving') : editing ? t('skills.saveSubmit') : t('skills.addSubmit')}
          </span>
        </button>
      </>
    ) : (
      <button type="button" className="btn btn--secondary" onClick={onClose}>
        {t('common.backToChat')}
      </button>
    );

  return (
    <>
      <Modal
        open={open}
        title={
          view === 'form'
            ? t(editing ? 'skills.modalEditTitle' : 'skills.modalAddTitle')
            : t('skills.title')
        }
        onClose={handleBack}
        size="xl"
        variant="page"
        pageLeading={pageLeading}
        footer={footer}
      >
        {view === 'list' ? (
          <div className="settings-stack">
            <div className="settings-toolbar">
              <p className="settings-tip">{t('skills.subtitle')}</p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".md,.markdown,.txt,text/markdown,text/plain"
                className="sr-only"
                tabIndex={-1}
                onChange={(event) => void handleImportFile(event.target.files?.[0])}
              />
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={14} aria-hidden="true" />
                {t('skills.import')}
              </button>
              <button type="button" className="btn btn--primary btn--sm" onClick={openCreate}>
                <Plus size={15} aria-hidden="true" />
                {t('skills.add')}
              </button>
            </div>

            {loading ? (
              <div className="settings-loading">
                <Spinner />
                <span>{t('common.loading')}</span>
              </div>
            ) : skills.length === 0 ? (
              <div className="settings-empty">
                <strong>{t('skills.emptyTitle')}</strong>
                <span>{t('skills.emptyBody')}</span>
              </div>
            ) : (
              <div className="settings-table">
                <div className="settings-table__head settings-table__head--skills">
                  <span>{t('skills.titleLabel')}</span>
                  <span>{t('skills.descLabel')}</span>
                  <span>{t('common.status')}</span>
                  <span>{t('common.actions')}</span>
                </div>
                {skills.map((skill) => (
                  <div key={skill.id} className="settings-table__row settings-table__row--skills">
                    <div className="settings-table__primary">
                      <strong>{skill.title}</strong>
                      <span>
                        <code>{skill.name}</code>
                        <span className="tag tag--blue">{t('skills.custom')}</span>
                      </span>
                    </div>
                    <div className="settings-table__desc">
                      {skill.description || t('skills.noDescription')}
                    </div>
                    <div className="settings-table__state">
                      <Switch
                        checked={skill.enabled}
                        onChange={() => void toggleSkill(skill)}
                        label={t('skills.enableToggle', { title: skill.title })}
                        busy={busyIds.has(skill.id)}
                      />
                      <span className={`tag ${skill.enabled ? 'tag--green' : 'tag--muted'}`}>
                        {skill.enabled ? t('skills.enabled') : t('skills.disabled')}
                      </span>
                    </div>
                    <div className="settings-table__actions">
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => openEdit(skill)}
                      >
                        <Pencil size={13} aria-hidden="true" />
                        {t('skills.edit')}
                      </button>
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => exportSkill(skill)}
                      >
                        <Download size={13} aria-hidden="true" />
                        {t('skills.export')}
                      </button>
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm btn--ghost-danger"
                        onClick={() => setDeleting(skill)}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                        {t('skills.delete')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <form
            id="skill-settings-form"
            className="settings-stack"
            onSubmit={(event) => {
              event.preventDefault();
              void handleSubmit();
            }}
          >
            {formError && <InlineNotice tone="error">{formError}</InlineNotice>}
            <div className="form-grid-2">
              <label className="field">
                <span className="field__label">{t('skills.name')}</span>
                <input
                  className="input input--mono"
                  value={form.name}
                  onChange={(event) => {
                    if (editing) return;
                    setForm((current) => ({
                      ...current,
                      name: event.target.value.toLowerCase(),
                    }));
                  }}
                  placeholder={t('skills.namePlaceholder')}
                  disabled={editing !== null}
                  maxLength={LIMITS.skillNameChars}
                  spellCheck={false}
                  autoComplete="off"
                />
                <span className="field__hint">{t('skills.nameHint')}</span>
              </label>
              <label className="field">
                <span className="field__label">{t('skills.titleLabel')}</span>
                <input
                  className="input"
                  value={form.title}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, title: event.target.value }))
                  }
                  placeholder={t('skills.titlePlaceholder')}
                  maxLength={LIMITS.skillTitleChars}
                />
              </label>
            </div>
            <label className="field">
              <span className="field__label">{t('skills.descLabel')}</span>
              <input
                className="input"
                value={form.description}
                onChange={(event) =>
                  setForm((current) => ({ ...current, description: event.target.value }))
                }
                placeholder={t('skills.descPlaceholder')}
                maxLength={300}
              />
              <span className="field__hint">{t('skills.descHint')}</span>
            </label>
            <label className="field">
              <span className="field__label-row">
                <span className="field__label">{t('skills.contentLabel')}</span>
                <span className="field__counter">
                  {t('skills.contentChars', {
                    count: form.content.length,
                    max: LIMITS.skillContentChars,
                  })}
                </span>
              </span>
              <textarea
                className="input textarea textarea--mono textarea--tall"
                value={form.content}
                onChange={(event) =>
                  setForm((current) => ({ ...current, content: event.target.value }))
                }
                placeholder={t('skills.contentPlaceholder')}
                rows={11}
                spellCheck={false}
              />
              <span className="field__hint">{t('skills.contentHint')}</span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(event) =>
                  setForm((current) => ({ ...current, enabled: event.target.checked }))
                }
              />
              <span>{t('skills.enabledLabel')}</span>
            </label>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={deleting !== null}
        title={t('skills.deleteTitle')}
        confirmLabel={t('skills.deleteConfirm')}
        onConfirm={() => void confirmDelete()}
        onClose={() => {
          if (!deleteBusy) setDeleting(null);
        }}
        busy={deleteBusy}
      >
        <p>{t('skills.deleteBody', { title: deleting?.title ?? '' })}</p>
      </ConfirmDialog>
    </>
  );
}
