import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Minus } from 'lucide-react';
import Modal, { CloseButton } from '../modal/Modal';
import { useMetaLabels } from '../../lib/labels';
import { useTagCatalog } from '../../lib/tagCatalog';
import { notify } from '../../lib/notify';
import { LEVELS } from '../../lib/metadata';
import TagAdder from '../TagAdder';
import type { Video } from '../../types/video';
import '../../styles/modals.css';
import '../../styles/selection.css';

type Field = 'training_type' | 'body_parts' | 'themes' | 'equipment';
type Change = 'add' | 'remove';
const KEEP = '__keep';

/**
 * Tags for many videos at once. Each tag shows whether all, some or none of
 * them have it; tapping makes it all (added to every one) or none (taken off
 * every one), and tags left alone stay as they are on each video.
 */
export default function BulkTagEditor({ videos, onClose, onSaved }: {
  videos: Video[];
  onClose: () => void;
  onSaved: (updated: Video[]) => void;
}) {
  const { t } = useTranslation();
  const labels = useMetaLabels();
  const catalog = useTagCatalog();
  const [changes, setChanges] = useState<Record<string, Change>>({});
  const [intensity, setIntensity] = useState<string>(KEEP);
  const [level, setLevel] = useState<string>(KEEP);
  const [saving, setSaving] = useState(false);

  // How many of the videos have each tag now.
  const counts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const v of videos) {
      for (const [field, list] of [['training_type', v.training_type], ['body_parts', v.body_parts], ['themes', v.themes], ['equipment', v.equipment]] as const) {
        for (const tag of (list as string[] | undefined) || []) out[`${field}:${tag}`] = (out[`${field}:${tag}`] || 0) + 1;
      }
    }
    return out;
  }, [videos]);

  const stateOf = (field: Field, tag: string): 'all' | 'some' | 'none' => {
    const change = changes[`${field}:${tag}`];
    if (change === 'add') return 'all';
    if (change === 'remove') return 'none';
    const n = counts[`${field}:${tag}`] || 0;
    return n === 0 ? 'none' : n >= videos.length ? 'all' : 'some';
  };
  const flip = (field: Field, tag: string) => {
    const key = `${field}:${tag}`;
    const now = stateOf(field, tag);
    setChanges(prev => {
      const next = { ...prev };
      const want: Change = now === 'all' ? 'remove' : 'add';
      // Back to how it was: no change at all.
      const n = counts[key] || 0;
      const original = n === 0 ? 'none' : n >= videos.length ? 'all' : 'some';
      if ((want === 'add' && original === 'all') || (want === 'remove' && original === 'none')) delete next[key];
      else next[key] = want;
      return next;
    });
  };

  const group = (title: string, field: Field, kind: 'training_type' | 'body_part' | 'equipment' | 'theme', category: 'type' | 'theme' | 'body' | 'gear', items: { value: string; label: string }[]) => (
    <div className="md-group">
      <div className="md-label">{title}</div>
      <div className="md-chips">
        {items.map(item => {
          const state = stateOf(field, item.value);
          const changed = Boolean(changes[`${field}:${item.value}`]);
          return (
            <button key={item.value} type="button"
              className={`md-chip md-chip--${category}${state === 'all' ? ' is-on' : ''}${state === 'some' ? ' is-some' : ''}${changed ? ' is-changed' : ''}`}
              aria-pressed={state === 'all' ? true : state === 'some' ? 'mixed' : false}
              title={state === 'some' ? t('library.bulk_some', { count: counts[`${field}:${item.value}`] || 0, total: videos.length }) : undefined}
              onClick={() => flip(field, item.value)}>
              {state === 'all' && <Check size={14} />}
              {state === 'some' && <Minus size={14} />}
              {item.label}
            </button>
          );
        })}
        <TagAdder kind={kind} onAdded={v => setChanges(prev => ({ ...prev, [`${field}:${v}`]: 'add' }))} />
      </div>
    </div>
  );

  const pending = Object.keys(changes).length + (intensity !== KEEP ? 1 : 0) + (level !== KEEP ? 1 : 0);

  const save = async () => {
    const add: Record<Field, string[]> = { training_type: [], body_parts: [], themes: [], equipment: [] };
    const remove: Record<Field, string[]> = { training_type: [], body_parts: [], themes: [], equipment: [] };
    for (const [key, change] of Object.entries(changes)) {
      const [field, ...rest] = key.split(':');
      (change === 'add' ? add : remove)[field as Field].push(rest.join(':'));
    }
    setSaving(true);
    try {
      const res = await fetch('/api/library/videos/bulk-tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: videos.map(v => v.id), add, remove,
          ...(intensity !== KEEP ? { intensity } : {}),
          ...(level !== KEEP ? { level } : {}),
        }),
      });
      if (!res.ok) throw new Error('save');
      const data = await res.json();
      const before = data.before || [];
      // A few seconds to take it back, in case it went on the wrong videos.
      notify(t('library.bulk_saved', { count: data.updated }), 'ok', {
        duration: 8000,
        action: before.length ? {
          label: t('library.undo'),
          run: () => {
            fetch('/api/library/videos/restore-tags', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ videos: before }),
            })
              .then(r => { if (!r.ok) throw new Error('undo'); return r.json(); })
              .then(undone => { onSaved(undone.videos || []); notify(t('library.bulk_undone'), 'ok'); })
              .catch(() => notify(t('settings.failed_save')));
          },
        } : undefined,
      });
      onSaved(data.videos || []);
    } catch {
      notify(t('settings.failed_save'));
    } finally {
      setSaving(false);
    }
  };

  const seg = (value: string, set: (v: string) => void, options: { value: string; label: string }[]) => (
    <div className="rx-seg bulk-seg">
      {options.map(o => (
        <button key={o.value} type="button" className={value === o.value ? 'is-on' : ''} aria-pressed={value === o.value} onClick={() => set(o.value)}>{o.label}</button>
      ))}
    </div>
  );

  return (
    <Modal width={720} onClose={onClose} busy={saving} label={t('library.edit_tags')}>
      <div className="md-head">
        <div className="md-head-text">
          <h2 className="md-title">{t('library.bulk_title', { count: videos.length })}</h2>
          <div className="md-sub">{t('library.bulk_sub')}</div>
        </div>
        <CloseButton onClick={onClose} disabled={saving} />
      </div>
      <div className="md-body bulk-body">
        <div className="bulk-legend" aria-label={t('library.bulk_legend')}>
          <span className="bulk-legend-label">{t('library.bulk_legend')}</span>
          <span><span className="md-chip md-chip--type is-on"><Check size={12} />{t('library.bulk_all')}</span></span>
          <span><span className="md-chip md-chip--type is-some"><Minus size={12} />{t('library.bulk_some_short')}</span></span>
          <span><span className="md-chip md-chip--type">{t('library.bulk_none')}</span></span>
        </div>
        {group(labels.sections.trainingType, 'training_type', 'training_type', 'type', catalog.trainingTypes.map(v => ({ value: v, label: labels.trainingType(v) })))}
        {group(labels.sections.bodyParts, 'body_parts', 'body_part', 'body', catalog.bodyParts.map(v => ({ value: v, label: labels.bodyPart(v) })))}
        {group(labels.sections.themes, 'themes', 'theme', 'theme', catalog.themes.map(v => ({ value: v, label: labels.theme(v) })))}
        {group(labels.sections.equipment, 'equipment', 'equipment', 'gear', catalog.equipment.map(v => ({ value: v, label: labels.equipment(v) })))}
        <div className="md-group">
          <div className="md-label">{labels.sections.intensity}</div>
          {seg(intensity, setIntensity, [{ value: KEEP, label: t('library.bulk_keep') }, ...(['low', 'medium', 'high'] as const).map(v => ({ value: v, label: labels.intensity(v) })), { value: '', label: t('library.bulk_clear') }])}
        </div>
        <div className="md-group">
          <div className="md-label">{labels.sections.level}</div>
          {seg(level, setLevel, [{ value: KEEP, label: t('library.bulk_keep') }, ...LEVELS.map(v => ({ value: v, label: labels.level(v) })), { value: '', label: t('library.bulk_clear') }])}
        </div>
      </div>
      <div className="md-foot">
        <button type="button" className="md-btn" onClick={onClose} disabled={saving}>{t('profile.cancel')}</button>
        <button type="button" className="md-btn md-btn--primary" style={{ flex: 2 }} disabled={saving || pending === 0} onClick={save}>
          {saving ? t('library.bulk_saving') : t('library.bulk_apply', { count: videos.length })}
        </button>
      </div>
    </Modal>
  );
}
