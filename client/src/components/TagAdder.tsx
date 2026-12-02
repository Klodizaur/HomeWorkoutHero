import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { addTag, TagKind, useTagCatalog } from '../lib/tagCatalog';
import { useMetaLabels } from '../lib/labels';
import { foldTag, matchTags } from '../lib/tagMatch';

/**
 * The small "+" at the end of a tag group. Opens into a small field in place.
 * As you type it suggests the tags of this same kind that match — built in or
 * your own — so "yoga" offers Yoga block under equipment, or Yoga under
 * training types; picking one uses it. Enter on something new adds it to your
 * list and hands its stored value back (an existing tag's, if the name only
 * differs in case).
 */
export default function TagAdder({ kind, onAdded, selected = [] }: { kind: TagKind; onAdded?: (value: string) => void; selected?: string[] }) {
  const { t } = useTranslation();
  const labels = useMetaLabels();
  const catalog = useTagCatalog();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The highlighted suggestion (arrow keys), or -1 for "add what I typed".
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { if (open) inputRef.current?.focus(); }, [open]);

  // Only this kind's tags: adding a training type never offers equipment.
  const all = useMemo(() => {
    switch (kind) {
      case 'equipment': return catalog.equipment.map(v => ({ value: v, label: labels.equipment(v) }));
      case 'body_part': return catalog.bodyParts.map(v => ({ value: v, label: labels.bodyPart(v) }));
      case 'theme': return catalog.themes.map(v => ({ value: v, label: labels.theme(v) }));
      default: return catalog.trainingTypes.map(v => ({ value: v, label: labels.trainingType(v) }));
    }
  }, [kind, catalog, labels]);
  const suggestions = useMemo(() => matchTags(label, all), [label, all]);
  const exact = suggestions.find(s => foldTag(s.label) === foldTag(label) || foldTag(s.value) === foldTag(label));

  const close = () => { setOpen(false); setLabel(''); setError(''); setActive(-1); };

  const pick = (value: string) => {
    onAdded?.(value);
    close();
  };

  const submit = async () => {
    if (!label.trim() || busy) return;
    // An existing tag with this name is that tag, not a new one.
    if (exact) return pick(exact.value);
    setBusy(true);
    const result = await addTag(kind, label);
    setBusy(false);
    if (result.value) pick(result.value);
    else setError(result.error || t('tags.add_failed'));
  };

  if (!open) {
    return (
      <button type="button" className="md-chip md-chip--add md-chip--plus" onClick={() => setOpen(true)} title={t('tags.add_own')} aria-label={t('tags.add_own')}>
        <Plus size={16} />
      </button>
    );
  }

  return (
    <span className="md-tag-add">
      <span className="md-tag-field">
        <input
          ref={inputRef}
          className="md-tag-input"
          value={label}
          maxLength={32}
          placeholder={t('tags.name_placeholder')}
          role="combobox"
          aria-expanded={suggestions.length > 0}
          aria-autocomplete="list"
          onChange={e => { setLabel(e.target.value); setError(''); setActive(-1); }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown' && suggestions.length) { e.preventDefault(); setActive(i => Math.min(suggestions.length - 1, i + 1)); }
            if (e.key === 'ArrowUp' && suggestions.length) { e.preventDefault(); setActive(i => Math.max(-1, i - 1)); }
            if (e.key === 'Enter') {
              e.preventDefault();
              if (active >= 0 && suggestions[active]) pick(suggestions[active].value);
              else void submit();
            }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
          }}
          onBlur={() => { if (!label.trim()) close(); }}
        />
        {suggestions.length > 0 && (
          <span className="md-tag-suggest" role="listbox">
            {suggestions.map((s, i) => (
              <button
                key={s.value}
                type="button"
                role="option"
                aria-selected={i === active}
                className={`md-tag-option${i === active ? ' is-active' : ''}`}
                // Keep focus in the field so a click isn't lost to its blur.
                onMouseDown={e => e.preventDefault()}
                onClick={() => pick(s.value)}
              >
                <span>{s.label}</span>
                {selected.includes(s.value) && <Check size={14} />}
              </button>
            ))}
          </span>
        )}
      </span>
      <button type="button" className="md-chip md-chip--add is-on" onMouseDown={e => e.preventDefault()} onClick={() => void submit()} disabled={busy || !label.trim()}>
        {exact ? t('tags.use') : t('tags.add')}
      </button>
      {error && <span className="md-tag-error">{error}</span>}
    </span>
  );
}
