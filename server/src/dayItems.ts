/**
 * A day is an ordered list of items: videos, activities (swimming) and
 * placeholders (videos still to come), as many of each as you like, in any
 * order. Activities and placeholders carry their own text, minutes and tags,
 * and each is ticked off on its own.
 *
 * Stored in `workouts.items` (JSON, videos included, for the order) next to
 * the columns everything else already reads: `video_ids` (the videos, in
 * order), and, for a day without videos, `placeholder` with its first item in
 * name / placeholder_kind / placeholder_minutes / activity. Days saved before
 * items existed have no `items`: they're read as the same list, so nothing is
 * rewritten and nothing older (the TV, old plan files) needs to know.
 */
import { nanoid } from 'nanoid';
import { ACTIVITY_PART } from './activities.js';

export interface ItemTags { trainingType: string[]; bodyParts: string[]; equipment: string[]; intensity: string | null }
export interface VideoItem { type: 'video'; id: string }
export interface TextItem {
  type: 'activity' | 'placeholder';
  key: string;
  text: string;
  minutes: number | null;
  activity: string | null;
  tags: ItemTags;
}
export type DayItem = VideoItem | TextItem;

export interface WorkoutRow {
  id: string;
  name?: string | null;
  video_ids: string | null;
  placeholder?: number | null;
  placeholder_minutes?: number | null;
  placeholder_kind?: string | null;
  activity?: string | null;
  activity_name?: string | null;
  items?: string | null;
}

const MAX_ITEMS = 40;
const MAX_TEXT = 200;
const EMPTY_TAGS: ItemTags = { trainingType: [], bodyParts: [], equipment: [], intensity: null };

const ids = (raw: string | null | undefined): string[] => {
  try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
};
const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= 40).map(x => x.trim()).slice(0, 12);

export function cleanTags(raw: unknown): ItemTags {
  const v = (raw && typeof raw === 'object' ? raw : {}) as any;
  return {
    trainingType: list(v.trainingType),
    bodyParts: list(v.bodyParts),
    equipment: list(v.equipment),
    intensity: typeof v.intensity === 'string' && v.intensity.trim() && v.intensity.length <= 20 ? v.intensity.trim() : null,
  };
}

/** The day's items, in order. Videos follow `video_ids` (which other code may rewrite). */
export function dayItems(w: WorkoutRow): DayItem[] {
  const videoIds = ids(w.video_ids);
  let stored: any[] | null = null;
  if (w.items) { try { const v = JSON.parse(w.items); if (Array.isArray(v)) stored = v; } catch { /* old row */ } }

  if (stored) {
    // Video slots take the videos in order; any extra videos go at the end.
    const out: DayItem[] = [];
    let next = 0;
    for (const it of stored) {
      if (it?.type === 'video') {
        if (next < videoIds.length) out.push({ type: 'video', id: videoIds[next++] });
      } else if ((it?.type === 'activity' || it?.type === 'placeholder') && typeof it.key === 'string' && typeof it.text === 'string') {
        out.push({ type: it.type, key: it.key, text: it.text, minutes: typeof it.minutes === 'number' ? it.minutes : null, activity: typeof it.activity === 'string' ? it.activity : null, tags: cleanTags(it.tags) });
      }
    }
    while (next < videoIds.length) out.push({ type: 'video', id: videoIds[next++] });
    return out;
  }

  // Before items: a text-only day is one item; an activity beside videos follows them.
  const out: DayItem[] = videoIds.map(id => ({ type: 'video' as const, id }));
  if (w.placeholder && w.name) {
    out.push({ type: w.placeholder_kind === 'activity' ? 'activity' : 'placeholder', key: 'day', text: w.name, minutes: w.placeholder_minutes ?? null, activity: w.placeholder_kind === 'activity' ? w.activity ?? null : null, tags: EMPTY_TAGS });
  } else if (w.activity_name) {
    out.push({ type: 'activity', key: ACTIVITY_PART, text: w.activity_name, minutes: w.placeholder_minutes ?? null, activity: w.activity ?? null, tags: EMPTY_TAGS });
  }
  return out;
}

/**
 * How a text item is ticked: null for the one text item of a day without
 * videos (a whole-day mark, as such days always were); otherwise its own part
 * in history, where a video's id would go.
 */
export function partFor(item: TextItem, items: DayItem[]): string | null {
  const texts = items.filter(i => i.type !== 'video');
  const videos = items.filter(i => i.type === 'video');
  if (videos.length === 0 && texts.length === 1) return null;
  return item.key === ACTIVITY_PART ? ACTIVITY_PART : `item:${item.key}`;
}

/** Whether a day is done: a whole-day mark, or every video and every activity or placeholder ticked. */
export function dayDone(w: WorkoutRow, dayMarks: Set<string>, partMarks: Set<string>): boolean {
  if (dayMarks.has(w.id)) return true;
  const items = dayItems(w);
  if (items.length === 0) return false;
  return items.every(it => {
    if (it.type === 'video') return partMarks.has(`${w.id}:${it.id}`);
    const part = partFor(it, items);
    return part !== null && partMarks.has(`${w.id}:${part}`);
  });
}

/** The text item a tick's part refers to. */
export function itemForPart(w: WorkoutRow, part: string): TextItem | null {
  const items = dayItems(w);
  for (const it of items) if (it.type !== 'video' && partFor(it, items) === part) return it;
  return null;
}

/**
 * What the builder sent, made safe: videos by id, text items with their text
 * (empty ones dropped), minutes, activity and tags. Keys are kept so ticks
 * survive an edit; new items get one.
 */
export function cleanItems(raw: unknown, parseMinutes: (v: unknown) => number | null, parseActivity: (v: unknown) => string | null): DayItem[] {
  if (!Array.isArray(raw)) return [];
  const out: DayItem[] = [];
  const seen = new Set<string>();
  for (const it of raw.slice(0, MAX_ITEMS)) {
    if (it?.type === 'video' && typeof it.id === 'string' && it.id) { out.push({ type: 'video', id: it.id }); continue; }
    if (it?.type !== 'activity' && it?.type !== 'placeholder') continue;
    const text = typeof it.text === 'string' ? it.text.trim().slice(0, MAX_TEXT) : '';
    if (!text) continue;
    let key = typeof it.key === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(it.key) && !seen.has(it.key) ? it.key : `i${nanoid(8)}`;
    if (seen.has(key)) key = `i${nanoid(8)}`;
    seen.add(key);
    out.push({
      type: it.type, key, text,
      minutes: parseMinutes(it.minutes),
      activity: it.type === 'activity' ? parseActivity(it.activity) : null,
      tags: cleanTags(it.tags),
    });
  }
  return out;
}

/** The columns a list of items is stored in, older ones included. */
export function itemColumns(items: DayItem[], videoDayName: string) {
  const videoIds = items.filter((i): i is VideoItem => i.type === 'video').map(i => i.id);
  const first = items.find((i): i is TextItem => i.type !== 'video') ?? null;
  const textOnly = videoIds.length === 0 && Boolean(first);
  return {
    name: textOnly ? first!.text : videoDayName,
    videoIds,
    placeholder: textOnly ? 1 : 0,
    minutes: textOnly ? first!.minutes : null,
    kind: textOnly && first!.type === 'activity' ? 'activity' : null,
    activity: textOnly && first!.type === 'activity' ? first!.activity : null,
    items: JSON.stringify(items),
  };
}
