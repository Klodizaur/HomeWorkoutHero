/**
 * Every tag the user can pick: the built-in lists plus the ones this profile
 * added itself (each profile has its own, as it has its own tags on videos).
 *
 * One module-level copy, loaded once and refreshed whenever someone adds or
 * removes a tag, so every open picker updates together.
 *
 * Order: the tags this profile's videos use most come first, the rest A→Z in
 * the current language — so a new library starts alphabetical and settles
 * into the user's own habits. Use counts are refreshed in the background each
 * time a picker opens and only take effect the next time one opens, so chips
 * never jump around while someone is tagging.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EQUIPMENT_ITEMS } from './equipment';
import { BODY_PARTS, THEMES, TRAINING_TYPES } from './metadata';
import { useMetaLabels } from './labels';

export type TagKind = 'training_type' | 'body_part' | 'equipment' | 'theme';
type CustomTags = Record<TagKind, string[]>;

const EMPTY: CustomTags = { training_type: [], body_part: [], equipment: [], theme: [] };

let custom: CustomTags = EMPTY;
let loading: Promise<void> | null = null;
type Usage = Record<TagKind, Record<string, number>>;
let usage: Usage = { training_type: {}, body_part: {}, equipment: {}, theme: {} };
let loadedAt = 0;
const FRESH_MS = 5000;
const listeners = new Set<(next: CustomTags) => void>();

function publish(next: CustomTags) {
  custom = next;
  listeners.forEach(listener => listener(next));
}

function load(): Promise<void> {
  if (!loading || Date.now() - loadedAt > FRESH_MS) {
    loadedAt = Date.now();
    loading = fetch('/api/library/tags')
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('tags'))))
      .then(data => {
        if (data?.usage) usage = { ...usage, ...data.usage };
        if (data?.custom) publish({ ...EMPTY, ...data.custom });
      })
      // Not signed in yet, or offline: try again next time a picker opens.
      .catch(() => { loadedAt = 0; });
  }
  return loading;
}

/** Add a tag of this kind. Resolves to the stored value (possibly an existing tag). */
export async function addTag(kind: TagKind, label: string): Promise<{ value?: string; error?: string }> {
  const res = await fetch('/api/library/tags', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, label }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { error: data?.message || data?.error || 'error' };
  if (data?.custom) publish({ ...EMPTY, ...data.custom });
  return { value: data.value };
}

/** Remove a custom tag; resolves to how many videos lost it. */
export async function removeTag(kind: TagKind, value: string): Promise<number | null> {
  const res = await fetch('/api/library/tags', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, value }),
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => ({}));
  if (data?.custom) publish({ ...EMPTY, ...data.custom });
  return typeof data?.videos === 'number' ? data.videos : 0;
}

/** The full lists for pickers and filters, built-in and custom together: most used first, then A→Z. */
export function useTagCatalog() {
  const [tags, setTags] = useState<CustomTags>(custom);
  // The use counts as they were when this picker opened (see above).
  const [order] = useState<Usage>(() => usage);
  const labels = useMetaLabels();
  const { i18n } = useTranslation();

  useEffect(() => {
    listeners.add(setTags);
    void load();
    return () => { listeners.delete(setTags); };
  }, []);

  return useMemo(() => {
    const sorted = (kind: TagKind, values: string[], label: (v: string) => string) => {
      const used = order[kind] || {};
      return [...new Set(values)].sort((a, b) =>
        (used[b] || 0) - (used[a] || 0) || label(a).localeCompare(label(b), i18n.language, { sensitivity: 'base' }));
    };
    const equipment = sorted('equipment', [...EQUIPMENT_ITEMS.map(item => item.id as string), ...tags.equipment], labels.equipment);
    return {
      trainingTypes: sorted('training_type', [...TRAINING_TYPES, ...tags.training_type], labels.trainingType),
      bodyParts: sorted('body_part', [...BODY_PARTS, ...tags.body_part], labels.bodyPart),
      themes: sorted('theme', [...THEMES, ...tags.theme], labels.theme),
      // "No equipment" isn't a piece of kit: it stays first.
      equipment: [...equipment.filter(v => v === 'no_equipment'), ...equipment.filter(v => v !== 'no_equipment')],
      custom: tags,
    };
  }, [tags, order, labels, i18n.language]);
}
