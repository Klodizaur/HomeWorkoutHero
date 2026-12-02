/**
 * The shape the workout builder holds while a plan is being assembled.
 *
 * Lives here rather than inside the Plans page so anything that wants to hand
 * the builder a starting point — editing an existing plan, or the AI draft —
 * speaks the same type instead of a copy that drifts.
 *
 * The `name` fields are internal English placeholders: the UI derives its
 * headings from the week/day position so they follow the interface language,
 * and day names are replaced by the video titles on save.
 */

export interface BuilderDay {
  name: string;
  videoIds: string[];
  /**
   * The saved workout this day was loaded from, when editing an existing plan.
   * Sent back on save so the server can update that day in place instead of
   * rebuilding it — which is what keeps its completion ticks. It travels with
   * the day, not the slot, so removing a week or moving things around still
   * pairs each day with its own progress. Absent on days added in the builder.
   */
  workoutId?: string;
  /**
   * The day's activities (swimming) and placeholders (videos still to come),
   * each with its place among the videos: `after` is how many of the day's
   * videos come before it. Videos stay in `videoIds`, so everything that
   * adds, removes or plays videos works as it always did.
   */
  notes?: BuilderNote[];
}

export interface NoteTags { trainingType: string[]; bodyParts: string[]; equipment: string[]; intensity: string | null }

export interface BuilderNote {
  /** Stays the same through edits, so a ticked activity stays ticked. */
  key: string;
  type: 'activity' | 'placeholder';
  text: string;
  minutes?: number;
  /** Which activity (a built-in key or your own activity's id). */
  activity?: string;
  tags: NoteTags;
  after: number;
}

export const EMPTY_NOTE_TAGS: NoteTags = { trainingType: [], bodyParts: [], equipment: [], intensity: null };
export const newNoteKey = () => `i${Math.random().toString(36).slice(2, 10)}`;

/** A day's contents in order: each video (with its index in videoIds) and each note in its place. */
export type DayEntry = { kind: 'video'; id: string; index: number } | { kind: 'note'; note: BuilderNote };

export function dayEntries(day: BuilderDay): DayEntry[] {
  const notes = day.notes || [];
  const out: DayEntry[] = [];
  for (let i = 0; i <= day.videoIds.length; i++) {
    for (const note of notes) if (Math.min(note.after, day.videoIds.length) === i) out.push({ kind: 'note', note });
    if (i < day.videoIds.length) out.push({ kind: 'video', id: day.videoIds[i], index: i });
  }
  return out;
}

/** The day rebuilt from its contents in a new order. */
export function dayFromEntries(day: BuilderDay, entries: DayEntry[]): BuilderDay {
  const videoIds: string[] = [];
  const notes: BuilderNote[] = [];
  for (const e of entries) {
    if (e.kind === 'video') videoIds.push(e.id);
    else notes.push({ ...e.note, after: videoIds.length });
  }
  return { ...day, videoIds, notes };
}

/** The day with a different list of videos; notes keep their places as far as they can. */
export function withVideoIds(day: BuilderDay, videoIds: string[]): BuilderDay {
  return { ...day, videoIds, notes: (day.notes || []).map(n => ({ ...n, after: Math.min(n.after, videoIds.length) })) };
}

/** The day without the video at `index`; notes after it move up with the rest. */
export function withoutVideoAt(day: BuilderDay, index: number): BuilderDay {
  return {
    ...day,
    videoIds: day.videoIds.filter((_, i) => i !== index),
    notes: (day.notes || []).map(n => (n.after > index ? { ...n, after: n.after - 1 } : n)),
  };
}

/** What the server stores: the day in order (see server/src/dayItems.ts). */
export function dayItemsForSave(day: BuilderDay): unknown[] {
  return dayEntries(day).map(e => e.kind === 'video'
    ? { type: 'video', id: e.id }
    : { type: e.note.type, key: e.note.key, text: e.note.text, minutes: e.note.minutes ?? null, activity: e.note.activity ?? null, tags: e.note.tags });
}

/** A saved day's items back into the builder. */
export function dayFromItems(items: any[]): Pick<BuilderDay, 'videoIds' | 'notes'> {
  const videoIds: string[] = [];
  const notes: BuilderNote[] = [];
  for (const it of items || []) {
    if (it?.type === 'video' && typeof it.id === 'string') videoIds.push(it.id);
    else if ((it?.type === 'activity' || it?.type === 'placeholder') && typeof it.text === 'string') {
      notes.push({
        key: typeof it.key === 'string' ? it.key : newNoteKey(), type: it.type, text: it.text,
        minutes: typeof it.minutes === 'number' ? it.minutes : undefined,
        activity: typeof it.activity === 'string' ? it.activity : undefined,
        tags: { ...EMPTY_NOTE_TAGS, ...(it.tags || {}) },
        after: videoIds.length,
      });
    }
  }
  return { videoIds, notes };
}

/** Whether a day has something to save: videos, or an activity or placeholder with text. */
export const dayIsFilled = (day: BuilderDay): boolean =>
  day.videoIds.length > 0 || Boolean(day.notes?.some(n => n.text.trim()));

export interface BuilderWeek {
  name: string;
  days: BuilderDay[];
}

/**
 * A week of empty workout-day slots.
 *
 * A builder "week" is one turn of the plan's workout rhythm, and holds only its
 * workout days — the rest days are drawn between them from the rhythm, never
 * stored. So the slot count follows the rhythm (five workouts in a seven-day
 * cycle is five slots); it defaults to seven for callers that don't have one.
 */
export const createWeek = (weekNumber: number, slots = 7): BuilderWeek => ({
  name: `Week ${weekNumber}`,
  days: Array.from({ length: slots }, (_, i) => ({
    name: `Day ${i + 1}`,
    videoIds: [] as string[],
  })),
});

/** Workout days in one turn of a rhythm; a rhythm with none is treated as one. */
export const workoutSlots = (pattern: number[]): number =>
  Math.max(1, pattern.filter(day => day === 1).length);

/** Longest repeating cycle the plan builder offers. */
export const MAX_CYCLE_DAYS = 28;
/** Most weeks a week-by-week rhythm can have before it repeats. */
export const MAX_RHYTHM_WEEKS = 12;
export const DAYS_PER_WEEK = 7;

/**
 * A week-by-week rhythm is stored exactly like any other: one flat 0/1 cycle
 * that the schedule repeats from the start date. It is just a cycle made of
 * whole weeks, each with at least one workout day, which the builder lays out
 * one week per row. So a stored pattern reads as week-by-week when it has that
 * shape — there is nothing extra to store, and the server needs no change.
 */
export const isWeeklyPattern = (pattern: number[]): boolean =>
  pattern.length > DAYS_PER_WEEK
  && pattern.length % DAYS_PER_WEEK === 0
  && splitWeeks(pattern).every(week => week.includes(1));

/** A flat cycle cut into seven-day weeks (the last one may be short). */
export function splitWeeks(pattern: number[]): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < pattern.length; i += DAYS_PER_WEEK) out.push(pattern.slice(i, i + DAYS_PER_WEEK));
  return out;
}

/**
 * Turn any cycle into whole weeks: pad with rest days to a multiple of seven,
 * and give a week with no workout day one, since a builder week needs a slot.
 */
export function toWeeklyPattern(pattern: number[]): number[] {
  const length = Math.min(
    MAX_RHYTHM_WEEKS * DAYS_PER_WEEK,
    Math.max(DAYS_PER_WEEK, Math.ceil(pattern.length / DAYS_PER_WEEK) * DAYS_PER_WEEK),
  );
  const padded = Array.from({ length }, (_, i) => (pattern[i] ? 1 : 0));
  return splitWeeks(padded).flatMap(week => (week.includes(1) ? week : [1, ...week.slice(1)]));
}

/**
 * The rhythm each builder week follows, repeating. A plain cycle is one turn
 * per builder week; a week-by-week rhythm gives builder week `i` its
 * `i % weeks`-th week.
 */
export const builderRhythms = (pattern: number[], byWeek: boolean): number[][] =>
  byWeek ? splitWeeks(pattern) : [pattern];

/** Workout-day slots in builder week `index`, given the rhythms from `builderRhythms`. */
export const slotsForWeek = (rhythms: number[][], index: number): number =>
  workoutSlots(rhythms[index % rhythms.length]);

/**
 * Re-deal the plan's workouts into weeks of `slots` workout days (a number, or
 * one per week index when the weeks differ).
 *
 * The order of the workouts is what a plan *is*; how they group into weeks is
 * only how the rhythm lays them out. So when the rhythm changes, the filled days
 * are taken in order and dealt into the new week size — nothing is lost or
 * reordered, later workouts just move to where the new rhythm puts them. Empty
 * days carry no meaning (they are dropped on save) so they are not carried over;
 * the last week is padded back out to a full week.
 */
export function relayoutWeeks(weeks: BuilderWeek[], slots: number | ((week: number) => number)): BuilderWeek[] {
  const sizeOf = typeof slots === 'number' ? () => slots : slots;
  const filled = weeks.flatMap(week => week.days).filter(dayIsFilled);
  const out: BuilderWeek[] = [];
  let taken = 0;
  do {
    const size = Math.max(1, sizeOf(out.length));
    const week = createWeek(out.length + 1, size);
    filled.slice(taken, taken + size).forEach((day, i) => { week.days[i] = day; });
    taken += size;
    out.push(week);
  } while (taken < filled.length);
  return out;
}

/** How many workouts fall in each preview week, cycling through the rhythm. */
export function groupBySlots(count: number, pattern: number[]): { start: number; size: number }[] {
  const rhythms = builderRhythms(pattern, isWeeklyPattern(pattern));
  const out: { start: number; size: number }[] = [];
  for (let start = 0, w = 0; start < count; w++) {
    const size = slotsForWeek(rhythms, w);
    out.push({ start, size });
    start += size;
  }
  return out;
}

export const createInitialBuilderWeeks = (): BuilderWeek[] => [createWeek(1)];
