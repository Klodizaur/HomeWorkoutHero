import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { useMetaLabels } from '../../lib/labels';
import { useTagCatalog } from '../../lib/tagCatalog';
import { NoteTags } from '../../lib/builderModel';
import TagAdder from '../TagAdder';
import '../../styles/modals.css';

const toggle = (list: string[], value: string) => (list.includes(value) ? list.filter(v => v !== value) : [...list, value]);

/**
 * Tags for an activity or placeholder in a day, the same chips the video
 * editor uses: training type, body parts, equipment and intensity. They count
 * in the log's Breakdown once it's ticked off.
 */
export default function ItemTagEditor({ value, onChange }: { value: NoteTags; onChange: (next: NoteTags) => void }) {
  const { t } = useTranslation();
  const labels = useMetaLabels();
  const catalog = useTagCatalog();

  const group = (
    label: string,
    category: 'type' | 'body' | 'gear',
    kind: 'training_type' | 'body_part' | 'equipment',
    items: { value: string; label: string }[],
    selected: string[],
    set: (next: string[]) => void,
  ) => (
    <div className="md-group">
      <div className="md-label">{label}</div>
      <div className="md-chips">
        {items.map(item => {
          const on = selected.includes(item.value);
          return (
            <button key={item.value} type="button" className={`md-chip md-chip--${category}${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => set(toggle(selected, item.value))}>
              {on && <Check size={14} />}
              {item.label}
            </button>
          );
        })}
        <TagAdder kind={kind} selected={selected} onAdded={v => set(selected.includes(v) ? selected : [...selected, v])} />
      </div>
    </div>
  );

  return (
    <div className="pb-tags">
      {group(labels.sections.trainingType, 'type', 'training_type', catalog.trainingTypes.map(v => ({ value: v, label: labels.trainingType(v) })), value.trainingType, next => onChange({ ...value, trainingType: next }))}
      {group(labels.sections.bodyParts, 'body', 'body_part', catalog.bodyParts.map(v => ({ value: v, label: labels.bodyPart(v) })), value.bodyParts, next => onChange({ ...value, bodyParts: next }))}
      {group(labels.sections.equipment, 'gear', 'equipment', catalog.equipment.map(v => ({ value: v, label: labels.equipment(v) })), value.equipment, next => onChange({ ...value, equipment: next }))}
      <div className="md-group">
        <div className="md-label">{labels.sections.intensity}</div>
        <div className="rx-seg">
          {(['low', 'medium', 'high'] as const).map(level => (
            <button key={level} type="button" className={value.intensity === level ? 'is-on' : ''} aria-pressed={value.intensity === level}
              onClick={() => onChange({ ...value, intensity: value.intensity === level ? null : level })}>
              {labels.intensity(level)}
            </button>
          ))}
        </div>
      </div>
      <p className="pb-tags-note">{t('plans.builder_item_tags_note')}</p>
    </div>
  );
}
