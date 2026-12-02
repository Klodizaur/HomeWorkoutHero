/**
 * Who made a YouTube video, for the "Videos by" credit on a plan.
 *
 * New imports bring it along (yt-dlp reports the channel). Videos imported
 * before that, or added from a plan file that didn't say, are looked up the
 * first time a plan using them is opened, with YouTube's public oEmbed (the
 * same thing a link preview uses): one small request per video, a few at a
 * time, and remembered — a video it can't find is marked so it isn't asked
 * about again.
 */
import db from './db.js';

const TIMEOUT_MS = 4000;
const AT_ONCE = 4;
const MAX_PER_CALL = 40;

const missingStmt = db.prepare(`
  SELECT id, external_id FROM videos
  WHERE source = 'youtube' AND channel_name IS NULL AND external_id IS NOT NULL AND id IN (SELECT value FROM json_each(?))
`);
const saveStmt = db.prepare('UPDATE videos SET channel_name = ?, channel_url = ? WHERE id = ?');

async function lookUp(externalId: string): Promise<{ name: string; url: string | null } | null | 'retry'> {
  try {
    const watch = `https://www.youtube.com/watch?v=${encodeURIComponent(externalId)}`;
    const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: 'application/json' },
    });
    // Gone, private or not embeddable: nothing to credit, and no point asking again.
    if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404) return null;
    if (!res.ok) return 'retry';
    const data = await res.json() as { author_name?: unknown; author_url?: unknown };
    const name = typeof data.author_name === 'string' ? data.author_name.trim() : '';
    const url = typeof data.author_url === 'string' && /^https:\/\/(www\.)?youtube\.com\//.test(data.author_url) ? data.author_url : null;
    return name ? { name, url } : null;
  } catch {
    // Offline or slow: leave it for next time.
    return 'retry';
  }
}

/** Fill in the channel for any of these videos that don't have one yet. Never throws. */
export async function fillChannels(videoIds: string[]): Promise<void> {
  if (process.env.VITEST || videoIds.length === 0) return;
  const todo = (missingStmt.all(JSON.stringify(videoIds)) as { id: string; external_id: string }[]).slice(0, MAX_PER_CALL);
  for (let i = 0; i < todo.length; i += AT_ONCE) {
    await Promise.all(todo.slice(i, i + AT_ONCE).map(async v => {
      const found = await lookUp(v.external_id);
      if (found === 'retry') return;
      saveStmt.run(found ? found.name : '', found ? found.url : null, v.id);
    }));
  }
}

/** The same, but given at most `ms` before the caller carries on (the rest finishes in the background). */
export function fillChannelsWithin(videoIds: string[], ms: number): Promise<void> {
  return Promise.race([fillChannels(videoIds), new Promise<void>(resolve => setTimeout(resolve, ms))]);
}
