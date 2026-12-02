/**
 * The tag vocabularies: the built-in lists, plus tags people add themselves.
 *
 * Built-in values are canonical ids ('dumbbells', 'full_body') or, for training
 * types, the stored English name ('HIIT'); the client translates them. A
 * custom tag is stored exactly as its author typed it, since there is no
 * translation to look up, and it is shared across profiles because the videos
 * it labels are.
 */
import db from './db.js';

export const VALID_EQUIPMENT = [
  'dumbbells',
  'mat',
  'gym_ball',
  'resistance_bands',
  'mini_bands',
  'pilates_ball',
  'pilates_bar',
  'kettlebell',
  'barbell',
  'medicine_ball',
  'ankle_weights',
  'jump_rope',
  'ab_roller',
  'pull_up_bar',
  'weighted_hula_hoop',
  'trampoline',
  'treadmill',
  'exercise_bike',
  'rowing_machine',
  'step',
  'bench',
  'chair',
  'yoga_block',
  'foam_roller',
  'sliders',
  // Bodyweight-only. A tag rather than the absence of one, so "needs nothing"
  // is something a video can actually say.
  'no_equipment',
] as const;

/**
 * Training types, in three kinds that the interface shows as separate groups:
 * what the workout is, a part of a session, and who or what it suits. Stored
 * together on `training_type` so older rows and filters keep working.
 */
export const TRAINING_TYPE_GROUPS = {
  type: ['HIIT', 'Tabata', 'Circuit', 'Bootcamp', 'Cardio', 'Dance', 'Aerobics', 'Boxing', 'Kickboxing', 'Walking', 'Running', 'Indoor Cycling', 'Strength', 'Functional Strength Training', 'Calisthenics', 'Pilates', 'Barre', 'Yoga', 'Mobility', 'Stretching', 'Flexibility', 'Body & Mind'],
  part: ['Warmup', 'Finisher', 'Cooldown'],
  suits: ['Kids', 'Standing', 'No Jumping', 'Quiet', 'Seated', 'Period-Friendly', 'Prenatal', 'Postnatal', 'Seniors'],
} as const;
export const VALID_TRAINING_TYPES = [
  ...TRAINING_TYPE_GROUPS.type,
  ...TRAINING_TYPE_GROUPS.part,
  ...TRAINING_TYPE_GROUPS.suits,
] as const;
export const VALID_BODY_PARTS = ['full_body', 'upper_body', 'lower_body', 'core', 'back', 'legs', 'arms', 'shoulders', 'glutes', 'chest', 'hips', 'pelvic_floor', 'neck'] as const;
/**
 * Themes: what a workout is dressed up as, not what kind of training it is —
 * a season or holiday, or a film, show or game it's built around ("Shrek",
 * "Mario"). Their own kind so Christmas never sits beside HIIT and Pilates.
 */
export const VALID_THEMES = ['christmas', 'halloween', 'easter', 'valentines', 'new_year', 'summer', 'winter', 'movies', 'video_games'] as const;
export const VALID_INTENSITIES = ['low', 'medium', 'high'] as const;
export const VALID_LEVELS = ['beginner', 'intermediate', 'advanced', 'all'] as const;

export type TagKind = 'training_type' | 'body_part' | 'equipment' | 'theme';
export const TAG_KINDS: readonly TagKind[] = ['training_type', 'body_part', 'equipment', 'theme'];

const BUILT_IN: Record<TagKind, readonly string[]> = {
  training_type: VALID_TRAINING_TYPES,
  body_part: VALID_BODY_PARTS,
  equipment: VALID_EQUIPMENT,
  theme: VALID_THEMES,
};

/** The video column each kind is stored in. */
const COLUMN: Record<TagKind, string> = {
  training_type: 'training_type',
  body_part: 'body_parts',
  equipment: 'equipment',
  theme: 'themes',
};

const MAX_LABEL = 32;

const listStmt = db.prepare('SELECT profile_id, kind, value FROM custom_tags ORDER BY created_at, value');
const insertStmt = db.prepare('INSERT OR IGNORE INTO custom_tags (profile_id, kind, value) VALUES (?, ?, ?)');
const deleteStmt = db.prepare('DELETE FROM custom_tags WHERE profile_id = ? AND kind = ? AND value = ?');

type TagSets = Record<TagKind, Set<string>>;
const emptySets = (): TagSets => ({ training_type: new Set(), body_part: new Set(), equipment: new Set(), theme: new Set() });

/**
 * Custom tags, by profile, cached: every video row is filtered through
 * `isKnownTag`, so a query per check would multiply across a whole library
 * listing. `all` is every profile's together, for checks that aren't about
 * one profile (reading what's stored).
 */
let cache: { byProfile: Map<string, TagSets>; all: TagSets } | null = null;

function load() {
  if (cache) return cache;
  const byProfile = new Map<string, TagSets>();
  const all = emptySets();
  for (const row of listStmt.all() as { profile_id: string; kind: string; value: string }[]) {
    if (!(row.kind in all)) continue;
    if (!byProfile.has(row.profile_id)) byProfile.set(row.profile_id, emptySets());
    byProfile.get(row.profile_id)![row.kind as TagKind].add(row.value);
    all[row.kind as TagKind].add(row.value);
  }
  cache = { byProfile, all };
  return cache;
}

function custom(profileId?: string): TagSets {
  const c = load();
  return profileId === undefined ? c.all : (c.byProfile.get(profileId) ?? emptySets());
}

/** Drop the cache after changing custom_tags directly (a restore, a deleted profile). */
export function forgetCustomTags(): void {
  cache = null;
}

export function isTagKind(value: unknown): value is TagKind {
  return typeof value === 'string' && (TAG_KINDS as readonly string[]).includes(value);
}

/**
 * Whether a value is a tag of this kind: built in, or one of this profile's
 * own. Without a profile, anyone's counts (for reading what's stored).
 */
export function isKnownTag(kind: TagKind, value: unknown, profileId?: string): value is string {
  return typeof value === 'string' && (BUILT_IN[kind].includes(value) || custom(profileId)[kind].has(value));
}

/** The stored value of a tag of this kind that `value` names (ignoring case and spacing), built in or the profile's own; null if none. */
export function findTag(kind: TagKind, value: unknown, profileId: string): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const folded = fold(value);
  return [...BUILT_IN[kind], ...custom(profileId)[kind]].find(v => fold(v) === folded) ?? null;
}

export function listCustomTags(profileId: string): Record<TagKind, string[]> {
  const sets = custom(profileId);
  return {
    training_type: [...sets.training_type],
    body_part: [...sets.body_part],
    equipment: [...sets.equipment],
    theme: [...sets.theme],
  };
}

export class TagError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}

/**
 * Add a tag to this profile's list. Returns the stored value — an existing
 * tag's, when the label only differs from one in case or spacing, so "dance"
 * never sits beside the built-in "Dance".
 */
export function addCustomTag(profileId: string, kind: TagKind, label: string): string {
  const clean = label.replace(/\s+/g, ' ').trim();
  if (!clean) throw new TagError('Give the tag a name.', 'empty');
  if (clean.length > MAX_LABEL) throw new TagError(`Keep it under ${MAX_LABEL} characters.`, 'too_long');

  const folded = fold(clean);
  const existing = [...BUILT_IN[kind], ...custom(profileId)[kind]].find(value => fold(value) === folded);
  if (existing) return existing;

  insertStmt.run(profileId, kind, clean);
  cache = null;
  return clean;
}

// --- A profile's tags on a video ---------------------------------------------
// Stored on profile_videos; NULL there means "as the video comes" (the shared
// row's value, from scans and auto-tagging). See db.ts.

export const TAG_COLUMNS = ['equipment', 'training_type', 'body_parts', 'themes', 'intensity', 'level'] as const;
/** Everything a profile keeps its own of a video: its tags, its description, and the name of the album it's in. */
export const OWN_COLUMNS = [...TAG_COLUMNS, 'description', 'external_playlist_title'] as const;
export type TagColumn = typeof OWN_COLUMNS[number];
export type VideoTags = Record<TagColumn, string | null>;

const effectiveStmt = db.prepare(`
  SELECT ${OWN_COLUMNS.map(c => `COALESCE(pv.${c}, v.${c}) AS ${c}`).join(', ')}
  FROM profile_videos pv JOIN videos v ON v.id = pv.video_id
  WHERE pv.profile_id = ? AND pv.video_id = ?
`);

/** A video's tags as this profile sees them; undefined when it isn't in the profile's library. */
export function readVideoTags(profileId: string, videoId: string): VideoTags | undefined {
  return effectiveStmt.get(profileId, videoId) as VideoTags | undefined;
}

const writeStmts = new Map<string, { run: (...args: unknown[]) => { changes: number } }>();
/** Set some of this profile's tags on a video (JSON lists as strings; '' clears). Returns whether the video is the profile's. */
export function writeVideoTags(profileId: string, videoId: string, patch: Partial<VideoTags>): boolean {
  const cols = OWN_COLUMNS.filter(c => patch[c] !== undefined);
  if (cols.length === 0) return Boolean(readVideoTags(profileId, videoId));
  const key = cols.join(',');
  if (!writeStmts.has(key)) {
    writeStmts.set(key, db.prepare(`UPDATE profile_videos SET ${cols.map(c => `${c} = ?`).join(', ')} WHERE profile_id = ? AND video_id = ?`) as never);
  }
  return writeStmts.get(key)!.run(...cols.map(c => patch[c] ?? ''), profileId, videoId).changes > 0;
}

/**
 * Remove one of this profile's tags and take it off this profile's videos,
 * so none is left carrying a tag the profile can no longer pick or filter by.
 * Other profiles' lists and videos are untouched. Built-in tags can't be
 * removed. Returns how many videos lost the tag.
 */
export function removeCustomTag(profileId: string, kind: TagKind, value: string): number {
  if (!custom(profileId)[kind].has(value)) throw new TagError('No such tag.', 'not_found');
  const column = COLUMN[kind] as TagColumn;
  let changed = 0;
  db.transaction(() => {
    const rows = db.prepare(`
      SELECT pv.video_id AS id, COALESCE(pv.${column}, v.${column}) AS tags
      FROM profile_videos pv JOIN videos v ON v.id = pv.video_id
      WHERE pv.profile_id = ? AND COALESCE(pv.${column}, v.${column}) LIKE ?
    `).all(profileId, `%${value.replace(/[%_]/g, '')}%`) as { id: string; tags: string | null }[];
    for (const row of rows) {
      let list: unknown;
      try { list = JSON.parse(row.tags || '[]'); } catch { continue; }
      if (!Array.isArray(list) || !list.includes(value)) continue;
      writeVideoTags(profileId, row.id, { [column]: JSON.stringify(list.filter(item => item !== value)) });
      changed += 1;
    }
    deleteStmt.run(profileId, kind, value);
  })();
  cache = null;
  return changed;
}

/**
 * Move one of this profile's own tags to another kind — e.g. "Shrek", made as a
 * training type before themes existed, to Themes — on every one of this
 * profile's videos that has it. If the other kind already has the same tag
 * (built in or its own, ignoring case), the videos get that one. Returns the
 * stored value and how many videos changed.
 */
export function moveCustomTag(profileId: string, from: TagKind, to: TagKind, value: string): { value: string; videos: number } {
  if (from === to) throw new TagError('Same kind.', 'same_kind');
  if (!custom(profileId)[from].has(value)) throw new TagError('No such tag.', 'not_found');
  const fromCol = COLUMN[from] as TagColumn;
  const toCol = COLUMN[to] as TagColumn;
  let target = value;
  let changed = 0;
  db.transaction(() => {
    target = addCustomTag(profileId, to, value);
    const rows = db.prepare(`
      SELECT pv.video_id AS id, COALESCE(pv.${fromCol}, v.${fromCol}) AS src, COALESCE(pv.${toCol}, v.${toCol}) AS dst
      FROM profile_videos pv JOIN videos v ON v.id = pv.video_id
      WHERE pv.profile_id = ? AND COALESCE(pv.${fromCol}, v.${fromCol}) LIKE ?
    `).all(profileId, `%${value.replace(/[%_]/g, '')}%`) as { id: string; src: string | null; dst: string | null }[];
    const list = (raw: string | null): string[] => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
    for (const row of rows) {
      const src = list(row.src);
      if (!src.includes(value)) continue;
      const dst = list(row.dst);
      if (!dst.includes(target)) dst.push(target);
      writeVideoTags(profileId, row.id, { [fromCol]: JSON.stringify(src.filter(v => v !== value)), [toCol]: JSON.stringify(dst) });
      changed += 1;
    }
    deleteStmt.run(profileId, from, value);
  })();
  cache = null;
  return { value: target, videos: changed };
}

/**
 * A training type of a profile's own that has the same name as a theme
 * ("Shrek" made before themes existed, or brought back by an old plan file) is
 * really that theme: merged into it, videos and all, with nothing to click.
 * Runs at startup, after imports and whenever the tag lists are read.
 * Returns how many tags were merged.
 */
export function mergeThemeLikeTypes(profileId?: string): number {
  const ids = profileId ? [profileId] : [...load().byProfile.keys()];
  let merged = 0;
  for (const id of ids) {
    for (const value of [...custom(id).training_type]) {
      if (findTag('training_type', value, id) !== value || !findTag('theme', value, id)) continue;
      // Only one of the profile's own (a built-in training type is never a theme).
      if ((BUILT_IN.training_type as readonly string[]).includes(value)) continue;
      moveCustomTag(id, 'training_type', 'theme', value);
      merged += 1;
    }
  }
  return merged;
}

/** Comparison key: case, spacing, hyphens and diacritics don't make a new tag. */
function fold(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\s_-]+/g, ' ').trim();
}
