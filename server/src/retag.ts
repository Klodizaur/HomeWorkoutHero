/**
 * When auto-tagging learns something new (Running, Dance → Cardio, a ride on
 * an exercise bike, themes), the videos already in libraries get it too — once
 * per version of the rules. Only ever adds to what someone set themselves:
 *
 * - A profile's own tags (it edited the video) get what's missing added and
 *   nothing taken away.
 * - The automatic tags of a video no one has edited also lose the few guesses
 *   the old rules got wrong ("Body & Mind" from "Breath of the Wild").
 *
 * Body parts, intensity and level are left as they are: the rules for those
 * haven't changed, and they're what people curate most.
 */
import db from './db.js';
import { autoTagFromTitle, themesFromChannel, themesFromTitle } from './autoTag.js';
import { listCustomTags } from './tags.js';

/** Bump when the rules learn something existing videos should get. */
export const AUTOTAG_RULES_VERSION = 4;
const FLAG = 'autotag_rules_version';
const MACHINES = ['treadmill', 'exercise_bike'];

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
const union = (have: string[], add: string[]) => [...have, ...add.filter(v => !have.includes(v))];

/** What the rules read in a video: its title, a file's folders, an album's name and a channel's. */
function found(row: { filename: string; path: string | null; album: string | null; channel: string | null; source: string | null }, ownThemes: readonly string[]) {
  const pathText = (row.source || 'local') === 'local' ? (row.path || '').replace(/\.[^./]+$/, '').replace(/[\/_.-]+/g, ' ') : '';
  const tags = autoTagFromTitle(`${row.filename} ${pathText}`, ownThemes);
  const themes = union(union(tags.themes, row.album ? themesFromTitle(row.album, ownThemes) : []), themesFromChannel(row.channel));
  return { types: tags.training_type, equipment: tags.equipment, themes };
}

/** Old guesses that were wrong, for videos no one has edited: Body & Mind from "Breath of the Wild". */
function withoutKnownMistakes(types: string[], title: string, nowFound: string[]): string[] {
  if (/breath of the wild/i.test(title) && !nowFound.includes('Body & Mind')) return types.filter(t => t !== 'Body & Mind');
  return types;
}

/** A machine added means it isn't "no equipment" any more. */
function withEquipment(have: string[], add: string[]): string[] {
  const next = union(have, add);
  return add.some(e => MACHINES.includes(e)) && next.some(e => MACHINES.includes(e)) ? next.filter(e => e !== 'no_equipment') : next;
}

export function retagOnce(): { shared: number; own: number } {
  const done = db.prepare('SELECT value FROM settings WHERE key = ?').get(FLAG) as { value: string } | undefined;
  if (Number(done?.value) >= AUTOTAG_RULES_VERSION) return { shared: 0, own: 0 };
  let shared = 0;
  let own = 0;

  db.transaction(() => {
    // The automatic layer: every video's shared row.
    const videos = db.prepare(`
      SELECT id, filename, relative_path AS path, external_playlist_title AS album, channel_name AS channel, source,
        training_type, equipment, themes FROM videos
    `).all() as { id: string; filename: string; path: string | null; album: string | null; channel: string | null; source: string | null; training_type: string | null; equipment: string | null; themes: string | null }[];
    const updateShared = db.prepare('UPDATE videos SET training_type = ?, equipment = ?, themes = ? WHERE id = ?');
    for (const v of videos) {
      const f = found(v, []);
      const types = union(withoutKnownMistakes(parse(v.training_type), v.filename, f.types), f.types);
      const equipment = withEquipment(parse(v.equipment), f.equipment);
      const themes = union(parse(v.themes), f.themes);
      if (JSON.stringify([types, equipment, themes]) === JSON.stringify([parse(v.training_type), parse(v.equipment), parse(v.themes)])) continue;
      updateShared.run(JSON.stringify(types), JSON.stringify(equipment), JSON.stringify(themes), v.id);
      shared += 1;
    }

    // Each profile's own tags (it edited the video): only additions.
    const rows = db.prepare(`
      SELECT pv.profile_id, pv.video_id, v.filename, COALESCE(pv.relative_path, v.relative_path) AS path,
        COALESCE(pv.external_playlist_title, v.external_playlist_title) AS album, v.channel_name AS channel, v.source,
        pv.training_type, pv.equipment, pv.themes, v.themes AS shared_themes
      FROM profile_videos pv JOIN videos v ON v.id = pv.video_id
    `).all() as { profile_id: string; video_id: string; filename: string; path: string | null; album: string | null; channel: string | null; source: string | null; training_type: string | null; equipment: string | null; themes: string | null; shared_themes: string | null }[];
    const ownThemes = new Map<string, string[]>();
    for (const r of rows) {
      if (!ownThemes.has(r.profile_id)) ownThemes.set(r.profile_id, listCustomTags(r.profile_id).theme);
      const mine = ownThemes.get(r.profile_id)!;
      // Nothing of its own and no themes of its own to recognise: it follows the shared row (updated above).
      if (r.training_type === null && r.equipment === null && r.themes === null && mine.length === 0) continue;
      const f = found(r, mine);
      // A column still NULL follows the shared row — except that this profile's
      // own themes ("Shrek") are its alone, so they're added on its own copy.
      const ownFound = f.themes.filter(t => mine.includes(t));
      const next = {
        training_type: r.training_type === null ? null : JSON.stringify(union(parse(r.training_type), f.types)),
        equipment: r.equipment === null ? null : JSON.stringify(withEquipment(parse(r.equipment), f.equipment)),
        themes: r.themes !== null
          ? JSON.stringify(union(parse(r.themes), f.themes))
          : ownFound.length ? JSON.stringify(union(union(parse(r.shared_themes), f.themes), ownFound)) : null,
      };
      if (next.training_type === r.training_type && next.equipment === r.equipment && next.themes === r.themes) continue;
      db.prepare('UPDATE profile_videos SET training_type = ?, equipment = ?, themes = ? WHERE profile_id = ? AND video_id = ?')
        .run(next.training_type, next.equipment, next.themes, r.profile_id, r.video_id);
      own += 1;
    }
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(FLAG, String(AUTOTAG_RULES_VERSION));
  })();
  return { shared, own };
}
