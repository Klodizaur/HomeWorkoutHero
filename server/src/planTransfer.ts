/**
 * Plan export / import.
 * ---------------------
 * A plan is almost entirely portable already — a name, a rhythm, and an ordered
 * list of workouts each holding an ordered list of videos. The one thing that
 * does not travel is the video IDs, which are local to one database. So the
 * export swaps each ID for a reference that still means something elsewhere:
 *
 *   YouTube video -> its provider ID, plus enough detail (title, URL, runtime,
 *                    tags) to recreate the row outright. A plan made only of
 *                    these is self-contained: whoever opens it needs nothing
 *                    beforehand, not even the playlist.
 *
 *   Local video   -> its path and filename. Meaningless on someone else's
 *                    machine, exact on your own — which is what makes the same
 *                    file a personal backup as well as something to share.
 *
 * Nothing here ever overwrites: an import only ever creates a new plan, and only
 * ever inserts videos it could not find. An existing video row is reused, and
 * its tags are only ever added to: tags the plan's copy has and it lacks join
 * it, and nothing it already has is changed or removed. Custom tags travel too:
 * any the importer hasn't got are added to their tag list, so they show.
 */
import fs from 'fs';
import path from 'path';
import db, { DATA_DIR } from './db.js';
import { PROFILE_VIDEOS } from './profiles.js';
import { nanoid } from 'nanoid';
import { parseMinutes } from './minutes.js';
import { parsePlaceholderKind } from './placeholderKind.js';
import { addCustomTag, isKnownTag, TagKind, VALID_INTENSITIES, VALID_LEVELS } from './tags.js';

export const PLAN_EXPORT_FORMAT = 'homeworkouthero.plan';
/** Every format a plan file may carry: plans exported before the app was renamed
 *  from MyFitnessPlan to HomeWorkoutHero say `myfitnessplan.plan`, and still import. */
export const PLAN_IMPORT_FORMATS: readonly string[] = [PLAN_EXPORT_FORMAT, 'myfitnessplan.plan'];
export const PLAN_EXPORT_VERSION = 1;

// Defensive caps. The file comes from outside, and "a plan" that claims a
// million workouts should be rejected rather than inserted row by row.
const MAX_PLANS = 200;
const MAX_WORKOUTS_PER_PLAN = 2000;
const MAX_VIDEOS_PER_WORKOUT = 200;

export interface ExportedVideo {
  source: 'local' | string;
  /** Display name; the filename for local videos, the title for external ones. */
  title: string;
  /** Local only: where it sat under the library root. */
  relativePath?: string;
  /** External only: the provider's stable ID, and where it came from. */
  externalId?: string;
  externalUrl?: string | null;
  externalPlaylistId?: string | null;
  externalPlaylistTitle?: string | null;
  durationSeconds?: number | null;
  description?: string | null;
  equipment?: string[];
  trainingType?: string[];
  bodyParts?: string[];
  intensity?: string | null;
  /** beginner / intermediate / advanced / all. Absent in older files. */
  level?: string | null;
}

export interface ExportedWorkout {
  name: string;
  sequenceOrder: number;
  videos: ExportedVideo[];
  /** A text-only day with no videos (the name is its text). Absent in older files. */
  placeholder?: boolean;
  /** A placeholder's planned length in minutes, when given. */
  minutes?: number;
  /** 'activity' for a workout of its own (swimming); absent for a placeholder. */
  kind?: 'activity';
}

export interface ExportedPlan {
  name: string;
  category: string | null;
  description: string | null;
  /** JSON array of 0/1, or null to follow the global pattern. */
  workoutPattern: number[] | null;
  backgroundBlur: number;
  /** The plan's cover picture, carried in the file so it shows wherever the plan goes. */
  cover?: ExportedCover;
  workouts: ExportedWorkout[];
}

export interface ExportedCover {
  type: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
  /** The image itself, base64. */
  data: string;
}

/** Biggest cover a file carries: a resized upload is far below this. */
export const MAX_COVER_BYTES = 4 * 1024 * 1024;
const COVER_TYPES: Record<string, ExportedCover['type']> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
};
const COVER_EXT: Record<ExportedCover['type'], string> = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
};

/**
 * Read a plan's cover for the file: an uploaded picture or a video's thumbnail,
 * both files in the data folder. Null when there's none, it's gone, or it's too
 * big to carry (the plan still exports, just without its picture).
 */
function readCover(backgroundImage: string | null): ExportedCover | undefined {
  if (!backgroundImage) return undefined;
  const match = /^\/(plan-backgrounds|thumbnails)\/([^/]+)$/.exec(backgroundImage);
  if (!match) return undefined;
  const file = path.join(DATA_DIR, match[1], path.basename(match[2]));
  const type = COVER_TYPES[path.extname(file).toLowerCase()];
  if (!type) return undefined;
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_COVER_BYTES) return undefined;
    const bytes = fs.readFileSync(file);
    // Say what it really is: YouTube thumbnails, for one, are WebP saved as .jpg.
    return { type: sniffImage(bytes) ?? type, data: bytes.toString('base64') };
  } catch {
    return undefined;
  }
}

/** The picture type its first bytes say it is, whatever the file claims. */
function sniffImage(bytes: Buffer): ExportedCover['type'] | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) return 'image/gif';
  return null;
}

/**
 * Save a cover from a file as this plan's own picture. Returns its address, or
 * null when the data isn't really a picture or is too big: the plan still
 * imports, with no cover.
 */
function saveCover(cover: unknown): string | null {
  if (!cover || typeof cover !== 'object') return null;
  const data = (cover as { data?: unknown }).data;
  if (typeof data !== 'string' || data.length > Math.ceil(MAX_COVER_BYTES / 3) * 4 + 4) return null;
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length === 0 || bytes.length > MAX_COVER_BYTES) return null;
  const type = sniffImage(bytes);
  if (!type) return null;
  const dir = path.join(DATA_DIR, 'plan-backgrounds');
  try {
    fs.mkdirSync(dir, { recursive: true });
    const name = `${nanoid()}${COVER_EXT[type]}`;
    fs.writeFileSync(path.join(dir, name), bytes);
    return `/plan-backgrounds/${name}`;
  } catch {
    return null;
  }
}

export interface PlanExportFile {
  format: string;
  version: number;
  exportedAt: string;
  appVersion: string;
  plans: ExportedPlan[];
}

function parseJsonArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(v => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

// --- Export ------------------------------------------------------------------

/** Build the portable form of one video row. */
function toExportedVideo(row: any): ExportedVideo {
  const shared = {
    title: row.filename || '',
    durationSeconds: row.duration_seconds ?? null,
    description: row.description ?? null,
    equipment: parseJsonArray(row.equipment),
    trainingType: parseJsonArray(row.training_type),
    bodyParts: parseJsonArray(row.body_parts),
    intensity: row.intensity ?? null,
    ...(row.level ? { level: row.level } : {}),
  };
  if ((row.source || 'local') === 'local') {
    return { source: 'local', relativePath: row.relative_path || '', ...shared };
  }
  return {
    source: row.source,
    externalId: row.external_id || undefined,
    externalUrl: row.external_url ?? null,
    externalPlaylistId: row.external_playlist_id ?? null,
    externalPlaylistTitle: row.external_playlist_title ?? null,
    ...shared,
  };
}

/** Export every one of a profile's plans, or just the ones named. */
export function exportPlans(profileId: string, planIds: string[] | null, appVersion: string): PlanExportFile {
  const plans = (planIds && planIds.length
    ? planIds
        .map(id => db.prepare('SELECT * FROM workout_plans WHERE id = ? AND profile_id = ?').get(id, profileId))
        .filter(Boolean)
    : db.prepare('SELECT * FROM workout_plans WHERE profile_id = ? AND COALESCE(is_break, 0) = 0 ORDER BY uploaded_at ASC').all(profileId)) as any[];

  // The path written out is the one from this profile's own library folder.
  const rowStmt = db.prepare('SELECT * FROM videos WHERE id = ?');
  const pathStmt = db.prepare('SELECT relative_path FROM profile_videos WHERE profile_id = ? AND video_id = ?');
  const videoStmt = {
    get(id: string) {
      const row = rowStmt.get(id) as any;
      if (!row) return undefined;
      const own = pathStmt.get(profileId, id) as { relative_path: string } | undefined;
      return own ? { ...row, relative_path: own.relative_path } : row;
    },
  };

  return {
    format: PLAN_EXPORT_FORMAT,
    version: PLAN_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    appVersion,
    plans: plans.map(plan => {
      const workouts = db.prepare(
        'SELECT name, sequence_order, video_ids, placeholder, placeholder_minutes, placeholder_kind FROM workouts WHERE plan_id = ? ORDER BY sequence_order ASC'
      ).all(plan.id) as any[];

      return {
        name: plan.name,
        category: plan.category ?? null,
        description: plan.description ?? null,
        workoutPattern: plan.workout_pattern ? JSON.parse(plan.workout_pattern) : null,
        backgroundBlur: plan.background_blur ?? 0,
        ...(() => { const cover = readCover(plan.background_image ?? null); return cover ? { cover } : {}; })(),
        workouts: workouts.map(w => ({
          name: w.name,
          sequenceOrder: w.sequence_order,
          ...(w.placeholder ? { placeholder: true } : {}),
          ...(w.placeholder && w.placeholder_minutes ? { minutes: w.placeholder_minutes } : {}),
          ...(w.placeholder && w.placeholder_kind === 'activity' ? { kind: 'activity' as const } : {}),
          // A video ID that no longer resolves is dropped rather than exported
          // as a dangling reference — the plan already renders without it.
          videos: parseJsonArray(w.video_ids)
            .map(id => videoStmt.get(id))
            .filter(Boolean)
            .map(toExportedVideo),
        })),
      };
    }),
  };
}

// --- Import ------------------------------------------------------------------

export interface ResolvedVideo {
  /** An existing row this reference already points at. */
  existingId: string | null;
  /** True when the reference carries enough to create the row from scratch. */
  creatable: boolean;
  ref: ExportedVideo;
}

/**
 * Find the video a reference points at, without writing anything.
 *
 * External videos match on the provider's ID, which is exact.
 *
 * Local videos match on the full library-relative path, then on the bare
 * filename — and stop there. The fuzzy matcher the CSV import and library
 * rescan use is deliberately NOT in this path: it is built to rebind names that
 * are already nearly the same, and against a whole library it will find
 * *something* for almost any title. That is the right trade when re-binding a
 * plan you wrote yourself, and the wrong one here, where a confident mismatch
 * would quietly put a video you never chose into a plan someone sent you. An
 * empty slot is honest; the Plans page can rematch on request afterwards.
 */
export function resolveVideo(profileId: string, ref: ExportedVideo): ResolvedVideo {
  if ((ref.source || 'local') !== 'local') {
    if (!ref.externalId) return { existingId: null, creatable: false, ref };
    const existing = db
      .prepare('SELECT id FROM videos WHERE source = ? AND external_id = ?')
      .get(ref.source, ref.externalId) as { id: string } | undefined;
    // Nothing local is needed to make an external video real again, so an
    // unmatched one is still creatable — this is what makes a YouTube-only plan
    // work for someone who has never seen the playlist.
    return { existingId: existing?.id || null, creatable: true, ref };
  }

  // Local files only count when they're in this profile's own library.
  const byPath = ref.relativePath
    ? (db.prepare(`SELECT id FROM ${PROFILE_VIDEOS} AS videos WHERE source = 'local' AND relative_path = ?`).get(profileId, ref.relativePath) as { id: string } | undefined)
    : undefined;
  if (byPath) return { existingId: byPath.id, creatable: false, ref };

  const byName = db
    .prepare(`SELECT id FROM ${PROFILE_VIDEOS} AS videos WHERE source = 'local' AND filename = ?`)
    .get(profileId, ref.title) as { id: string } | undefined;
  if (byName) return { existingId: byName.id, creatable: false, ref };

  // A local file this machine hasn't got cannot be conjured from a name.
  return { existingId: null, creatable: false, ref };
}

export interface PlanImportReport {
  name: string;
  /** The name it will actually be given, once collisions are avoided. */
  importedAs: string;
  workoutCount: number;
  videoCount: number;
  /** Already in the library. */
  matched: number;
  /** External videos that will be created on import. */
  willCreate: number;
  /** Local files this machine does not have; these slots are left out. */
  missing: number;
  /** Titles of the missing local files, for the "what won't come across" list. */
  missingTitles: string[];
  /**
   * Playlists this plan draws on, so the import dialog can offer to add each
   * as an album. `inLibrary` means this profile already has it.
   */
  playlists: { id: string; title: string | null; inLibrary: boolean }[];
}

/** Validate the outer shape of an uploaded file, or explain what's wrong. */
export function validateExportFile(data: any): { ok: true; file: PlanExportFile } | { ok: false; error: string } {
  if (!data || typeof data !== 'object') return { ok: false, error: 'not_a_plan_file' };
  if (!PLAN_IMPORT_FORMATS.includes(data.format)) return { ok: false, error: 'not_a_plan_file' };
  if (typeof data.version !== 'number' || data.version > PLAN_EXPORT_VERSION) {
    return { ok: false, error: 'newer_version' };
  }
  if (!Array.isArray(data.plans) || data.plans.length === 0) return { ok: false, error: 'no_plans' };
  if (data.plans.length > MAX_PLANS) return { ok: false, error: 'too_large' };
  for (const plan of data.plans) {
    if (!plan || typeof plan.name !== 'string' || !Array.isArray(plan.workouts)) {
      return { ok: false, error: 'not_a_plan_file' };
    }
    if (plan.workouts.length > MAX_WORKOUTS_PER_PLAN) return { ok: false, error: 'too_large' };
    for (const workout of plan.workouts) {
      if (!workout || !Array.isArray(workout.videos)) return { ok: false, error: 'not_a_plan_file' };
      if (workout.videos.length > MAX_VIDEOS_PER_WORKOUT) return { ok: false, error: 'too_large' };
    }
  }
  return { ok: true, file: data as PlanExportFile };
}

/**
 * A name nothing else is using. Imports never overwrite a plan, so a repeat
 * import lands beside the first rather than on top of it.
 */
function uniquePlanName(profileId: string, name: string, alsoTaken: Set<string>): string {
  const base = (name || 'Imported plan').slice(0, 200);
  const taken = (suffix: string) =>
    alsoTaken.has(suffix) ||
    Boolean(db.prepare('SELECT id FROM workout_plans WHERE name = ? AND profile_id = ?').get(suffix, profileId));

  if (!taken(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const candidate = `${base} (${n})`.slice(0, 200);
    if (!taken(candidate)) return candidate;
  }
  return `${base} (${nanoid(6)})`.slice(0, 200);
}

/** What an import would do, without doing any of it. */
export function analyzeImport(profileId: string, file: PlanExportFile): PlanImportReport[] {
  const namesTaken = new Set<string>();
  const playlistInLibrary = db.prepare(
    `SELECT 1 FROM ${PROFILE_VIDEOS} AS videos WHERE external_playlist_id = ? AND in_library = 1 LIMIT 1`
  );

  return file.plans.map(plan => {
    let matched = 0;
    let willCreate = 0;
    let missing = 0;
    let videoCount = 0;
    const missingTitles: string[] = [];
    const playlists = new Map<string, string | null>();

    for (const workout of plan.workouts) {
      for (const ref of workout.videos) {
        videoCount++;
        if (ref.externalPlaylistId) playlists.set(ref.externalPlaylistId, ref.externalPlaylistTitle ?? null);
        const resolved = resolveVideo(profileId, ref);
        if (resolved.existingId) matched++;
        else if (resolved.creatable) willCreate++;
        else {
          missing++;
          if (missingTitles.length < 20) missingTitles.push(ref.title);
        }
      }
    }

    const importedAs = uniquePlanName(profileId, plan.name, namesTaken);
    namesTaken.add(importedAs);

    return {
      name: plan.name,
      importedAs,
      workoutCount: plan.workouts.length,
      videoCount,
      matched,
      willCreate,
      missing,
      missingTitles,
      playlists: [...playlists].map(([id, title]) => ({
        id,
        title,
        inLibrary: Boolean(playlistInLibrary.get(profileId, id)),
      })),
    };
  });
}

/** New custom tags one file may add, so a malformed or hostile file can't flood the tag list. */
const MAX_NEW_TAGS_PER_IMPORT = 60;

/**
 * Turns a file's tag values into ones this app knows: built-in and existing
 * tags as they are (matched without regard to case, so "dance" is "Dance"),
 * unknown ones added as custom tags. Values that can't be tags are dropped.
 */
function tagNormaliser() {
  let added = 0;
  return (kind: TagKind, values: unknown): string[] => {
    if (!Array.isArray(values)) return [];
    const out: string[] = [];
    for (const raw of values) {
      if (typeof raw !== 'string' || !raw.trim()) continue;
      const clean = raw.replace(/\s+/g, ' ').trim();
      let value: string | null = null;
      if (isKnownTag(kind, raw)) value = raw;
      else if (added < MAX_NEW_TAGS_PER_IMPORT) {
        try {
          // addCustomTag answers with an existing tag when only case or spacing
          // differs; only a value it stored as-is is a new tag.
          const existed = isKnownTag(kind, clean);
          value = addCustomTag(kind, clean);
          if (!existed && value === clean) added++;
        } catch { /* too long or otherwise not a tag: leave it out */ }
      }
      if (value && !out.includes(value)) out.push(value);
    }
    return out;
  };
}

const oneOf = (allowed: readonly string[], value: unknown): string | null =>
  typeof value === 'string' && allowed.includes(value) ? value : null;

const parseList = (raw: unknown): string[] => {
  try {
    const parsed = JSON.parse(typeof raw === 'string' && raw ? raw : '[]');
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
};

/**
 * Create the plans. Additive throughout: new plan rows, new workout rows, and
 * new video rows only for external references nothing already covers. No
 * existing row is updated, so tagging you have already corrected stays yours.
 */
export function importPlans(profileId: string, file: PlanExportFile): { reports: PlanImportReport[]; planIds: string[] } {
  const reports = analyzeImport(profileId, file);
  const planIds: string[] = [];
  const today = new Date().toISOString().split('T')[0];

  const insertVideo = db.prepare(`
    INSERT INTO videos
      (id, filename, filepath, relative_path, duration_seconds, description,
       equipment, training_type, body_parts, intensity, level,
       source, external_id, external_url, external_playlist_id, external_playlist_title)
    VALUES (?, ?, '', '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  // A video the importer already has keeps what it has; the plan only fills gaps.
  const readTags = db.prepare('SELECT equipment, training_type, body_parts, intensity, level FROM videos WHERE id = ?');
  const writeTags = db.prepare('UPDATE videos SET equipment = ?, training_type = ?, body_parts = ?, intensity = ?, level = ? WHERE id = ?');
  const normalise = tagNormaliser();
  const tagsOf = (ref: ExportedVideo) => ({
    equipment: normalise('equipment', ref.equipment),
    trainingType: normalise('training_type', ref.trainingType),
    bodyParts: normalise('body_part', ref.bodyParts),
    intensity: oneOf(VALID_INTENSITIES, ref.intensity),
    level: oneOf(VALID_LEVELS, ref.level),
  });
  const addMissingTags = (videoId: string, ref: ExportedVideo) => {
    const row = readTags.get(videoId) as { equipment: string | null; training_type: string | null; body_parts: string | null; intensity: string | null; level: string | null } | undefined;
    if (!row) return;
    const theirs = tagsOf(ref);
    const merge = (mine: string[], extra: string[]) => [...mine, ...extra.filter(v => !mine.includes(v))];
    const mine = { equipment: parseList(row.equipment), trainingType: parseList(row.training_type), bodyParts: parseList(row.body_parts) };
    const next = {
      equipment: merge(mine.equipment, theirs.equipment),
      trainingType: merge(mine.trainingType, theirs.trainingType),
      bodyParts: merge(mine.bodyParts, theirs.bodyParts),
      intensity: row.intensity || theirs.intensity || null,
      level: row.level || theirs.level || null,
    };
    const changed = next.equipment.length !== mine.equipment.length || next.trainingType.length !== mine.trainingType.length
      || next.bodyParts.length !== mine.bodyParts.length || next.intensity !== (row.intensity || null) || next.level !== (row.level || null);
    if (changed) {
      writeTags.run(JSON.stringify(next.equipment), JSON.stringify(next.trainingType), JSON.stringify(next.bodyParts), next.intensity, next.level, videoId);
    }
  };
  const insertPlan = db.prepare(`
    INSERT INTO workout_plans
      (id, profile_id, name, is_active, start_date, category, description, background_blur, workout_pattern, background_image)
    VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?)
  `);
  // An imported YouTube video joins the importer's library.
  const addToLibrary = db.prepare(
    `INSERT INTO profile_videos (profile_id, video_id, relative_path, in_library) VALUES (?, ?, '', 1)
     ON CONFLICT(profile_id, video_id) DO UPDATE SET in_library = 1`
  );
  const insertWorkout = db.prepare(
    'INSERT INTO workouts (id, plan_id, name, sequence_order, video_ids, placeholder, placeholder_minutes, placeholder_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );

  db.transaction(() => {
    file.plans.forEach((plan, planIndex) => {
      const planId = nanoid();
      planIds.push(planId);
      insertPlan.run(
        planId,
        profileId,
        reports[planIndex].importedAs,
        // An imported plan starts today and inactive: it is something to look
        // at and activate deliberately, not something that silently takes over
        // a slot the moment the file is opened.
        today,
        plan.category ?? null,
        plan.description ?? null,
        plan.backgroundBlur ?? 0,
        Array.isArray(plan.workoutPattern) ? JSON.stringify(plan.workoutPattern) : null,
        // The picture the plan was exported with, saved as this copy's own cover.
        saveCover(plan.cover)
      );

      plan.workouts.forEach((workout, index) => {
        const ids: string[] = [];
        for (const ref of workout.videos) {
          const resolved = resolveVideo(profileId, ref);
          if (resolved.existingId) {
            ids.push(resolved.existingId);
            addMissingTags(resolved.existingId, ref);
            if ((ref.source || 'local') !== 'local') addToLibrary.run(profileId, resolved.existingId);
            continue;
          }
          if (!resolved.creatable) continue; // a local file this machine hasn't got

          const videoId = nanoid();
          const tags = tagsOf(ref);
          insertVideo.run(
            videoId,
            ref.title,
            ref.durationSeconds ?? null,
            ref.description ?? null,
            JSON.stringify(tags.equipment),
            JSON.stringify(tags.trainingType),
            JSON.stringify(tags.bodyParts),
            tags.intensity,
            tags.level,
            ref.source,
            ref.externalId ?? null,
            ref.externalUrl ?? null,
            ref.externalPlaylistId ?? null,
            ref.externalPlaylistTitle ?? null
          );
          addToLibrary.run(profileId, videoId);
          ids.push(videoId);
        }
        insertWorkout.run(
          nanoid(),
          planId,
          workout.name,
          typeof workout.sequenceOrder === 'number' ? workout.sequenceOrder : index,
          JSON.stringify(ids),
          workout.placeholder === true ? 1 : 0,
          workout.placeholder === true ? parseMinutes(workout.minutes) : null,
          workout.placeholder === true ? parsePlaceholderKind(workout.kind) : null
        );
      });
    });
  })();

  return { reports, planIds };
}
