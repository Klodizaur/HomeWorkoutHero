import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Plus, X } from 'lucide-react';
import { ACTIVITY_ICONS, addActivity, BUILTIN_ACTIVITIES, useActivities } from '../../lib/activities';

/**
 * Pick what an activity day is: the built-in activities and your own, as
 * chips with their icons. "New activity" adds one of your own, with a name and
 * an icon from the set, and picks it.
 */
export default function ActivityPicker({ value, onPick }: {
  value?: string;
  onPick: (key: string, label: string) => void;
}) {
  const { t } = useTranslation();
  const { custom } = useActivities();
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState('');
  const [icon, setIcon] = useState('activity');
  const [saving, setSaving] = useState(false);

  const chips = [
    ...BUILTIN_ACTIVITIES.map(a => ({ key: a.key, label: t(`activities.${a.key}`), icon: a.icon })),
    ...custom.map(a => ({ key: a.id, label: a.label, icon: a.icon })),
  ];

  const create = async () => {
    const name = label.trim();
    if (!name) return;
    setSaving(true);
    const made = await addActivity(name, icon);
    setSaving(false);
    if (!made) return;
    onPick(made.id, made.label);
    setAdding(false);
    setLabel('');
    setIcon('activity');
  };

  // Chips don't take focus from the day's text, or its blur would save the day.
  const keep = (e: React.MouseEvent) => e.preventDefault();

  return (
    <div className="ap">
      <div className="ap-chips" role="listbox" aria-label={t('activities.pick')}>
        {chips.map(c => {
          const Icon = ACTIVITY_ICONS[c.icon] || ACTIVITY_ICONS.activity;
          const on = value === c.key;
          return (
            <button key={c.key} type="button" role="option" aria-selected={on} className={`ap-chip${on ? ' is-on' : ''}`} onMouseDown={keep} onClick={() => onPick(c.key, c.label)}>
              <Icon size={15} aria-hidden />
              <span>{c.label}</span>
              {on && <Check size={13} className="ap-chip-check" />}
            </button>
          );
        })}
        {!adding && (
          <button type="button" className="ap-chip ap-chip--new" onMouseDown={keep} onClick={() => setAdding(true)}>
            <Plus size={15} aria-hidden />
            <span>{t('activities.new')}</span>
          </button>
        )}
      </div>

      {adding && (
        <div className="ap-new">
          <div className="ap-new-row">
            <input
              type="text"
              autoFocus
              value={label}
              maxLength={40}
              placeholder={t('activities.new_name')}
              aria-label={t('activities.new_name')}
              onChange={e => setLabel(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); create(); }
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setAdding(false); }
              }}
            />
            <button type="button" className="ap-new-add" disabled={!label.trim() || saving} onMouseDown={keep} onClick={create}>{t('activities.add')}</button>
            <button type="button" className="ap-new-cancel" aria-label={t('profile.cancel')} onMouseDown={keep} onClick={() => setAdding(false)}><X size={15} /></button>
          </div>
          <div className="ap-icons" role="radiogroup" aria-label={t('activities.icon')}>
            {Object.entries(ACTIVITY_ICONS).map(([name, Icon]) => (
              <button key={name} type="button" role="radio" aria-checked={icon === name} aria-label={name} className={`ap-icon${icon === name ? ' is-on' : ''}`} onMouseDown={keep} onClick={() => setIcon(name)}>
                <Icon size={17} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
