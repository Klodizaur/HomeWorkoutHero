/**
 * YouTube videos keep the title their creator gave them.
 *
 * Listing a playlist (yt-dlp's flat playlist) returns titles the way YouTube
 * shows them to an English visitor: a Polish creator's "NABIJ KROKI W DOMU!"
 * comes back as its English translation, "GET YOUR STEPS IN AT HOME!". The
 * video's own oEmbed (what a link preview uses) gives the original, so an
 * import asks it for each video: one small request per video, a few at a
 * time, keeping the playlist's title whenever YouTube doesn't answer.
 *
 * Videos imported before this are put right once, in the background, the
 * first time the app starts with it, along with plan days that were named
 * after one of them.
 */
import db from './db.js';

const TIMEOUT_MS = 5000;
const AT_ONCE = 6;
const FLAG = 'youtube_original_titles_v1';
const REPAIR_CHUNK = 60;

type Fetch = typeof fetch;

async function lookUp(externalId: string, fetchImpl: Fetch): Promise<string | null> {
  try {
    const watch = `https://www.youtube.com/watch?v=${encodeURIComponent(externalId)}`;
    const res = await fetchImpl(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = await res.json() as { title?: unknown };
    const title = typeof data.title === 'string' ? data.title.trim() : '';
    return title || null;
  } catch {
    // Offline, slow, gone or private: the caller keeps the title it has.
    return null;
  }
}

/** Each video's original title, keyed by YouTube ID; videos YouTube didn't answer for are left out. Never throws. */
export async function fetchOriginalTitles(externalIds: string[], fetchImpl: Fetch = fetch): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  const ids = [...new Set(externalIds)];
  for (let i = 0; i < ids.length; i += AT_ONCE) {
    await Promise.all(ids.slice(i, i + AT_ONCE).map(async id => {
      const title = await lookUp(id, fetchImpl);
      if (title) titles.set(id, title);
    }));
  }
  return titles;
}

/**
 * Put back the original title of every YouTube video imported before this
 * existed. Once: the flag is only set when it got through, so being offline
 * just means trying again next launch. A title only changes if it's still the
 * one that was imported.
 */
export async function repairTranslatedTitlesOnce(fetchImpl: Fetch = fetch): Promise<{ checked: number; fixed: number } | null> {
  const done = db.prepare('SELECT value FROM settings WHERE key = ?').get(FLAG) as { value: string } | undefined;
  if (done?.value === '1') return null;

  const videos = db.prepare(
    "SELECT id, external_id, filename FROM videos WHERE source = 'youtube' AND external_id IS NOT NULL"
  ).all() as { id: string; external_id: string; filename: string }[];
  const update = db.prepare('UPDATE videos SET filename = ? WHERE id = ? AND filename = ?');
  // A day named after its video (the builder's default) follows the video's
  // title; a day someone named themselves can't match a whole YouTube title.
  const renameDays = db.prepare(`
    UPDATE workouts SET name = ?
    WHERE name = ? AND EXISTS (SELECT 1 FROM json_each(COALESCE(workouts.video_ids, '[]')) WHERE value = ?)
  `);

  let checked = 0;
  let fixed = 0;
  for (let i = 0; i < videos.length; i += REPAIR_CHUNK) {
    const chunk = videos.slice(i, i + REPAIR_CHUNK);
    const titles = await fetchOriginalTitles(chunk.map(v => v.external_id), fetchImpl);
    // Nothing answered at all reads like being offline: stop and try another time.
    if (titles.size === 0) return { checked, fixed };
    db.transaction(() => {
      for (const v of chunk) {
        const title = titles.get(v.external_id);
        if (!title || title === v.filename || update.run(title, v.id, v.filename).changes === 0) continue;
        fixed += 1;
        renameDays.run(title, v.filename, v.id);
      }
    })();
    checked += chunk.length;
  }
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(FLAG, '1');
  return { checked, fixed };
}
