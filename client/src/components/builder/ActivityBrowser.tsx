import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, StickyNote, X } from 'lucide-react';
import { ACTIVITY_ICONS, addActivity, BUILTIN_ACTIVITIES, useActivities } from '../../lib/activities';

/**
 * The builder's second shelf, beside the videos: things to put in a day that
 * aren't videos. An empty placeholder (videos to come), the built-in
 * activities, your own, and a way to add another. Tapping one adds it to the
 * open day, where its text, minutes and tags can be set.
 */
export default function ActivityBrowser({ onAdd }: {
  onAdd: (entry: { type: 'activity' | 'placeholder'; activity?: string; label?: string; tags?: { trainingType: string[]; bodyParts: string[]; intensity: string | null } }) => void;
}) {
  const { t } = useTranslation();
  const { custom } = useActivities();
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState('');
  const [icon, setIcon] = useState('activity');

  const create = async () => {
    const name = label.trim();
    if (!name) return;
    const made = await addActivity(name, icon);
    if (!made) return;
    onAdd({ type: 'activity', activity: made.id, label: made.label });
    setAdding(false);
    setLabel('');
    setIcon('activity');
  };

  return (
    <div className="ab">
      <button type="button" className="ab-card ab-card--placeholder" onClick={() => onAdd({ type: 'placeholder' })}>
        <span className="ab-icon"><StickyNote size={22} /></span>
        <span className="ab-text"><strong>{t('plans.builder_kind_placeholder')}</strong><span>{t('plans.builder_placeholder_card')}</span></span>
        <Plus size={18} className="ab-plus" />
      </button>

      <div className="ab-title">{t('activities.pick')}</div>
      <div className="ab-grid">
        {BUILTIN_ACTIVITIES.map(a => {
          const Icon = ACTIVITY_ICONS[a.icon];
          return (
            <button key={a.key} type="button" className="ab-card" onClick={() => onAdd({ type: 'activity', activity: a.key, label: t(`activities.${a.key}`), tags: a.tags })}>
              <span className="ab-icon"><Icon size={20} /></span>
              <span className="ab-text"><strong>{t(`activities.${a.key}`)}</strong></span>
              <Plus size={16} className="ab-plus" />
            </button>
          );
        })}
        {custom.map(a => {
          const Icon = ACTIVITY_ICONS[a.icon] || ACTIVITY_ICONS.activity;
          return (
            <button key={a.id} type="button" className="ab-card" onClick={() => onAdd({ type: 'activity', activity: a.id, label: a.label })}>
              <span className="ab-icon"><Icon size={20} /></span>
              <span className="ab-text"><strong>{a.label}</strong></span>
              <Plus size={16} className="ab-plus" />
            </button>
          );
        })}
        {!adding && (
          <button type="button" className="ab-card ab-card--new" onClick={() => setAdding(true)}>
            <span className="ab-icon"><Plus size={20} /></span>
            <span className="ab-text"><strong>{t('activities.new')}</strong></span>
          </button>
        )}
      </div>

      {adding && (
        <div className="ap-new">
          <div className="ap-new-row">
            <input type="text" autoFocus value={label} maxLength={40} placeholder={t('activities.new_name')} aria-label={t('activities.new_name')}
              onChange={e => setLabel(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void create(); } if (e.key === 'Escape') setAdding(false); }} />
            <button type="button" className="ap-new-add" disabled={!label.trim()} onClick={() => void create()}>{t('activities.add')}</button>
            <button type="button" className="ap-new-cancel" aria-label={t('profile.cancel')} onClick={() => setAdding(false)}><X size={15} /></button>
          </div>
          <div className="ap-icons" role="radiogroup" aria-label={t('activities.icon')}>
            {Object.entries(ACTIVITY_ICONS).map(([name, Icon]) => (
              <button key={name} type="button" role="radio" aria-checked={icon === name} aria-label={name} className={`ap-icon${icon === name ? ' is-on' : ''}`} onClick={() => setIcon(name)}>
                <Icon size={17} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
