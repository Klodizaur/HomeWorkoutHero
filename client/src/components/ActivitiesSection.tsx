import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, X } from 'lucide-react';
import { confirmDialog } from '../lib/confirm';
import { notify } from '../lib/notify';
import { ACTIVITY_ICONS, addActivity, removeActivity, updateActivity, useActivities } from '../lib/activities';
import '../styles/builder.css';

/**
 * Settings: the activities you added yourself, beside your tags. Tap an
 * activity's icon to change it; × removes it (its days keep their words).
 */
export default function ActivitiesSection() {
  const { t } = useTranslation();
  const { custom } = useActivities();
  const [iconFor, setIconFor] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState('');
  const [icon, setIcon] = useState('activity');

  const remove = async (id: string, name: string) => {
    const ok = await confirmDialog({
      title: t('tags.delete_title', { name }),
      message: t('activities.yours_msg'),
      confirmLabel: t('tags.delete'),
      danger: true,
    });
    if (ok && (await removeActivity(id))) notify(t('activities.removed'), 'ok');
  };
  const create = async () => {
    if (!label.trim()) return;
    if (await addActivity(label.trim(), icon)) { setAdding(false); setLabel(''); setIcon('activity'); }
  };

  const iconGrid = (current: string, pick: (name: string) => void) => (
    <div className="ap-icons" role="radiogroup" aria-label={t('activities.icon')}>
      {Object.entries(ACTIVITY_ICONS).map(([name, Icon]) => (
        <button key={name} type="button" role="radio" aria-checked={current === name} aria-label={name} className={`ap-icon${current === name ? ' is-on' : ''}`} onClick={() => pick(name)}>
          <Icon size={17} />
        </button>
      ))}
    </div>
  );

  return (
    <section className="st-card">
      <header>
        <h2>{t('activities.yours')}</h2>
        <p>{t('activities.yours_msg')}</p>
      </header>
      <div className="ap">
        <div className="ap-chips">
          {custom.length === 0 && !adding && <p className="ap-none">{t('activities.none')}</p>}
          {custom.map(a => {
            const Icon = ACTIVITY_ICONS[a.icon] || ACTIVITY_ICONS.activity;
            return (
              <span key={a.id} className={`ap-chip ap-chip--mine${iconFor === a.id ? ' is-on' : ''}`}>
                <button type="button" className="ap-chip-icon" aria-label={t('activities.icon')} onClick={() => setIconFor(v => (v === a.id ? null : a.id))}>
                  <Icon size={15} />
                </button>
                <span>{a.label}</span>
                <button type="button" className="ap-chip-x" aria-label={t('tags.delete_title', { name: a.label })} onClick={() => void remove(a.id, a.label)}>
                  <X size={13} />
                </button>
              </span>
            );
          })}
          {!adding && (
            <button type="button" className="ap-chip ap-chip--new" onClick={() => setAdding(true)}>
              <Plus size={15} /><span>{t('activities.new')}</span>
            </button>
          )}
        </div>
        {iconFor && (() => {
          const a = custom.find(x => x.id === iconFor);
          return a ? <div className="ap-new">{iconGrid(a.icon, name => { void updateActivity(a.id, { icon: name }); })}</div> : null;
        })()}
        {adding && (
          <div className="ap-new">
            <div className="ap-new-row">
              <input type="text" autoFocus value={label} maxLength={40} placeholder={t('activities.new_name')} aria-label={t('activities.new_name')}
                onChange={e => setLabel(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void create(); } if (e.key === 'Escape') setAdding(false); }} />
              <button type="button" className="ap-new-add" disabled={!label.trim()} onClick={() => void create()}>{t('activities.add')}</button>
              <button type="button" className="ap-new-cancel" aria-label={t('profile.cancel')} onClick={() => setAdding(false)}><X size={15} /></button>
            </div>
            {iconGrid(icon, setIcon)}
          </div>
        )}
      </div>
    </section>
  );
}
