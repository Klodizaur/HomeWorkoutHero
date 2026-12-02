/**
 * Themes recognised from titles for videos already in a library: a title that
 * says "Christmas" or "Shrek" gets that theme. Only ever adds — a theme
 * someone took off a video stays off, because this runs once for the built-in
 * themes (the first start with themes), and for one of your own themes only
 * when you create it. New videos get theirs as they're imported or scanned.
 */
import db from './db.js';
import { themesFromChannel, themesFromTitle } from './autoTag.js';
import { listCustomTags, writeVideoTags } from './tags.js';

const FLAG = 'autotheme_backfill_done';

/** A stored tag list. Older rows hold a single bare value ("Strength") instead of a JSON list: that's one tag, not none. */
function parse(raw: unknown): string[] {
  if (raw === null || raw === undefined || raw === '') return [];
  try {
    const v = JSON.parse(String(raw));
    if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
    return typeof v === 'string' && v ? [v] : [];
  } catch {
    return [String(raw)];
  }
}

/** Add the themes `pick` finds in each of a profile's video titles. Returns how many videos changed. */
function addThemes(profileId: string, pick: (title: string, channel: string | null) => string[]): number {
  const rows = db.prepare(`
    SELECT v.id, v.filename, COALESCE(pv.relative_path, v.relative_path) AS path, COALESCE(pv.themes, v.themes) AS themes,
      COALESCE(pv.external_playlist_title, v.external_playlist_title) AS album, v.channel_name AS channel
    FROM profile_videos pv JOIN videos v ON v.id = pv.video_id WHERE pv.profile_id = ?
  `).all(profileId) as { id: string; filename: string; path: string | null; themes: string | null; album: string | null; channel: string | null }[];
  let changed = 0;
  db.transaction(() => {
    for (const row of rows) {
      // A file's folders count too ("Święta/Taniec.mp4"), as does an imported video's album name.
      const title = `${row.filename} ${(row.path || '').replace(/\.[^./]+$/, '').replace(/[\/_.-]+/g, ' ')} ${row.album || ''}`;
      const have = parse(row.themes);
      const found = pick(title, row.channel);
      const next = [...have, ...found.filter((t, i) => !have.includes(t) && found.indexOf(t) === i)];
      if (next.length === have.length) continue;
      writeVideoTags(profileId, row.id, { themes: JSON.stringify(next) });
      changed += 1;
    }
  })();
  return changed;
}

/** Once: every profile's videos get the themes their titles name, built-in and their own. */
export function backfillThemesOnce(): number {
  const done = db.prepare('SELECT value FROM settings WHERE key = ?').get(FLAG) as { value: string } | undefined;
  if (done?.value === '1') return 0;
  const profiles = db.prepare('SELECT DISTINCT profile_id AS id FROM profile_videos').all() as { id: string }[];
  let changed = 0;
  for (const { id } of profiles) {
    const own = listCustomTags(id).theme;
    changed += addThemes(id, (title, channel) => [...themesFromTitle(title, own), ...themesFromChannel(channel)]);
  }
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(FLAG, '1');
  return changed;
}

/** A theme someone just made ("Shrek"): their videos whose titles name it get it. */
export function tagVideosWithTheme(profileId: string, theme: string): number {
  return addThemes(profileId, title => themesFromTitle(title, [theme]).filter(t => t === theme));
}
