/**
 * Tags whose meaning moved. "Treadmill" used to be a workout type as well as a
 * piece of equipment; it's equipment only now, and what you do on it is a run
 * (or a walk). Every video, every profile's own tags and the workout log are
 * converted on start: Treadmill comes off the workout types, the treadmill goes
 * on the equipment, and Running (with Cardio) joins unless it's a walk.
 * Idempotent: rows without the old tag are never touched.
 */
import db from './db.js';

const RETIRED = 'Treadmill';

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

/** The converted lists for one row, or null when it had no old tag. */
export function convertTreadmill(types: string[], equipment: string[]): { types: string[]; equipment: string[] } | null {
  if (!types.includes(RETIRED)) return null;
  const nextTypes = types.filter(t => t !== RETIRED);
  if (!nextTypes.includes('Walking') && !nextTypes.includes('Running')) nextTypes.push('Running');
  if (!nextTypes.includes('Cardio')) nextTypes.push('Cardio');
  const nextEquipment = [...equipment.filter(e => e !== 'no_equipment')];
  if (!nextEquipment.includes('treadmill')) nextEquipment.push('treadmill');
  return { types: nextTypes, equipment: nextEquipment };
}

export function migrateRetiredTags(): number {
  let changed = 0;
  db.transaction(() => {
    // The shared rows, and the workout log (which keeps a copy of each workout's tags).
    for (const table of ['videos', 'workout_log']) {
      const rows = db.prepare(`SELECT rowid AS rid, training_type, equipment FROM ${table} WHERE training_type LIKE '%"${RETIRED}"%'`).all() as { rid: number; training_type: string; equipment: string | null }[];
      const update = db.prepare(`UPDATE ${table} SET training_type = ?, equipment = ? WHERE rowid = ?`);
      for (const row of rows) {
        const next = convertTreadmill(parse(row.training_type), parse(row.equipment));
        if (!next) continue;
        update.run(JSON.stringify(next.types), JSON.stringify(next.equipment), row.rid);
        changed += 1;
      }
    }
    // Each profile's own tags: its equipment may still be "as the video comes" (NULL).
    const own = db.prepare(`
      SELECT pv.profile_id, pv.video_id, pv.training_type, COALESCE(pv.equipment, v.equipment) AS equipment
      FROM profile_videos pv JOIN videos v ON v.id = pv.video_id
      WHERE pv.training_type LIKE '%"${RETIRED}"%'
    `).all() as { profile_id: string; video_id: string; training_type: string; equipment: string | null }[];
    const updateOwn = db.prepare('UPDATE profile_videos SET training_type = ?, equipment = ? WHERE profile_id = ? AND video_id = ?');
    for (const row of own) {
      const next = convertTreadmill(parse(row.training_type), parse(row.equipment));
      if (!next) continue;
      updateOwn.run(JSON.stringify(next.types), JSON.stringify(next.equipment), row.profile_id, row.video_id);
      changed += 1;
    }
  })();
  return changed;
}
