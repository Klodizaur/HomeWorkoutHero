import type { TFunction } from 'i18next';
import { Video } from '../types/video';

/**
 * YouTube videos live in albums: an imported playlist, or a folder made here
 * (server/src/youtubeFolders.ts). Videos added one at a time go to the general
 * folder, "From YouTube", which has no name of its own until it's renamed.
 */
export const GENERAL_FOLDER = 'folder:youtube';

export interface YoutubeFolder { id: string; title: string | null; count: number }
/** A folder that's there, or a new one by name. */
export type FolderChoice = { id: string } | { name: string };

/** A folder made in the app, as opposed to a playlist that's also on YouTube. */
export const isYoutubeFolder = (id: string | null | undefined): boolean => Boolean(id?.startsWith('folder:'));

export function folderName(folder: { id?: string | null; title?: string | null }, t: TFunction): string {
  return folder.title || t(folder.id === GENERAL_FOLDER ? 'library.from_youtube' : 'library.untitled_playlist');
}

/** What the album a YouTube video is in is called. */
export function youtubeAlbumName(video: Pick<Video, 'external_playlist_id' | 'external_playlist_title'> | undefined, t: TFunction): string {
  return folderName({ id: video?.external_playlist_id, title: video?.external_playlist_title }, t);
}

export const isValidChoice = (choice: FolderChoice): boolean => 'id' in choice || choice.name.trim().length > 0;

/** Move videos, and give back the change to make to the ones that moved. */
export async function moveVideos(ids: string[], folder: FolderChoice): Promise<{ movedIds: Set<string>; change: Pick<Video, 'external_playlist_id' | 'external_playlist_title'> }> {
  const res = await fetch('/api/external/move', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ videoIds: ids, folder }),
  });
  if (!res.ok) throw new Error('move');
  const data = await res.json();
  return { movedIds: new Set(data.movedIds as string[]), change: { external_playlist_id: data.folder.id, external_playlist_title: data.folder.title } };
}

/** What a pasted YouTube link points at. */
export interface YoutubeLink {
  video: boolean;
  playlist: boolean;
}

/** A video found by searching YouTube. */
export interface YoutubeResult {
  externalId: string;
  title: string;
  url: string;
  durationSeconds: number | null;
  channelName: string | null;
  inLibrary: boolean;
}

/** Someone typing or pasting an address, right or wrong, rather than words to search for. */
export const looksLikeLink = (text: string): boolean => /^\s*(https?:|www\.)|youtu\.be\/|youtube\.com/i.test(text);

export function readYoutubeLink(link: string): YoutubeLink {
  try {
    const url = new URL(link.trim());
    const host = url.hostname.replace(/^(www|m|music)\./, '').toLowerCase();
    if (host !== 'youtu.be' && host !== 'youtube.com' && host !== 'youtube-nocookie.com') return { video: false, playlist: false };
    const [first, second] = url.pathname.split('/').filter(Boolean);
    const id = host === 'youtu.be' ? first
      : first === 'watch' ? url.searchParams.get('v')
      : ['shorts', 'live', 'embed'].includes(first) ? second : null;
    const video = Boolean(id && /^[\w-]{11}$/.test(id));
    // A mix, Watch later and Liked videos are private to whoever's watching: with a video in the link, that's what's meant.
    const list = url.searchParams.get('list') || '';
    return { video, playlist: Boolean(list) && !(video && /^(RD|WL$|LL$)/.test(list)) };
  } catch { return { video: false, playlist: false }; }
}
