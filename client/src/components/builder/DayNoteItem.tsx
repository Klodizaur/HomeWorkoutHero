import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, GripVertical, StickyNote, Tag, X } from 'lucide-react';
import { BuilderNote } from '../../lib/builderModel';
import { ActivityIcon, BUILTIN_ACTIVITIES, useActivities } from '../../lib/activities';
import { useMetaLabels } from '../../lib/labels';
import ActivityPicker from './ActivityPicker';
import ItemTagEditor from './ItemTagEditor';

/**
 * An activity or placeholder in a day, among its videos: dragged by its grip
 * like they are, and opened in place to set its text, minutes, which activity
 * it is, and its tags. New ones open ready to type.
 */
/** How an item in a day is dragged (the same for videos, activities and placeholders). */
export interface DragProps {
  draggable: true;
  onDragStart: (e: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd: () => void;
  onDragOver: (e: React.DragEvent<HTMLDivElement>) => void;
  onDrop: (e: React.DragEvent<HTMLDivElement>) => void;
}

export default function DayNoteItem({ note, startOpen, onChange, onRemove, drag, moving }: {
  note: BuilderNote;
  startOpen?: boolean;
  onChange: (next: BuilderNote) => void;
  onRemove: () => void;
  /** The same drag handlers the video rows use. */
  drag: DragProps;
  /** It's the one being dragged. */
  moving?: boolean;
}) {
  const { t } = useTranslation();
  const labels = useMetaLabels();
  const [open, setOpen] = useState(Boolean(startOpen));
  const [tagsOpen, setTagsOpen] = useState(false);
  // Which activity it is: one line once chosen (usually from the shelf); the
  // full list only when there's none yet, or to change it.
  const [picking, setPicking] = useState(false);
  const { custom } = useActivities();
  const activityName = !note.activity ? ''
    : BUILTIN_ACTIVITIES.some(a => a.key === note.activity) ? t(`activities.${note.activity}`)
    : custom.find(a => a.id === note.activity)?.label || '';
  const isActivity = note.type === 'activity';
  const tagCount = note.tags.trainingType.length + note.tags.bodyParts.length + note.tags.equipment.length + (note.tags.intensity ? 1 : 0);
  const tagWords = [...note.tags.trainingType.map(v => labels.trainingType(v)), ...note.tags.bodyParts.map(v => labels.bodyPart(v))].slice(0, 3);

  const minutesText = note.minutes ? String(note.minutes) : '';
  const setMinutes = (raw: string) => {
    const n = Number(raw.replace(/[^0-9]/g, '').slice(0, 3));
    onChange({ ...note, minutes: n >= 1 && n <= 600 ? n : undefined });
  };

  return (
    <div className={`pb-item pb-item--note${isActivity ? ' is-activity' : ''}${open ? ' is-open' : ''}${moving ? ' is-moving' : ''}`} {...(open ? {} : drag)}>
      <div className="pb-note-row">
        <GripVertical size={16} className="pb-grip" />
        <button type="button" className="pb-note-body" onClick={() => setOpen(o => !o)} aria-expanded={open}>
          <span className="pb-item-thumb pb-note-thumb">
            {isActivity ? <ActivityIcon activity={note.activity} text={note.text} size={18} /> : <StickyNote size={18} aria-hidden />}
          </span>
          <span className="pb-note-text">
            <span className="pb-note-kicker">
              {t(isActivity ? 'plans.builder_activity_kicker' : 'plans.builder_note_kicker')}
              {note.minutes ? <> · {t('plans.builder_note_minutes', { count: note.minutes })}</> : null}
              {tagWords.length > 0 && <> · {tagWords.join(', ')}</>}
            </span>
            <span className="pb-item-title rx-clamp-2">{note.text || t(isActivity ? 'plans.builder_activity_hint' : 'plans.builder_placeholder_hint')}</span>
          </span>
          <ChevronDown size={16} className="pb-note-caret" />
        </button>
        <button type="button" className="pb-item-remove" aria-label={t('plans.builder_note_remove')} title={t('plans.builder_note_remove')} onClick={onRemove}>
          <X size={17} />
        </button>
      </div>

      {open && (
        <div className="pb-note-panel">
          {isActivity && (activityName && !picking ? (
            <button type="button" className="pb-note-activity" onClick={() => setPicking(true)}>
              <span className="pb-note-activity-icon"><ActivityIcon activity={note.activity} text={note.text} size={16} /></span>
              <span className="pb-note-activity-name">{activityName}</span>
              <span className="pb-note-activity-change">{t('plans.builder_activity_change')}</span>
            </button>
          ) : (
            <ActivityPicker
              value={note.activity}
              onPick={(key, label) => {
                onChange({ ...note, activity: note.activity === key ? undefined : key, text: note.text.trim() ? note.text : label });
                setPicking(false);
              }}
            />
          ))}
          <div className="pb-daynote">
            <input
              type="text"
              autoFocus={startOpen}
              value={note.text}
              maxLength={200}
              aria-label={t('plans.builder_note_label')}
              placeholder={t(isActivity ? 'plans.builder_activity_hint' : 'plans.builder_placeholder_hint')}
              onChange={e => onChange({ ...note, text: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setOpen(false); } }}
            />
            <label className="pb-daynote-min" title={t('plans.builder_note_minutes_label')}>
              <input type="number" inputMode="numeric" min={1} max={600} step={1} value={minutesText} placeholder="–"
                aria-label={t('plans.builder_note_minutes_label')} onChange={e => setMinutes(e.target.value)} />
              <span>{t('plans.builder_note_min')}</span>
            </label>
          </div>
          <div className="pb-note-actions">
            <button type="button" className={`pb-tags-toggle${tagsOpen ? ' is-on' : ''}`} onClick={() => setTagsOpen(o => !o)} aria-expanded={tagsOpen}>
              <Tag size={14} />
              {tagCount ? t('plans.builder_item_tags_n', { count: tagCount }) : t('plans.builder_item_tags')}
              <ChevronDown size={14} />
            </button>
            <button type="button" className="rx-btn rx-btn--primary pb-note-done" disabled={!note.text.trim()} onClick={() => { setOpen(false); setTagsOpen(false); setPicking(false); }}>
              <Check size={15} />{t('plans.builder_done')}
            </button>
          </div>
          {tagsOpen && <ItemTagEditor value={note.tags} onChange={tags => onChange({ ...note, tags })} />}
        </div>
      )}
    </div>
  );
}
