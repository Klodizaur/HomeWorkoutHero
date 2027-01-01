import { FastifyInstance } from 'fastify';
import db, { DATA_DIR, fileCreatedAt } from '../db.js';
import fs from 'fs';
import path from 'path';
import { nanoid } from 'nanoid';
import { exec } from 'child_process';
import { promisify } from 'util';
import { rematchAllPlans } from '../matcher.js';
import { currentProfileId, getProfileSetting, PROFILE_VIDEOS, requireProfile, setProfileSetting } from '../profiles.js';
import { autoTagFromTitle } from '../autoTag.js';
import { tagVideosWithTheme } from '../themeRecognition.js';
import { addCustomTag, isKnownTag, isTagKind, listCustomTags, mergeThemeLikeTypes, moveCustomTag, readVideoTags, removeCustomTag, TagError, TagKind, VALID_INTENSITIES, VALID_LEVELS, writeVideoTags } from '../tags.js';

const execPromise = promisify(exec);
const THUMB_DIR = path.join(DATA_DIR, 'thumbnails');

// Supported video extensions
const VIDEO_EXTENSIONS = ['.mp4', '.mkv', '.avi', '.mov', '.webm'];

// The built-in vocabularies live in tags.ts beside the custom-tag store; they
// are re-exported here because most of the server has always imported them
// from this module.
export {
  TRAINING_TYPE_GROUPS,
  VALID_BODY_PARTS,
  VALID_EQUIPMENT,
  VALID_INTENSITIES,
  VALID_LEVELS,
  VALID_TRAINING_TYPES,
} from '../tags.js';

function parseEquipment(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => isKnownTag('equipment', item));
  } catch {
    return [];
  }
}

function parseBodyParts(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => isKnownTag('body_part', item));
  } catch {
    return [];
  }
}

function parseThemes(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => isKnownTag('theme', item)) : [];
  } catch {
    return [];
  }
}

// training_type used to be stored as a bare string (e.g. "HIIT"). It is now a
// multi-select stored as a JSON array like body_parts/equipment. This parser
// tolerates both: JSON arrays (new), and legacy bare strings (old rows that
// were never re-saved).
function parseTrainingTypes(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const whitelist = (item: unknown): item is string => isKnownTag('training_type', item);
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter(whitelist);
    // Non-array JSON (e.g. a JSON-encoded string) -> treat as a single value
    return whitelist(parsed) ? [parsed] : [];
  } catch {
    // Legacy bare string that isn't valid JSON, e.g. HIIT
    return whitelist(raw) ? [raw] : [];
  }
}

/** Columns every endpoint needs to build a client-shaped video object. */
/** Columns every endpoint needs to build a client-shaped video object (from PROFILE_VIDEOS). */
export const VIDEO_COLUMNS =
  'id, filename, relative_path, thumbnail_path, description, equipment, training_type, body_parts, themes, intensity, duration_seconds, source, external_id, external_url, external_playlist_id, external_playlist_title, is_favorite, added_at, file_created_at, in_library, level';

export function formatVideoRow(row: {
  id: string;
  filename: string;
  relative_path: string;
  thumbnail_path?: string | null;
  description?: string | null;
  equipment?: string | null;
  training_type?: string | null;
  body_parts?: string | null;
  themes?: string | null;
  intensity?: string | null;
  duration_seconds?: number | null;
  source?: string | null;
  external_id?: string | null;
  external_url?: string | null;
  external_playlist_id?: string | null;
  external_playlist_title?: string | null;
  is_favorite?: number | null;
  added_at?: string | null;
  file_created_at?: string | null;
  in_library?: number | null;
  level?: string | null;
}) {
  return {
    id: row.id,
    filename: row.filename,
    duration_seconds: row.duration_seconds ?? null,
    // Always expose POSIX separators so Mac/Windows clients share one code path.
    relative_path: (row.relative_path || '').replace(/\\/g, '/'),
    thumbnail_path: row.thumbnail_path,
    description: row.description || '',
    equipment: parseEquipment(row.equipment),
    training_type: parseTrainingTypes(row.training_type),
    body_parts: parseBodyParts(row.body_parts),
    themes: parseThemes(row.themes),
    intensity: row.intensity || '',
    // Older rows predate the column; they are all local files.
    source: row.source || 'local',
    external_id: row.external_id || null,
    external_url: row.external_url || null,
    external_playlist_id: row.external_playlist_id || null,
    external_playlist_title: row.external_playlist_title || null,
    is_favorite: row.is_favorite === 1,
    // When the video arrived: a local file's creation date, else when it was
    // added to the app (imports, or a file whose date couldn't be read).
    // `added_at` is SQLite's UTC "YYYY-MM-DD HH:MM:SS"; both go out as ISO.
    added_at: row.file_created_at || (row.added_at ? `${row.added_at.replace(' ', 'T')}Z` : null),
    // False for a video that's only here for one of your plans: the plan can
    // play it, but the Library doesn't list it.
    in_library: row.in_library !== 0,
    level: (VALID_LEVELS as readonly string[]).includes(row.level || '') ? row.level! : '',
  };
}

/**
 * Which library video a workout-log entry is about.
 *
 * A log entry names its video by ID, but a library rebuilt from scratch gives
 * every video a new ID, which would orphan everything done before it. So an
 * entry whose ID no longer exists is matched by filename instead — only when
 * exactly one video has that name, so a guess never lands on the wrong one.
 */
export function logVideoResolver(videos: { id: string; filename: string }[]) {
  const ids = new Set(videos.map(v => v.id));
  const byName = new Map<string, string | null>();
  for (const v of videos) byName.set(v.filename, byName.has(v.filename) ? null : v.id);
  return (videoId: string | null, filename: string | null): string | null =>
    videoId && ids.has(videoId) ? videoId : (filename && byName.get(filename)) || null;
}

/**
 * How many times each video has been completed, from the durable workout log
 * (see `logVideoResolver`). A video looped several times in one go counts once
 * per round.
 */
function completionCounts(profileId: string, videos: { id: string; filename: string }[]): Map<string, number> {
  const resolve = logVideoResolver(videos);

  const rows = db.prepare(
    'SELECT video_id, video_filename, loop_count FROM workout_log WHERE profile_id = ? AND (video_id IS NOT NULL OR video_filename IS NOT NULL)'
  ).all(profileId) as { video_id: string | null; video_filename: string | null; loop_count: number | null }[];

  const counts = new Map<string, number>();
  for (const row of rows) {
    const id = resolve(row.video_id, row.video_filename);
    if (!id) continue;
    counts.set(id, (counts.get(id) || 0) + Math.max(1, row.loop_count || 1));
  }
  return counts;
}

/**
 * Result of walking the library folder.
 *
 * `unreadable` is the part that matters. A directory the scan could not read is
 * not the same thing as a directory with no videos in it, and the difference is
 * the whole library: the caller deletes every local video it did not find, so a
 * silently swallowed read error reads as "the user deleted everything" and
 * takes their tags and descriptions with it. Anything that goes wrong is
 * reported here so the caller can decline to reconcile against a partial view.
 */
interface ScanResult {
  files: string[];
  unreadable: string[];
}

function scanDirectory(
  dir: string,
  excludePaths: string[],
  result: ScanResult = { files: [], unreadable: [] }
): ScanResult {
  const normalizedDir = path.resolve(dir);

  // Check if current directory is in exclude list
  if (excludePaths.some(ex => {
    const normalizedEx = path.resolve(ex.trim().replace(/^~/, process.env.HOME || '~'));
    return normalizedDir === normalizedEx || normalizedDir.startsWith(normalizedEx + path.sep);
  })) {
    console.log(`[Library] Excluding directory: ${normalizedDir}`);
    return result;
  }

  let entries: string[];
  try {
    entries = fs.readdirSync(dir);
  } catch (err) {
    console.error(`[Library] Could not read directory ${dir}:`, err);
    result.unreadable.push(dir);
    return result;
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry);
    let isDirectory: boolean;
    try {
      isDirectory = fs.statSync(fullPath).isDirectory();
    } catch (err) {
      // An entry we can't stat might be a folder full of videos, so treat it as
      // an incomplete read rather than skipping past it.
      console.error(`[Library] Could not read ${fullPath}:`, err);
      result.unreadable.push(fullPath);
      continue;
    }

    if (isDirectory) {
      scanDirectory(fullPath, excludePaths, result);
    } else if (VIDEO_EXTENSIONS.includes(path.extname(fullPath).toLowerCase())) {
      result.files.push(fullPath);
    }
  }

  return result;
}

// Reads a video's runtime in seconds. Uses `ffmpeg -i` rather than ffprobe
// because only ffmpeg is bundled with the packaged desktop app. ffmpeg exits
// non-zero when given no output file, but still prints "Duration: HH:MM:SS.ss"
// to stderr, which is what we parse. Returns null when it can't be determined.
async function probeDuration(videoPath: string): Promise<number | null> {
  let output = '';
  try {
    const { stderr } = await execPromise(`ffmpeg -i "${videoPath}"`);
    output = stderr;
  } catch (err: any) {
    output = err?.stderr || '';
  }

  const match = output.match(/Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (!match) return null;

  const [, hours, minutes, seconds] = match;
  const total = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  return Number.isFinite(total) && total > 0 ? Math.round(total) : null;
}

export async function generateThumbnail(videoPath: string, thumbId: string) {
  const thumbPath = path.join(THUMB_DIR, `${thumbId}.jpg`);
  if (fs.existsSync(thumbPath)) return `${thumbId}.jpg`;
  
  // 30 seconds in, past black frames and warnings. A shorter video has nothing
  // there, and ffmpeg calls that a success without writing a picture, so look
  // for the file and try nearer the start.
  let error: unknown = 'no picture came out';
  for (const second of [30, 3, 0]) {
    try {
      await execPromise(`ffmpeg -i "${videoPath}" -ss ${second} -vframes 1 -vf "scale=320:-1" "${thumbPath}" -y`);
      if (fs.existsSync(thumbPath)) return `${thumbId}.jpg`;
    } catch (err) {
      error = err;
    }
  }
  console.error(`Error generating thumbnail for ${videoPath}:`, error);
  return null;
}

// The library scan: one at a time for the whole server, whoever started it —
// the Settings page, the Library page's Rescan button or the auto-scan timer.
// Its progress sits in one module-level slot that every page polls, so a scan
// started anywhere is visible everywhere (the app-wide scan pop-up).
export type ScanTrigger = 'settings' | 'library' | 'auto';

export interface ScanSummary {
  count: number;
  added: number;
  removed: number;
  skippedCleanup: boolean;
  unreadableCount: number;
  unreadableSample: string[];
  error?: string;
}

const scanProgress = {
  active: false,
  phase: 'idle' as 'idle' | 'discovering' | 'processing' | 'done',
  processed: 0,
  total: 0,
  currentFile: '' as string,
  /** Goes up by one per scan, so a pop-up closed for one scan comes back for the next. */
  id: 0,
  profileId: '' as string,
  trigger: 'settings' as ScanTrigger,
  /** How the last scan ended; kept after it finishes so the pop-up can say so. */
  result: null as ScanSummary | null,
};

function resetScanProgress() {
  scanProgress.active = false;
  scanProgress.phase = 'idle';
  scanProgress.processed = 0;
  scanProgress.total = 0;
  scanProgress.currentFile = '';
  scanProgress.result = null;
}

export function isScanRunning(): boolean {
  return scanProgress.active;
}

/**
 * Scans a profile's folder: adds new videos, updates known ones and, only when
 * the whole folder could be read, removes the ones that are gone. Callers check
 * isScanRunning() first; two scans at once would trip over each other.
 */
export async function runLibraryScan(profileId: string, normalizedDir: string, trigger: ScanTrigger): Promise<ScanSummary> {
    resetScanProgress();
    scanProgress.active = true;
    scanProgress.phase = 'discovering';
    scanProgress.id++;
    scanProgress.profileId = profileId;
    scanProgress.trigger = trigger;

    try {
    // Every local video already known, whoever's library it's in, so a file two
    // profiles share keeps one row (and its tags). Scoped to local videos:
    // external (YouTube) rows have no file on disk and must never be touched by
    // a scan.
    const existingVideos = db.prepare(
      "SELECT id, filepath, duration_seconds FROM videos WHERE source = 'local'"
    ).all() as { id: string; filepath: string; duration_seconds: number | null }[];
    const existingMap = new Map(existingVideos.map(v => [v.filepath, v.id]));
    const existingDurations = new Map(existingVideos.map(v => [v.filepath, v.duration_seconds]));
    // What this profile's library held before the scan.
    const libraryBefore = db.prepare(`
      SELECT pv.video_id AS id FROM profile_videos pv JOIN videos v ON v.id = pv.video_id
      WHERE pv.profile_id = ? AND v.source = 'local'
    `).all(profileId) as { id: string }[];

    // Get exclude paths
    const excludePaths = JSON.parse(getProfileSetting(profileId, 'exclude_paths') || '[]');

    // Scan directory
    const { files: videoFiles, unreadable } = scanDirectory(normalizedDir, excludePaths);
    const scannedIds = new Set<string>();
    let added = 0;

    scanProgress.phase = 'processing';
    scanProgress.total = videoFiles.length;

    // Process one by one to handle async thumbnail generation
    for (const file of videoFiles) {
      scanProgress.currentFile = path.basename(file);
      // Store with `/` so library/dashboard/player grouping works on every OS.
      const relativePath = path.relative(normalizedDir, file).split(path.sep).join('/');
      let id = existingMap.get(file);
      
      if (id) {
        // Update existing (maybe thumbnail is missing). Only probe the duration
        // when it isn't known yet, so repeat scans stay fast.
        const thumbnailPath = await generateThumbnail(file, id);
        const knownDuration = existingDurations.get(file) ?? null;
        const duration = knownDuration ?? await probeDuration(file);
        db.prepare('UPDATE videos SET filename = ?, thumbnail_path = ?, duration_seconds = ?, file_created_at = COALESCE(file_created_at, ?) WHERE id = ?')
          .run(path.basename(file), thumbnailPath, duration, fileCreatedAt(file), id);
      } else {
        // Insert new video
        id = nanoid();
        added++;
        const thumbnailPath = await generateThumbnail(file, id);
        const duration = await probeDuration(file);
        // Seeded from the file name and its folders ("Legs/hantle_20min.mp4"),
        // the same way imported playlists are. Only a file no profile has
        // scanned before gets a new row, so this never touches existing tags.
        const tags = autoTagFromTitle(
          relativePath.replace(/\.[^./]+$/, '').replace(/[\/_.-]+/g, ' '),
          listCustomTags(profileId).theme,
        );
        db.prepare(`INSERT INTO videos
            (id, filename, filepath, relative_path, thumbnail_path, duration_seconds, file_created_at,
             equipment, training_type, body_parts, intensity, themes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(
            id, path.basename(file), file, relativePath, thumbnailPath, duration, fileCreatedAt(file),
            JSON.stringify(tags.equipment), JSON.stringify(tags.training_type),
            JSON.stringify(tags.body_parts), tags.intensity, JSON.stringify(tags.themes)
          );
      }
      // In this profile's library, at its path from this profile's folder. The
      // favourite star survives a rescan.
      db.prepare(`
        INSERT INTO profile_videos (profile_id, video_id, relative_path, in_library) VALUES (?, ?, ?, 1)
        ON CONFLICT(profile_id, video_id) DO UPDATE SET relative_path = excluded.relative_path, in_library = 1
      `).run(profileId, id, relativePath);
      scannedIds.add(id);
      scanProgress.processed++;
    }

    // Remove videos whose files are gone — but only when the scan actually saw
    // the whole folder. A video row carries tags and a description the user
    // typed by hand and cannot get back, while a stale row is a cosmetic
    // nuisance, so anything less than a complete, trustworthy read of the
    // filesystem means adding and updating only.
    //
    // Two ways the view can be untrustworthy: a directory that couldn't be
    // read (permissions, an unplugged drive, a folder renamed mid-scan), or a
    // find of nothing at all where the library previously had videos — which
    // in practice is never a user deleting their entire collection between
    // scans, and always something wrong with the path.
    //
    // With profiles, "gone" has two meanings, kept strictly apart:
    //   - not in this profile's folder any more → it leaves THIS profile's
    //     library only. Someone else may still have it in theirs.
    //   - its file sat inside the scanned folder and no longer exists on disk
    //     → the video is gone for everyone, so its row goes. Checked file by
    //     file, so a scan of one person's folder can never delete videos that
    //     live in someone else's.
    const emptiedEverything = videoFiles.length === 0 && libraryBefore.length > 0;
    const canReconcile = unreadable.length === 0 && !emptiedEverything;

    let removed = 0;
    if (canReconcile) {
      // Videos this profile's own plans use stay, wherever they live — a plan
      // copied from someone else shouldn't empty out the moment its new owner
      // picks a folder of their own.
      const usedByPlans = new Set(
        (db.prepare(`
          SELECT DISTINCT j.value AS id FROM workout_plans p
          JOIN workouts w ON w.plan_id = p.id, json_each(CASE WHEN json_valid(w.video_ids) THEN w.video_ids ELSE '[]' END) j
          WHERE p.profile_id = ?
        `).all(profileId) as { id: string }[]).map(r => r.id)
      );
      const leaving = libraryBefore.filter(v => !scannedIds.has(v.id) && !usedByPlans.has(v.id));
      // Those plan videos stay for the plans, but they're no longer part of the
      // library this person browses.
      const keepForPlans = db.prepare('UPDATE profile_videos SET in_library = 0 WHERE profile_id = ? AND video_id = ?');
      for (const v of libraryBefore) {
        if (!scannedIds.has(v.id) && usedByPlans.has(v.id)) keepForPlans.run(profileId, v.id);
      }
      const dropMembership = db.prepare('DELETE FROM profile_videos WHERE profile_id = ? AND video_id = ?');
      for (const v of leaving) dropMembership.run(profileId, v.id);
      removed = leaving.length;

      const insideFolder = (file: string) => file === normalizedDir || file.startsWith(normalizedDir + path.sep);
      const deletedFiles = existingVideos.filter(v =>
        !scannedIds.has(v.id) && insideFolder(v.filepath) && !fs.existsSync(v.filepath));
      for (const v of deletedFiles) {
        db.prepare('DELETE FROM profile_videos WHERE video_id = ?').run(v.id);
        db.prepare('DELETE FROM videos WHERE id = ?').run(v.id);
      }
    } else {
      console.warn(
        `[Library] Skipped removing missing videos: ` +
        `${unreadable.length} unreadable path(s), found ${videoFiles.length} file(s), ` +
        `${libraryBefore.length} already in the library.`
      );
    }

    // Rematch this profile's plans to fix any stale video IDs or paths
    rematchAllPlans(profileId);

    scanProgress.phase = 'done';
    const summary: ScanSummary = {
      count: videoFiles.length,
      added,
      removed,
      // The client warns rather than reporting a clean scan, so a folder that
      // has silently become unreadable is visible instead of looking empty.
      skippedCleanup: !canReconcile,
      unreadableCount: unreadable.length,
      unreadableSample: unreadable.slice(0, 3),
    };
    scanProgress.result = summary;
    return summary;
    } catch (err) {
      scanProgress.phase = 'done';
      scanProgress.result = {
        count: 0, added: 0, removed: 0, skippedCleanup: true, unreadableCount: 0, unreadableSample: [],
        error: err instanceof Error ? err.message : String(err),
      };
      throw err;
    } finally {
      // The client reads the final counts from the response, so the shared slot
      // is released either way — including when the scan throws partway through.
      scanProgress.active = false;
      scanProgress.currentFile = '';
    }
}

const MAX_PINS = 50;
/**
 * How many of this profile's videos carry each tag, by kind: the pickers list
 * the tags you use most first (alphabetically until you've used any).
 */
function tagUsage(profileId: string): Record<TagKind, Record<string, number>> {
  const rows = db.prepare(`SELECT training_type, body_parts, equipment, themes FROM ${PROFILE_VIDEOS} AS videos`).all(profileId) as Record<string, unknown>[];
  const usage = { training_type: {} as Record<string, number>, body_part: {} as Record<string, number>, equipment: {} as Record<string, number>, theme: {} as Record<string, number> };
  const count = (into: Record<string, number>, raw: unknown) => {
    let list: unknown;
    try { list = JSON.parse(String(raw || '[]')); } catch { return; }
    if (!Array.isArray(list)) return;
    for (const v of new Set(list)) if (typeof v === 'string') into[v] = (into[v] || 0) + 1;
  };
  for (const row of rows) {
    count(usage.training_type, row.training_type);
    count(usage.body_part, row.body_parts);
    count(usage.equipment, row.equipment);
    count(usage.theme, row.themes);
  }
  return usage;
}

const MAX_PIN_KEY = 500;

function readPins(profileId: string): string[] {
  try {
    const value = JSON.parse(getProfileSetting(profileId, 'pinned_folders') || '[]');
    return Array.isArray(value) ? value.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

export default async function (fastify: FastifyInstance) {
  fastify.get('/scan-progress', async (request, reply) => {
    // `mine` says whether the scan is the asking profile's own, so the pop-up
    // only shows people their own library being scanned.
    const { profileId, ...progress } = scanProgress;
    return reply.send({ ...progress, mine: profileId !== '' && profileId === currentProfileId(request) });
  });

  fastify.post('/set-directory', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const { directory } = request.body as { directory: string };

    // Normalize: trim whitespace and expand ~ on Unix-like systems
    let normalizedDir = directory.trim();

    if (normalizedDir.startsWith('~')) {
      const home = process.env.HOME || process.env.USERPROFILE || '~';
      normalizedDir = normalizedDir.replace(/^~/, home);
    }

    // On Unix-like systems, allow "Users/..." or "home/..." by prepending /
    if (process.platform !== 'win32' && !path.isAbsolute(normalizedDir)) {
      normalizedDir = '/' + normalizedDir;
    }

// Normalize the path for the current operating system
normalizedDir = path.resolve(normalizedDir);

    let isValidDir = false;
    try {
      isValidDir = fs.existsSync(normalizedDir) && fs.statSync(normalizedDir).isDirectory();
    } catch (err) {
      isValidDir = false;
    }

    if (!isValidDir) {
      return reply.code(400).send({ error: `Invalid directory path: "${normalizedDir}" - Please check it exists and is accessible.` });
    }

    // One scan at a time: a second one would fight the first over the same rows.
    if (scanProgress.active) {
      return reply.code(409).send({ error: 'A library scan is already running. Try again when it finishes.', busy: true });
    }

    // The folder is this profile's own; someone else's is untouched.
    setProfileSetting(profileId, 'video_directory', normalizedDir);
    const summary = await runLibraryScan(profileId, normalizedDir, 'settings');
    return reply.send({ success: true, ...summary });
  });

  // The Library page's Rescan button: the saved folder again, in the
  // background. The app-wide pop-up reports progress and the result.
  fastify.post('/rescan', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const dir = getProfileSetting(profileId, 'video_directory');
    if (!dir) return reply.code(400).send({ error: 'no_directory' });
    if (scanProgress.active) return reply.code(409).send({ error: 'busy', busy: true });
    let exists = false;
    try { exists = fs.statSync(dir).isDirectory(); } catch { exists = false; }
    if (!exists) return reply.code(400).send({ error: 'missing_directory' });
    runLibraryScan(profileId, dir, 'library').catch(err => console.error('[Library] Rescan failed:', err));
    return reply.send({ started: true, id: scanProgress.id });
  });

  fastify.get('/videos', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const videos = db.prepare(`SELECT ${VIDEO_COLUMNS} FROM ${PROFILE_VIDEOS} AS videos`).all(profileId) as any[];
    const counts = completionCounts(profileId, videos);
    return reply.send(videos.map(row => ({ ...formatVideoRow(row), completed_count: counts.get(row.id) || 0 })));
  });

  // Star or un-star a video.
  fastify.put('/videos/:id/favorite', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const { id } = request.params as { id: string };
    const { favorite } = request.body as { favorite?: boolean };

    // The star is per person.
    const value = favorite ? 1 : 0;
    const { changes } = db.prepare('UPDATE profile_videos SET is_favorite = ? WHERE profile_id = ? AND video_id = ?')
      .run(value, profileId, id);
    if (!changes) return reply.code(404).send({ error: 'Video not found' });
    return reply.send({ success: true, isFavorite: value === 1 });
  });

  // Star or un-star many at once. Answers with the ones that actually changed,
  // so undoing it flips just those back.
  fastify.post('/videos/bulk-favorite', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const body = (request.body || {}) as { ids?: unknown; favorite?: unknown };
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.filter((x): x is string => typeof x === 'string'))].slice(0, 2000) : [];
    if (ids.length === 0 || typeof body.favorite !== 'boolean') return reply.code(400).send({ error: 'Expected { ids, favorite }.' });
    const value = body.favorite ? 1 : 0;
    const write = db.prepare('UPDATE profile_videos SET is_favorite = ? WHERE profile_id = ? AND video_id = ? AND COALESCE(is_favorite, 0) != ?');
    const changed: string[] = [];
    db.transaction(() => {
      for (const id of ids) if (write.run(value, profileId, id, value).changes) changed.push(id);
    })();
    return reply.send({ changed, favorite: value === 1 });
  });

  fastify.patch('/videos/:id', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const { id } = request.params as { id: string };
    const body = request.body as { description?: string; equipment?: string[]; training_type?: string[]; body_parts?: string[]; themes?: string[]; intensity?: string; level?: string };

    // The description and tags are this profile's own; anyone else with the
    // same video keeps theirs. Only someone with the video can edit it.
    const existing = db.prepare('SELECT 1 FROM profile_videos WHERE profile_id = ? AND video_id = ?').get(profileId, id);
    if (!existing) {
      return reply.code(404).send({ error: 'Video not found' });
    }

    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const equipment = Array.isArray(body.equipment)
      ? body.equipment.filter((item): item is string => isKnownTag('equipment', item, profileId))
      : [];

    const training_type = Array.isArray(body.training_type)
      ? body.training_type.filter((item): item is string => isKnownTag('training_type', item, profileId))
      : [];

    const body_parts = Array.isArray(body.body_parts)
      ? body.body_parts.filter((item): item is string => isKnownTag('body_part', item, profileId))
      : [];

    // Optional like level: a client that doesn't know themes leaves them be.
    const themes = Array.isArray(body.themes)
      ? body.themes.filter((item): item is string => isKnownTag('theme', item, profileId))
      : undefined;

    const intensity = typeof body.intensity === 'string' && (VALID_INTENSITIES as readonly string[]).includes(body.intensity) ? body.intensity : '';

    // Level is optional on the request so older clients that don't send it
    // leave whatever is stored (often filled in from the video's profile).
    const level = body.level === undefined
      ? undefined
      : (VALID_LEVELS as readonly string[]).includes(body.level) ? body.level : '';

    writeVideoTags(profileId, id, {
      description,
      equipment: JSON.stringify(equipment), training_type: JSON.stringify(training_type), body_parts: JSON.stringify(body_parts), intensity,
      ...(themes !== undefined ? { themes: JSON.stringify(themes) } : {}),
      ...(level !== undefined ? { level } : {}),
    });

    const updated = db.prepare(`SELECT ${VIDEO_COLUMNS} FROM ${PROFILE_VIDEOS} AS videos WHERE id = ?`).get(profileId, id) as any;

    return reply.send(formatVideoRow(updated));
  });

  /**
   * Tag many videos at once (the Library's select mode). Each tag in `add` is
   * put on every video that hasn't got it, each in `remove` taken off; a tag
   * in neither stays as it is on each video. Intensity and level change only
   * when sent ('' clears them). Only videos in this profile's library.
   */
  fastify.post('/videos/bulk-tags', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const body = (request.body || {}) as {
      ids?: unknown; add?: Record<string, unknown>; remove?: Record<string, unknown>; intensity?: unknown; level?: unknown;
    };
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.filter((x): x is string => typeof x === 'string'))].slice(0, 2000) : [];
    if (ids.length === 0) return reply.code(400).send({ error: 'no_videos' });
    const kinds = [['equipment', 'equipment'], ['training_type', 'training_type'], ['body_parts', 'body_part'], ['themes', 'theme']] as const;
    const listOf = (src: Record<string, unknown> | undefined, field: string, kind: TagKind) =>
      (Array.isArray(src?.[field]) ? (src![field] as unknown[]) : []).filter((v): v is string => typeof v === 'string' && isKnownTag(kind, v, profileId));
    const changes = kinds.map(([field, kind]) => ({ field, add: listOf(body.add, field, kind), remove: new Set(listOf(body.remove, field, kind)) }));
    const intensity = body.intensity === undefined ? undefined
      : typeof body.intensity === 'string' && (VALID_INTENSITIES as readonly string[]).includes(body.intensity) ? body.intensity : '';
    const level = body.level === undefined ? undefined
      : typeof body.level === 'string' && (VALID_LEVELS as readonly string[]).includes(body.level) ? body.level : '';

    const parse = (raw: unknown): string[] => { try { const v = JSON.parse(String(raw || '[]')); return Array.isArray(v) ? v : []; } catch { return []; } };
    const done: string[] = [];
    // How each video was before, so the app can offer to undo it.
    const before: Record<string, unknown>[] = [];
    db.transaction(() => {
      for (const id of ids) {
        // This profile's tags only: other profiles' stay as they are.
        const row = readVideoTags(profileId, id) as Record<string, unknown> | undefined;
        if (!row) continue;
        before.push({
          id, equipment: parse(row.equipment), training_type: parse(row.training_type), body_parts: parse(row.body_parts), themes: parse(row.themes),
          intensity: row.intensity ?? null, level: row.level ?? null,
        });
        const next = changes.map(({ field, add, remove }) => {
          const kept = parse(row[field]).filter(v => !remove.has(v));
          for (const v of add) if (!kept.includes(v)) kept.push(v);
          return JSON.stringify(kept);
        });
        writeVideoTags(profileId, id, {
          equipment: next[0], training_type: next[1], body_parts: next[2], themes: next[3],
          ...(intensity !== undefined ? { intensity } : {}),
          ...(level !== undefined ? { level } : {}),
        });
        done.push(id);
      }
    })();
    const fetchOne = db.prepare(`SELECT ${VIDEO_COLUMNS} FROM ${PROFILE_VIDEOS} AS videos WHERE id = ?`);
    return reply.send({ updated: done.length, videos: done.map(id => formatVideoRow(fetchOne.get(profileId, id) as any)), before });
  });

  /**
   * Undo a bulk tag edit: put each video's tags back the way bulk-tags said
   * they were. Only this profile's videos, only known tags.
   */
  fastify.post('/videos/restore-tags', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const list = (request.body as { videos?: unknown } | null)?.videos;
    if (!Array.isArray(list) || list.length === 0) return reply.code(400).send({ error: 'no_videos' });
    const tags = (raw: unknown, kind: TagKind) =>
      JSON.stringify(Array.isArray(raw) ? [...new Set(raw.filter((v): v is string => typeof v === 'string' && isKnownTag(kind, v, profileId)))] : []);
    const done: string[] = [];
    db.transaction(() => {
      for (const v of list.slice(0, 2000) as Record<string, unknown>[]) {
        const id = typeof v?.id === 'string' ? v.id : '';
        if (!id || done.includes(id)) continue;
        const intensity = typeof v.intensity === 'string' && (VALID_INTENSITIES as readonly string[]).includes(v.intensity) ? v.intensity : v.intensity === '' ? '' : null;
        const level = typeof v.level === 'string' && (VALID_LEVELS as readonly string[]).includes(v.level) ? v.level : '';
        const mine = writeVideoTags(profileId, id, {
          equipment: tags(v.equipment, 'equipment'), training_type: tags(v.training_type, 'training_type'), body_parts: tags(v.body_parts, 'body_part'),
          ...(Array.isArray(v.themes) ? { themes: tags(v.themes, 'theme') } : {}),
          intensity: intensity ?? '', level,
        });
        if (mine) done.push(id);
      }
    })();
    const fetchOne = db.prepare(`SELECT ${VIDEO_COLUMNS} FROM ${PROFILE_VIDEOS} AS videos WHERE id = ?`);
    return reply.send({ restored: done.length, videos: done.map(id => formatVideoRow(fetchOne.get(profileId, id) as any)) });
  });

  /** Tags people have added on top of the built-in lists, by kind. */
  // Pinned folders: this profile's own shortcuts at the top of the Library,
  // newest pin first. Stored as folder keys (a top-level folder's name, "." for
  // loose files, or an imported playlist's key); a key whose folder has since
  // gone is simply not shown.
  fastify.get('/pins', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    return reply.send({ pins: readPins(profileId) });
  });

  fastify.post('/pins', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const { key, pinned } = (request.body ?? {}) as { key?: unknown; pinned?: unknown };
    if (typeof key !== 'string' || !key || key.length > MAX_PIN_KEY || typeof pinned !== 'boolean') {
      return reply.code(400).send({ error: 'Expected { key, pinned }.' });
    }
    const rest = readPins(profileId).filter(k => k !== key);
    const pins = pinned ? [key, ...rest].slice(0, MAX_PINS) : rest;
    setProfileSetting(profileId, 'pinned_folders', JSON.stringify(pins));
    return reply.send({ pins });
  });

  fastify.get('/tags', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    mergeThemeLikeTypes(profileId);
    return reply.send({ custom: listCustomTags(profileId), usage: tagUsage(profileId) });
  });

  /** Add a tag. Answers with the stored value, which may be an existing one. */
  fastify.post('/tags', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const body = request.body as { kind?: unknown; label?: unknown };
    if (!isTagKind(body?.kind) || typeof body?.label !== 'string') {
      return reply.code(400).send({ error: 'bad_request' });
    }
    try {
      const value = addCustomTag(profileId, body.kind, body.label);
      // A new theme takes over a training type of the same name, if there was one.
      if (body.kind === 'theme') {
        mergeThemeLikeTypes(profileId);
        // …and every video whose title names it gets it.
        tagVideosWithTheme(profileId, value);
      }
      return reply.send({ value, custom: listCustomTags(profileId) });
    } catch (err) {
      if (err instanceof TagError) return reply.code(400).send({ error: err.code, message: err.message });
      throw err;
    }
  });

  /** Remove one of this profile's tags, taking it off this profile's videos. Other profiles keep theirs. */
  fastify.delete('/tags', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const body = request.body as { kind?: unknown; value?: unknown };
    if (!isTagKind(body?.kind) || typeof body?.value !== 'string') {
      return reply.code(400).send({ error: 'bad_request' });
    }
    try {
      const videos = removeCustomTag(profileId, body.kind, body.value);
      return reply.send({ videos, custom: listCustomTags(profileId) });
    } catch (err) {
      if (err instanceof TagError) return reply.code(404).send({ error: err.code });
      throw err;
    }
  });

  /** Move one of this profile's own tags to another kind (a training type that's really a theme), videos and all. */
  fastify.post('/tags/move', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const body = request.body as { value?: unknown; from?: unknown; to?: unknown };
    if (!isTagKind(body?.from) || !isTagKind(body?.to) || typeof body?.value !== 'string') {
      return reply.code(400).send({ error: 'bad_request' });
    }
    try {
      const moved = moveCustomTag(profileId, body.from, body.to, body.value);
      return reply.send({ ...moved, custom: listCustomTags(profileId) });
    } catch (err) {
      if (err instanceof TagError) return reply.code(400).send({ error: err.code, message: err.message });
      throw err;
    }
  });
}
