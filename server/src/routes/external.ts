import { FastifyInstance } from 'fastify';
import fs from 'fs';
import path from 'path';
import { nanoid } from 'nanoid';
import db, { DATA_DIR } from '../db.js';
import { FastifyBaseLogger } from 'fastify';
import { importAvailable, PlaylistResolveError, PlaylistResolver, resolverFor } from '../external/index.js';
import { formatVideoRow, VIDEO_COLUMNS } from './library.js';
import { autoTagFromTitle, themesFromChannel, themesFromTitle } from '../autoTag.js';
import { listCustomTags } from '../tags.js';
import { PROFILE_VIDEOS, requireProfile } from '../profiles.js';
import { GENERAL_FOLDER, listFolders, moveToFolder, pickFolder, youtubeVideoId } from '../youtubeFolders.js';

type TitleMode = { titles: 'original' | 'translated'; lang?: string };
const TITLE_MODE_KEY = (playlistId: string) => `youtube_titles:${playlistId}`;
/** How this profile had an album's videos named when it imported it, if it's been imported since this was remembered. */
function titleModeFor(profileId: string, playlistId: string): TitleMode | null {
  const row = db.prepare('SELECT value FROM profile_settings WHERE profile_id = ? AND key = ?').get(profileId, TITLE_MODE_KEY(playlistId)) as { value: string } | undefined;
  try {
    const mode = row ? JSON.parse(row.value) : null;
    return mode?.titles === 'translated' ? { titles: 'translated', lang: typeof mode.lang === 'string' ? mode.lang : undefined } : mode ? { titles: 'original' } : null;
  } catch { return null; }
}
function saveTitleMode(profileId: string, playlistId: string, mode: TitleMode): void {
  db.prepare('INSERT OR REPLACE INTO profile_settings (profile_id, key, value) VALUES (?, ?, ?)').run(profileId, TITLE_MODE_KEY(playlistId), JSON.stringify(mode));
}

/**
 * Take videos out of a profile's YouTube album: an album deleted, or videos
 * gone from the playlist on YouTube. A video one of this profile's plans uses
 * stays, out of the Library but playable in the plan (like any plan video that
 * isn't in an album). The shared row goes only when no one has it and no
 * plan uses it, with the thumbnail this app downloaded for it.
 */
function leaveAlbum(profileId: string, ids: string[]): void {
  const thumbnails: string[] = [];
  db.transaction(() => {
    const leave = db.prepare('DELETE FROM profile_videos WHERE profile_id = ? AND video_id = ?');
    const inMyPlan = db.prepare(`
      SELECT 1 FROM workouts w JOIN workout_plans p ON p.id = w.plan_id
      WHERE p.profile_id = ? AND (w.video_ids LIKE ? OR w.items LIKE ?) LIMIT 1
    `);
    const keepForPlan = db.prepare('UPDATE profile_videos SET in_library = 0 WHERE profile_id = ? AND video_id = ?');
    const stillWanted = db.prepare('SELECT 1 FROM profile_videos WHERE video_id = ? LIMIT 1');
    // Anyone's plan, for the shared row: deleting it would leave a hole in their plan.
    const inAnyPlan = db.prepare('SELECT 1 FROM workouts WHERE video_ids LIKE ? OR items LIKE ? LIMIT 1');
    const row = db.prepare('SELECT thumbnail_path FROM videos WHERE id = ?');
    const drop = db.prepare('DELETE FROM videos WHERE id = ?');
    for (const id of ids) {
      const quoted = `%"${id}"%`;
      if (inMyPlan.get(profileId, quoted, quoted)) {
        keepForPlan.run(profileId, id);
        continue;
      }
      leave.run(profileId, id);
      if (stillWanted.get(id) || inAnyPlan.get(quoted, quoted)) continue;
      const thumb = (row.get(id) as { thumbnail_path: string | null } | undefined)?.thumbnail_path;
      if (thumb) thumbnails.push(thumb);
      drop.run(id);
    }
  })();
  // Thumbnails were downloaded by this app and belong to nothing else.
  for (const thumb of thumbnails) {
    try { fs.unlinkSync(path.join(THUMB_DIR, thumb)); } catch { /* already gone */ }
  }
}

const THUMB_DIR = path.join(DATA_DIR, 'thumbnails');

/** A thumbnail is a small JPEG; anything larger is not what we asked for. */
const MAX_THUMB_BYTES = 5 * 1024 * 1024;
const THUMB_TIMEOUT_MS = 15_000;

/**
 * Download a provider thumbnail into data/thumbnails as `<videoId>.jpg`.
 *
 * Storing it locally rather than hotlinking means every existing
 * `/thumbnails/${thumbnail_path}` render site works unchanged, and browsing the
 * library still shows covers when offline. Returns null on any failure — a
 * missing thumbnail is cosmetic and must not fail the import.
 */
export async function downloadThumbnail(url: string, videoId: string): Promise<string | null> {
  const filename = `${videoId}.jpg`;
  const dest = path.join(THUMB_DIR, filename);
  if (fs.existsSync(dest)) return filename;

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(THUMB_TIMEOUT_MS) });
    if (!res.ok) return null;

    const type = res.headers.get('content-type') || '';
    if (!type.startsWith('image/')) return null;

    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_THUMB_BYTES) return null;

    fs.mkdirSync(THUMB_DIR, { recursive: true });
    fs.writeFileSync(dest, buffer);
    return filename;
  } catch {
    return null;
  }
}

/** True while YouTube thumbnails are being fetched for imported plans. */
let backfilling = false;

/**
 * Thumbnails for YouTube videos that arrived without one: a plan file (or a
 * Free plan) brings the video's ID and title, not its picture. Fetched from
 * YouTube's thumbnail server, a few at a time; any that fail are simply left
 * for next time. Resolves when done, or after `waitMs` so an import doesn't
 * hang on a slow network (the rest carry on in the background).
 */
export function backfillYoutubeThumbnails(waitMs = 6000): Promise<void> {
  // Tests never reach out to the internet.
  if (process.env.VITEST || backfilling) return Promise.resolve();
  backfilling = true;
  const work = (async () => {
    try {
      const rows = db.prepare(
        "SELECT id, external_id FROM videos WHERE source = 'youtube' AND (thumbnail_path IS NULL OR thumbnail_path = '') AND external_id IS NOT NULL"
      ).all() as { id: string; external_id: string }[];
      const queue = rows.filter(r => /^[A-Za-z0-9_-]{11}$/.test(r.external_id));
      const update = db.prepare('UPDATE videos SET thumbnail_path = ? WHERE id = ?');
      const worker = async () => {
        for (let row = queue.shift(); row; row = queue.shift()) {
          // Widescreen pictures: hqdefault is 4:3 with black bars baked in. hq720 is
          // there for nearly every video; mqdefault (smaller) for the rest.
          const file = await downloadThumbnail(`https://i.ytimg.com/vi/${row.external_id}/hq720.jpg`, row.id)
            || await downloadThumbnail(`https://i.ytimg.com/vi/${row.external_id}/mqdefault.jpg`, row.id);
          if (file) update.run(file, row.id);
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
    } finally {
      backfilling = false;
    }
  })();
  return Promise.race([work, new Promise<void>(resolve => setTimeout(resolve, waitMs))]);
}

/** True while the description worker is draining. See {@link enrichDescriptions}. */
let enriching = false;

/** Videos looked up per round trip to the resolver. */
const ENRICH_BATCH = 20;

/**
 * Fill in descriptions after an import has already returned.
 *
 * Descriptions need a full extraction per video — minutes for a large playlist
 * — so making the user wait for them is not an option. This runs detached and
 * updates rows as they arrive; the UI picks them up on its next load.
 *
 * NULL vs empty string matters here: NULL means "never looked up", '' means
 * "looked up, YouTube had nothing". Writing '' for every video we attempted is
 * what stops the backfill re-querying the same duds on every launch. Rows the
 * user has typed into are non-empty and are never touched.
 *
 * @param playlistId Restrict to one playlist, or omit to sweep every external
 *   video that has never been looked up — including ones imported before
 *   playlists were tracked, which no per-playlist run would ever reach.
 */
function enrichDescriptions(resolver: PlaylistResolver, log: FastifyBaseLogger): void {
  // One worker, draining a queue — not one job per playlist. An import that
  // lands while the worker is busy needs no job of its own: the loop re-queries
  // every round, so it picks the new rows up before it finishes. Starting a
  // second job here instead would mean either running two slow jobs at once or
  // dropping the newer one entirely.
  if (enriching) return;
  enriching = true;

  const selectPending = db.prepare(
    "SELECT external_id FROM videos WHERE source <> 'local' AND external_id IS NOT NULL AND description IS NULL LIMIT ?"
  );
  const update = db.prepare(
    'UPDATE videos SET description = ? WHERE external_id = ? AND source = ? AND description IS NULL'
  );

  void (async () => {
    let filled = 0;
    try {
      while (true) {
        const pending = selectPending.all(ENRICH_BATCH) as { external_id: string }[];
        if (pending.length === 0) break;

        const ids = pending.map(v => v.external_id);
        const descriptions = await resolver.fetchDescriptions(ids);

        // Nothing at all came back. That reads far more like being offline or
        // yt-dlp being blocked than like every video genuinely having no
        // description, so stop and leave the rows NULL for a later run —
        // marking them now would make the emptiness permanent.
        if (descriptions.size === 0) {
          log.warn('[external] no descriptions returned; leaving the rest to be retried');
          break;
        }

        db.transaction(() => {
          // Every attempted ID is written, using '' for the ones that really
          // have no description, so they aren't looked up again every launch.
          for (const id of ids) {
            update.run(descriptions.get(id) || '', id, resolver.source);
          }
        })();
        filled += descriptions.size;
      }
      if (filled > 0) log.info(`[external] filled in ${filled} description(s)`);
    } catch (err) {
      log.warn({ err }, '[external] description fetch failed');
    } finally {
      enriching = false;
    }
  })();
}

/**
 * Tag imported videos that predate auto-tagging, once.
 *
 * Runs a single time rather than on every launch, tracked by a settings flag:
 * without that, a user who deliberately cleared a video's tags would find them
 * silently restored on the next start. Purely local string matching, so it's
 * instant and needs no network.
 */
function backfillAutoTags(log: FastifyBaseLogger): void {
  const FLAG = 'autotag_backfill_done';
  const done = db.prepare('SELECT value FROM settings WHERE key = ?').get(FLAG) as
    { value: string } | undefined;
  if (done?.value === '1') return;

  // Only videos with nothing set at all — never a partially tagged one.
  const untagged = db.prepare(`
    SELECT id, filename FROM videos
    WHERE source <> 'local'
      AND COALESCE(equipment, '[]') IN ('[]', '')
      AND COALESCE(training_type, '[]') IN ('[]', '')
      AND COALESCE(body_parts, '[]') IN ('[]', '')
      AND COALESCE(intensity, '') = ''
  `).all() as { id: string; filename: string }[];

  const update = db.prepare(
    'UPDATE videos SET equipment = ?, training_type = ?, body_parts = ?, intensity = ? WHERE id = ?'
  );

  let tagged = 0;
  db.transaction(() => {
    for (const video of untagged) {
      const tags = autoTagFromTitle(video.filename);
      const found = tags.equipment.length + tags.training_type.length + tags.body_parts.length;
      if (found === 0 && !tags.intensity) continue;
      update.run(
        JSON.stringify(tags.equipment), JSON.stringify(tags.training_type),
        JSON.stringify(tags.body_parts), tags.intensity, video.id
      );
      tagged++;
    }
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(FLAG, '1');
  })();

  if (tagged > 0) log.info(`[external] auto-tagged ${tagged} previously imported video(s)`);
}

/** Name an imported album for one profile: its videos in that playlist carry the name. Returns how many. */
function renameAlbumFor(profileId: string, playlistId: string, title: string): number {
  return db.prepare(`
    UPDATE profile_videos SET external_playlist_title = ?
    WHERE profile_id = ? AND video_id IN (
      SELECT pv.video_id FROM profile_videos pv JOIN videos v ON v.id = pv.video_id
      WHERE pv.profile_id = ? AND COALESCE(pv.external_playlist_id, v.external_playlist_id) = ?
    )
  `).run(title, profileId, profileId, playlistId).changes;
}

/** Playlist imports under way, by profile: what stage, and how far. */
const importProgress = new Map<string, { stage: 'reading' | 'pictures' | 'saving'; done: number; total: number; title: string | null }>();

export default async function (fastify: FastifyInstance) {
  /**
   * Whether importing is possible at all. The client hides its import entry
   * points when this is false, which is what makes the whole feature degrade
   * quietly if the resolver is ever removed (see server/src/external/index.ts).
   */
  fastify.get('/status', async (_request, reply) => {
    return reply.send({ available: await importAvailable() });
  });

  /**
   * How many imported videos are still waiting on a description. The client
   * polls this after an import so descriptions appear as they land instead of
   * only after a manual reload.
   */
  fastify.get('/descriptions-status', async (_request, reply) => {
    const pending = (db.prepare(
      "SELECT COUNT(*) AS c FROM videos WHERE source <> 'local' AND external_id IS NOT NULL AND description IS NULL"
    ).get() as { c: number }).c;
    return reply.send({ pending, running: enriching });
  });

  /**
   * Look up descriptions for every imported video that has never had one
   * fetched. Safe to call repeatedly: already-attempted videos are skipped, and
   * a run already in progress just keeps going.
   */
  fastify.post('/backfill-descriptions', async (request, reply) => {
    const pending = (db.prepare(
      "SELECT COUNT(*) AS c FROM videos WHERE source <> 'local' AND external_id IS NOT NULL AND description IS NULL"
    ).get() as { c: number }).c;

    if (pending === 0) return reply.send({ success: true, pending: 0 });

    // Any registered resolver can do the lookup; they all target the same
    // provider set. Pick the one that owns these rows.
    const resolver = resolverFor('https://www.youtube.com/');
    if (!resolver) {
      return reply.code(503).send({ error: 'Import is not available', code: 'unavailable' });
    }

    enrichDescriptions(resolver, request.log);
    return reply.send({ success: true, pending });
  });

  /** Search YouTube, marking what's in this profile's library already. */
  fastify.get('/search', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const { q, titles, lang } = request.query as { q?: string; titles?: string; lang?: string };
    const query = typeof q === 'string' ? q.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    if (!query) return reply.code(400).send({ error: 'Nothing to search for', code: 'failed' });
    const resolver = resolverFor('https://www.youtube.com/');
    if (!resolver?.search) return reply.code(503).send({ error: 'Search is not available', code: 'unavailable' });
    try {
      const found = await resolver.search(query, { titles: titles === 'translated' ? 'translated' : 'original', lang });
      const here = db.prepare(`SELECT 1 FROM ${PROFILE_VIDEOS} AS videos WHERE source = ? AND external_id = ? AND in_library = 1`);
      return reply.send({
        videos: found.map(v => ({
          externalId: v.externalId, title: v.title, url: v.url, durationSeconds: v.durationSeconds,
          channelName: v.channelName ?? null, inLibrary: Boolean(here.get(profileId, resolver.source, v.externalId)),
        })),
      });
    } catch (err) {
      const code = err instanceof PlaylistResolveError ? err.code : 'failed';
      request.log.warn(err);
      return reply.code(code === 'unavailable' ? 503 : 502).send({ error: 'Search failed', code });
    }
  });

  /** How this profile's playlist import is getting on, for the import window to show (null when none is running). */
  fastify.get('/import/progress', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    return reply.send({ progress: importProgress.get(profileId) ?? null });
  });

  fastify.post('/import', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    importProgress.set(profileId, { stage: 'reading', done: 0, total: 0, title: null });
    try {
      return await importPlaylist(request, reply, profileId);
    } finally {
      importProgress.delete(profileId);
    }
  });

  async function importPlaylist(request: any, reply: any, profileId: string) {
    const progress = importProgress.get(profileId)!;
    const { url, titles, lang, refresh, single, folder: wantedFolder } = request.body as {
      url?: string; titles?: string; lang?: string; refresh?: boolean; single?: boolean; folder?: { id?: string; name?: string };
    };
    let trimmed = typeof url === 'string' ? url.trim() : '';
    // One video: a link to one, or `single` for one opened from a playlist
    // (watch?v=…&list=…). It goes into a folder rather than an album of its own.
    const videoId = youtubeVideoId(trimmed);
    const oneVideo = Boolean(videoId && (single || !/[?&]list=/.test(trimmed)));
    const folder = oneVideo ? pickFolder(profileId, wantedFolder ?? { id: GENERAL_FOLDER }) : null;
    if (oneVideo) {
      if (!folder) return reply.code(400).send({ error: 'No such folder', code: 'failed' });
      trimmed = `https://www.youtube.com/watch?v=${videoId}`;
    }
    if (!trimmed) {
      return reply.code(400).send({ error: 'A playlist link is required', code: 'unsupported_url' });
    }

    const resolver = resolverFor(trimmed);
    if (!resolver) {
      return reply.code(400).send({ error: 'That link is not supported', code: 'unsupported_url' });
    }

    // How the videos are named: as their creators did, or YouTube's translation
    // into the app's language. Each album remembers the choice it was imported
    // with, so checking it for new videos names them the same way.
    const listId = /[?&]list=([\w-]+)/.exec(trimmed)?.[1] ?? null;
    const remembered = listId ? titleModeFor(profileId, listId) : null;
    const mode: TitleMode = refresh && remembered
      ? remembered
      : { titles: titles === 'translated' ? 'translated' : 'original', lang: typeof lang === 'string' && /^[a-z]{2}$/.test(lang) ? lang : undefined };
    const known = db.prepare('SELECT 1 FROM videos WHERE source = ? AND external_id = ?');

    let playlist;
    try {
      playlist = await resolver.resolve(trimmed, { ...mode, known: id => Boolean(known.get(resolver.source, id)) });
    } catch (err) {
      if (err instanceof PlaylistResolveError) {
        const status = err.code === 'unavailable' ? 503 : err.code === 'not_found' ? 404 : 400;
        return reply.code(status).send({ error: err.message, code: err.code });
      }
      request.log.error(err);
      return reply.code(500).send({ error: 'Import failed', code: 'failed' });
    }

    const selectExisting = db.prepare(
      'SELECT id, thumbnail_path FROM videos WHERE source = ? AND external_id = ?'
    );
    Object.assign(progress, { stage: 'pictures', done: 0, total: playlist.items.length, title: playlist.title });

    // Thumbnails are fetched outside the write transaction: better-sqlite3 is
    // synchronous, so awaiting inside a transaction would hold it open across
    // network I/O.
    const prepared: Array<{
      id: string;
      isNew: boolean;
      thumbnailPath: string | null;
      title: string;
      videoUrl: string;
      durationSeconds: number | null;
      externalId: string;
      channelName: string | null;
      channelUrl: string | null;
    }> = [];

    // A few pictures at a time (in playlist order), counting each one done.
    const AT_ONCE = 6;
    for (let start = 0; start < playlist.items.length; start += AT_ONCE) {
      const batch = await Promise.all(playlist.items.slice(start, start + AT_ONCE).map(async item => {
        const existing = selectExisting.get(resolver.source, item.externalId) as
          { id: string; thumbnail_path: string | null } | undefined;
        const id = existing?.id || nanoid();
        const thumbnailPath = existing?.thumbnail_path
          || (item.thumbnailUrl ? await downloadThumbnail(item.thumbnailUrl, id) : null);
        progress.done += 1;
        return { item, existing, id, thumbnailPath };
      }));
      for (const { item, existing, id, thumbnailPath } of batch) prepared.push({
        id,
        isNew: !existing,
        thumbnailPath,
        title: item.title,
        videoUrl: item.url,
        durationSeconds: item.durationSeconds,
        externalId: item.externalId,
        channelName: item.channelName ?? null,
        channelUrl: item.channelUrl ?? null,
      });
    }
    progress.stage = 'saving';

    const insertStmt = db.prepare(`
      INSERT INTO videos
        (id, filename, filepath, relative_path, thumbnail_path, duration_seconds,
         source, external_id, external_url, external_playlist_id, external_playlist_title,
         equipment, training_type, body_parts, intensity, channel_name, channel_url, themes)
      VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    // Refresh provider-owned fields on re-import. User-owned metadata
    // (description, equipment, training_type, body_parts, intensity) is
    // deliberately untouched so re-importing a playlist never wipes tagging.
    // The shared row keeps the album it first came in with (others may have it
    // there); which album it's in for this profile is set per profile below.
    // A video already in the app keeps its title: importing a playlist again,
    // or checking it for new videos, never renames what's there (in another
    // language, say).
    const updateStmt = db.prepare(`
      UPDATE videos SET thumbnail_path = ?, duration_seconds = ?, external_url = ?,
        external_playlist_id = COALESCE(external_playlist_id, ?)
      WHERE id = ?
    `);

    // An album the user already renamed keeps its name across re-imports —
    // otherwise every refresh would undo their edit.
    // The name most of its videos carry: one video that came over from another
    // album (and kept that album's name, before this was fixed) doesn't rename it.
    // Only a name at least half its videos carry counts.
    const named = db.prepare(`
      SELECT external_playlist_title AS title, COUNT(*) AS n FROM videos WHERE external_playlist_id = ? AND external_playlist_title IS NOT NULL
      GROUP BY external_playlist_title ORDER BY n DESC LIMIT 1
    `).get(playlist.playlistId) as { title: string; n: number } | undefined;
    const existingAlbumTitle = named && named.n * 2 >= prepared.length ? named.title : null;
    // A single video's shared row belongs to no playlist: the general folder, unnamed.
    const albumTitle = oneVideo ? null : existingAlbumTitle || playlist.title;
    const sharedAlbumId = oneVideo ? GENERAL_FOLDER : playlist.playlistId;

    // The importer's own themes ("Shrek") are recognised in titles too.
    const ownThemes = listCustomTags(profileId).theme;
    // From the playlist's own name on YouTube, whatever the album has been renamed to.
    const playlistThemes = themesFromTitle(playlist.title, ownThemes);
    // What this profile's album had before, to say how many videos are new to it.
    const hadBefore = new Set((db.prepare(
      `SELECT id FROM ${PROFILE_VIDEOS} AS videos WHERE external_playlist_id = ? AND in_library = 1`
    ).all(profileId, playlist.playlistId) as { id: string }[]).map(v => v.id));
    // Where each video already is for this profile. Checking a playlist for new
    // videos leaves the ones they moved elsewhere where they put them.
    const whereNow = db.prepare(`
      SELECT COALESCE(pv.external_playlist_id, v.external_playlist_id) AS album, COALESCE(pv.external_playlist_title, v.external_playlist_title) AS title, pv.placed AS placed
      FROM profile_videos pv JOIN videos v ON v.id = pv.video_id WHERE pv.profile_id = ? AND pv.video_id = ? AND pv.in_library = 1
    `);
    const before = new Map(prepared.map(r => [r.id, whereNow.get(profileId, r.id) as { album: string | null; title: string | null; placed: number } | undefined]));
    const movedAway = new Set(refresh ? prepared.filter(r => {
      const now = before.get(r.id);
      return now?.placed === 1 && now.album !== playlist.playlistId;
    }).map(r => r.id) : []);
    db.transaction(() => {
      for (const row of prepared) {
        if (row.isNew) {
          // Seeded from the title so a freshly imported playlist isn't a wall of
          // untagged videos. Only ever applied to new rows, so re-importing
          // never overwrites tagging the user has since corrected.
          const tags = autoTagFromTitle(row.title, ownThemes);
          // A playlist called "Christmas workouts" makes each of its videos Christmas,
          // whatever the video's own title says (themes only: other tags stay per video).
          for (const t of [...playlistThemes, ...themesFromChannel(row.channelName)]) if (!tags.themes.includes(t)) tags.themes.push(t);
          insertStmt.run(
            row.id, row.title, row.videoUrl, row.thumbnailPath, row.durationSeconds,
            resolver.source, row.externalId, row.videoUrl, sharedAlbumId, albumTitle,
            JSON.stringify(tags.equipment), JSON.stringify(tags.training_type),
            JSON.stringify(tags.body_parts), tags.intensity, row.channelName, row.channelUrl,
            JSON.stringify(tags.themes)
          );
        } else {
          updateStmt.run(
            row.thumbnailPath, row.durationSeconds, row.videoUrl,
            sharedAlbumId, row.id
          );
          if (row.channelName) {
            db.prepare('UPDATE videos SET channel_name = ?, channel_url = COALESCE(?, channel_url) WHERE id = ?').run(row.channelName, row.channelUrl, row.id);
          }
        }
      }
      // The album's name as it comes, for anyone who hasn't renamed it; a
      // rename is each profile's own (below), so it's never overwritten here.
      if (!oneVideo) db.prepare(
        'UPDATE videos SET external_playlist_title = ? WHERE external_playlist_id = ? AND external_playlist_title IS NULL'
      ).run(albumTitle, playlist.playlistId);
      // The playlist joins the importer's library (a video someone else
      // imported first is shared, not duplicated).
      const addToLibrary = db.prepare(
        `INSERT INTO profile_videos (profile_id, video_id, relative_path, in_library) VALUES (?, ?, '', 1)
         ON CONFLICT(profile_id, video_id) DO UPDATE SET in_library = 1`
      );
      for (const row of prepared) addToLibrary.run(profileId, row.id);
      if (folder) {
        // Already in an album, and no folder picked in particular: it stays where it is.
        const inAnAlbum = before.get(prepared[0].id)?.album;
        if (!inAnAlbum || folder.id !== GENERAL_FOLDER) moveToFolder(profileId, prepared.map(r => r.id), folder);
        return;
      }
      // For this profile, each video is now in this album, whatever album other
      // profiles have it in. Moving it here also leaves its old album name behind
      // (this profile's only).
      const effective = db.prepare(`
        SELECT COALESCE(pv.external_playlist_id, v.external_playlist_id) AS playlist, v.external_playlist_id AS shared
        FROM profile_videos pv JOIN videos v ON v.id = pv.video_id WHERE pv.profile_id = ? AND pv.video_id = ?
      `);
      // Back in the album it first came in with: as it comes. In another one: that album, by this album's name.
      const intoAlbum = db.prepare('UPDATE profile_videos SET external_playlist_id = ?, external_playlist_title = ?, placed = 0 WHERE profile_id = ? AND video_id = ?');
      for (const row of prepared) {
        const now = effective.get(profileId, row.id) as { playlist: string | null; shared: string | null } | undefined;
        if (!now || now.playlist === playlist.playlistId || movedAway.has(row.id)) continue;
        if (now.shared === playlist.playlistId) intoAlbum.run(null, null, profileId, row.id);
        else intoAlbum.run(playlist.playlistId, albumTitle, profileId, row.id);
      }
      // Renamed it before? Videos new to the album get that name too.
      const myName = (db.prepare(`
        SELECT pv.external_playlist_title AS title FROM profile_videos pv JOIN videos v ON v.id = pv.video_id
        WHERE pv.profile_id = ? AND COALESCE(pv.external_playlist_id, v.external_playlist_id) = ? AND pv.external_playlist_title IS NOT NULL LIMIT 1
      `).get(profileId, playlist.playlistId) as { title: string } | undefined)?.title;
      if (myName) renameAlbumFor(profileId, playlist.playlistId, myName);
    })();

    const ids = prepared.map(r => r.id);
    const placeholders = ids.map(() => '?').join(',');
    const rows = db.prepare(
      `SELECT ${VIDEO_COLUMNS} FROM ${PROFILE_VIDEOS} AS videos WHERE id IN (${placeholders})`
    ).all(profileId, ...ids) as any[];

    // Preserve playlist order, which the DB query does not guarantee.
    const byId = new Map(rows.map(r => [r.id, r]));
    const videos = ids.map(id => byId.get(id)).filter(Boolean).map(formatVideoRow);

    // Detached on purpose: the response must not wait on it. If the worker is
    // already running it will pick these rows up on its own.
    enrichDescriptions(resolver, request.log);

    // Checking an album for changes also takes out what's gone from the
    // playlist on YouTube (removed, deleted or made private) — for this
    // profile only, and never out of a plan. Not when the playlist was too
    // long to read whole: what's missing may just be past the end.
    let removedCount = 0;
    if (refresh && !playlist.truncated) {
      const placedByHand = db.prepare('SELECT 1 FROM profile_videos WHERE profile_id = ? AND video_id = ? AND placed = 1');
      const onYouTube = new Set(playlist.items.map(i => i.externalId));
      const gone = (db.prepare(
        `SELECT id, external_id FROM ${PROFILE_VIDEOS} AS videos WHERE external_playlist_id = ? AND in_library = 1`
      ).all(profileId, playlist.playlistId) as { id: string; external_id: string | null }[])
        .filter(v => v.external_id && !onYouTube.has(v.external_id) && !placedByHand.get(profileId, v.id));
      leaveAlbum(profileId, gone.map(v => v.id));
      removedCount = gone.length;
    }
    if (!oneVideo) saveTitleMode(profileId, playlist.playlistId, mode);

    return reply.send({
      success: true,
      single: oneVideo,
      // For one video: it was in the library already (and `playlistId` says where it is).
      alreadyHere: oneVideo && Boolean(before.get(prepared[0].id)),
      playlistId: oneVideo ? videos[0]?.external_playlist_id ?? null : playlist.playlistId,
      playlistTitle: videos[0]?.external_playlist_title || albumTitle,
      // Videos that weren't in the app before (for "3 new videos").
      addedCount: prepared.filter(r => !hadBefore.has(r.id) && !movedAway.has(r.id)).length,
      removedCount,
      truncated: playlist.truncated,
      importedCount: prepared.filter(r => r.isNew).length,
      totalCount: videos.length,
      videos,
    });
  }

  /** Where a YouTube video can go: this profile's YouTube albums and folders. */
  fastify.get('/folders', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    return reply.send({ folders: listFolders(profileId) });
  });

  /** Move YouTube videos to a folder: one that's there (`folder.id`) or a new one (`folder.name`). */
  fastify.post('/move', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const { videoIds, folder: wanted } = (request.body || {}) as { videoIds?: unknown; folder?: unknown };
    const ids = Array.isArray(videoIds) ? videoIds.filter((v): v is string => typeof v === 'string') : [];
    if (ids.length === 0) return reply.code(400).send({ error: 'No videos to move' });
    const folder = pickFolder(profileId, wanted);
    if (!folder) return reply.code(400).send({ error: 'No such folder' });

    const movedIds = moveToFolder(profileId, ids, folder);
    if (movedIds.length === 0) return reply.code(404).send({ error: 'Only YouTube videos in your library can be moved' });
    return reply.send({ success: true, folder: { id: folder.id, title: folder.title }, movedIds });
  });

  /** Rename an imported album. Grouping is by playlist ID, so this is display-only. */
  fastify.patch('/playlist/:playlistId', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const { playlistId } = request.params as { playlistId: string };
    // The album's name is this profile's own: anyone else with the same
    // playlist keeps theirs.
    const hasIt = db.prepare(
      `SELECT 1 FROM ${PROFILE_VIDEOS} AS videos WHERE external_playlist_id = ? LIMIT 1`
    ).get(profileId, playlistId);
    if (!hasIt) return reply.code(404).send({ error: 'Playlist not found' });
    const { title } = request.body as { title?: string };

    const trimmed = typeof title === 'string' ? title.trim().slice(0, 120) : '';
    if (!trimmed) {
      return reply.code(400).send({ error: 'A name is required' });
    }

    if (renameAlbumFor(profileId, playlistId, trimmed) === 0) {
      return reply.code(404).send({ error: 'Playlist not found' });
    }

    return reply.send({ success: true, playlistId, title: trimmed });
  });

  /**
   * Remove an imported album from your library.
   *
   * Only from yours: if someone else has the same playlist, it stays theirs,
   * tags and all. A video nobody has any more is deleted outright, with the
   * thumbnail that was downloaded for it.
   *
   * Plans may still reference these videos. Their IDs are left in
   * `workouts.video_ids`, which the schedule already tolerates — it drops IDs
   * that aren't in your library — so a plan loses those entries rather than
   * breaking. The response reports how many plans were affected so the client
   * can warn before deleting.
   */
  fastify.delete('/playlist/:playlistId', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const { playlistId } = request.params as { playlistId: string };

    const mine = db.prepare(
      `SELECT id FROM ${PROFILE_VIDEOS} AS videos WHERE external_playlist_id = ?`
    ).all(profileId, playlistId) as { id: string }[];

    if (mine.length === 0) {
      return reply.code(404).send({ error: 'Playlist not found' });
    }

    leaveAlbum(profileId, mine.map(v => v.id));

    return reply.send({ success: true, deletedCount: mine.length });
  });

  /**
   * How many plan workouts reference videos from this album. Lets the client
   * warn before a delete that would empty out part of a plan.
   */
  fastify.get('/playlist/:playlistId/usage', async (request, reply) => {
    const profileId = requireProfile(request, reply);
    if (!profileId) return;
    const { playlistId } = request.params as { playlistId: string };

    const ids = new Set(
      (db.prepare(`SELECT id FROM ${PROFILE_VIDEOS} AS videos WHERE external_playlist_id = ?`).all(profileId, playlistId) as { id: string }[])
        .map(v => v.id)
    );

    // Only your own plans: removing the album from your library can't touch anyone else's.
    const workouts = db.prepare(
      'SELECT plan_id, video_ids FROM workouts WHERE plan_id IN (SELECT id FROM workout_plans WHERE profile_id = ?)'
    ).all(profileId) as { plan_id: string; video_ids: string | null }[];

    const affectedPlans = new Set<string>();
    for (const workout of workouts) {
      let videoIds: string[] = [];
      try {
        const parsed = JSON.parse(workout.video_ids || '[]');
        if (Array.isArray(parsed)) videoIds = parsed;
      } catch {}
      if (videoIds.some(id => ids.has(id))) affectedPlans.add(workout.plan_id);
    }

    return reply.send({ videoCount: ids.size, planCount: affectedPlans.size });
  });

  backfillAutoTags(fastify.log);

  // Sweep on startup, so imports made before descriptions were fetched (or
  // while offline) fill themselves in without the user having to ask. Delayed
  // so it never competes with serving the first page, and cheap on later
  // launches because attempted videos are recorded and skipped.
  const startupResolver = resolverFor('https://www.youtube.com/');
  if (startupResolver) {
    const timer = setTimeout(() => enrichDescriptions(startupResolver, fastify.log), 5_000);
    // Don't hold the process open just for this.
    timer.unref?.();
  }
}
