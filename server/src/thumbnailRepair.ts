/**
 * A video's picture that has gone missing from disk — deleted by hand, lost in
 * a restore, or a data folder moved without its thumbnails — is rebuilt the
 * moment something asks for it, so the app never shows a broken image: a
 * YouTube video's is downloaded again, a local video's is taken from the file.
 * Only when neither is possible does the request 404 (and the app shows its
 * own placeholder instead).
 */
import fs from 'fs';
import path from 'path';
import db, { DATA_DIR } from './db.js';
import { downloadThumbnail } from './routes/external.js';
import { generateThumbnail } from './routes/library.js';

const THUMB_DIR = path.join(DATA_DIR, 'thumbnails');
const FILENAME = /^[A-Za-z0-9_-]{1,64}\.jpg$/;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/** Rebuilds already under way, so a page asking twice doesn't fetch twice. */
const inFlight = new Map<string, Promise<boolean>>();

/** Make `filename` exist again in the thumbnails folder. Resolves to whether it does. */
export function restoreThumbnail(filename: string): Promise<boolean> {
  if (!FILENAME.test(filename)) return Promise.resolve(false);
  if (fs.existsSync(path.join(THUMB_DIR, filename))) return Promise.resolve(true);
  const running = inFlight.get(filename);
  if (running) return running;

  const work = (async () => {
    const base = filename.slice(0, -'.jpg'.length);
    // Thumbnails are named after their video; older rows may name it in thumbnail_path only.
    const row = db.prepare(`
      SELECT id, COALESCE(source, 'local') AS source, external_id, filepath FROM videos
      WHERE id = ? OR thumbnail_path = ? OR thumbnail_path = ? LIMIT 1
    `).get(base, filename, `/thumbnails/${filename}`) as { id: string; source: string; external_id: string | null; filepath: string | null } | undefined;
    if (!row) return false;
    if (row.source === 'youtube') {
      if (!row.external_id || !YOUTUBE_ID.test(row.external_id)) return false;
      // Tests never reach out to the internet.
      if (process.env.VITEST) return false;
      return Boolean(
        await downloadThumbnail(`https://i.ytimg.com/vi/${row.external_id}/hq720.jpg`, base)
        || await downloadThumbnail(`https://i.ytimg.com/vi/${row.external_id}/mqdefault.jpg`, base)
      );
    }
    if (!row.filepath || !fs.existsSync(row.filepath)) return false;
    return Boolean(await generateThumbnail(row.filepath, base));
  })().finally(() => inFlight.delete(filename));

  inFlight.set(filename, work);
  return work;
}
