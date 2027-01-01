import { nanoid } from 'nanoid';
import db from './db.js';
import { PROFILE_VIDEOS } from './profiles.js';

/**
 * Where a YouTube video sits in the Library.
 *
 * Every YouTube album is a grouping key on its videos: a playlist's own ID, or,
 * for a folder made in the app, `folder:<id>`. Videos added one at a time land
 * in the general folder unless another is picked, and any YouTube video can be
 * moved. All of it is each profile's own: the shared video row never learns
 * another person's folders. A folder is there for as long as it has videos.
 */
export const GENERAL_FOLDER = 'folder:youtube';
const FOLDER_PREFIX = 'folder:';

export const isFolderId = (id: string | null | undefined): boolean => Boolean(id?.startsWith(FOLDER_PREFIX));

/** `title` is null for the general folder until it's renamed: the app names it, in the reader's language. */
export interface YoutubeFolder { id: string; title: string | null; count: number }

/** The profile's YouTube albums and folders, by name. */
export function listFolders(profileId: string): YoutubeFolder[] {
  const rows = db.prepare(`
    SELECT external_playlist_id AS id, MAX(NULLIF(external_playlist_title, '')) AS title, COUNT(*) AS count
    FROM ${PROFILE_VIDEOS} AS videos
    WHERE source <> 'local' AND in_library = 1 AND external_playlist_id IS NOT NULL
    GROUP BY external_playlist_id
  `).all(profileId) as YoutubeFolder[];
  return rows.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
}

/**
 * The folder a request asks for: one that's there (`id`), or a new one by
 * `name` (the one already called that, if there is one). Null if it's neither.
 */
export function pickFolder(profileId: string, wanted: unknown): { id: string; title: string | null } | null {
  const { id, name } = (wanted && typeof wanted === 'object' ? wanted : {}) as { id?: unknown; name?: unknown };
  const folders = listFolders(profileId);
  if (typeof name === 'string') {
    const title = name.trim().slice(0, 120);
    if (!title) return null;
    return folders.find(f => f.title?.toLowerCase() === title.toLowerCase()) ?? { id: `${FOLDER_PREFIX}${nanoid(10)}`, title };
  }
  const found = folders.find(f => f.id === id);
  return found ?? (id === GENERAL_FOLDER ? { id: GENERAL_FOLDER, title: null } : null);
}

/**
 * Put YouTube videos in a folder or album, for this profile. Videos that aren't
 * from YouTube, or aren't in the profile's library, are left out. Returns the
 * ones that are in it now.
 *
 * `placed` marks a video somebody put where it is, so checking a playlist for
 * new videos neither takes it back nor clears it out as gone from YouTube.
 */
export function moveToFolder(profileId: string, ids: string[], folder: { id: string; title: string | null }): string[] {
  const row = db.prepare(`
    SELECT v.external_playlist_id AS shared FROM profile_videos pv JOIN videos v ON v.id = pv.video_id
    WHERE pv.profile_id = ? AND pv.video_id = ? AND pv.in_library = 1 AND COALESCE(v.source, 'local') <> 'local'
  `);
  const move = db.prepare(`
    UPDATE profile_videos SET external_playlist_id = ?, external_playlist_title = ?, placed = ? WHERE profile_id = ? AND video_id = ?
  `);
  const moved: string[] = [];
  db.transaction(() => {
    for (const id of new Set(ids)) {
      const video = row.get(profileId, id) as { shared: string | null } | undefined;
      if (!video) continue;
      const home = video.shared === folder.id;
      // '' and not NULL for an unnamed folder: NULL would show the name of the album the video came from.
      move.run(home ? null : folder.id, folder.title ?? '', home && !isFolderId(folder.id) ? 0 : 1, profileId, id);
      moved.push(id);
    }
  })();
  return moved;
}

/** The video a YouTube link points at (watch, youtu.be, Shorts, live, embed), if it points at one. */
export function youtubeVideoId(link: string): string | null {
  try {
    const url = new URL(link);
    const host = url.hostname.replace(/^(www|m|music)\./, '').toLowerCase();
    const [first, second] = url.pathname.split('/').filter(Boolean);
    const id = host === 'youtu.be' ? first
      : host !== 'youtube.com' && host !== 'youtube-nocookie.com' ? null
      : first === 'watch' ? url.searchParams.get('v')
      : ['shorts', 'live', 'embed'].includes(first) ? second : null;
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  } catch { return null; }
}
