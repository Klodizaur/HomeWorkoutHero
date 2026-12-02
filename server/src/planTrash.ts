/**
 * Deleting plans, with a way back. A delete keeps a copy of exactly what it
 * removed (the plans, their days and the days' ticks) for a few minutes, so
 * Undo puts it all back with the same ids: progress, covers and all. After
 * that the copy is forgotten. Held in memory: a delete is undone right away
 * or not at all.
 */
import { nanoid } from 'nanoid';
import db from './db.js';

const KEEP_MS = 5 * 60_000;
type Rows = Record<string, unknown>[];
const trash = new Map<string, { profileId: string; at: number; plans: Rows; workouts: Rows; history: Rows }>();

function sweep() {
  const now = Date.now();
  for (const [token, entry] of trash) if (now - entry.at > KEEP_MS) trash.delete(token);
}

/** Delete these plans (only the profile's own). Returns how many, and the token that undoes it. */
export function deletePlans(profileId: string, ids: string[]): { deleted: number; undo: string | null } {
  sweep();
  const mine = ids.filter(id => db.prepare('SELECT 1 FROM workout_plans WHERE id = ? AND profile_id = ?').get(id, profileId));
  if (mine.length === 0) return { deleted: 0, undo: null };
  const marks = mine.map(() => '?').join(', ');
  const entry = {
    profileId,
    at: Date.now(),
    plans: db.prepare(`SELECT * FROM workout_plans WHERE id IN (${marks})`).all(...mine) as Rows,
    workouts: db.prepare(`SELECT * FROM workouts WHERE plan_id IN (${marks})`).all(...mine) as Rows,
    history: db.prepare(`SELECT * FROM history WHERE workout_id IN (SELECT id FROM workouts WHERE plan_id IN (${marks}))`).all(...mine) as Rows,
  };
  db.transaction(() => {
    db.prepare(`DELETE FROM history WHERE workout_id IN (SELECT id FROM workouts WHERE plan_id IN (${marks}))`).run(...mine);
    db.prepare(`DELETE FROM workouts WHERE plan_id IN (${marks})`).run(...mine);
    db.prepare(`DELETE FROM workout_plans WHERE id IN (${marks})`).run(...mine);
  })();
  const token = nanoid();
  trash.set(token, entry);
  return { deleted: mine.length, undo: token };
}

const insertRow = (table: string, row: Record<string, unknown>) => {
  const cols = Object.keys(row);
  db.prepare(`INSERT OR IGNORE INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map(c => row[c] as any));
};

/** Put back what a delete removed. Only the profile that deleted it can; null when it's too late. */
export function undoDelete(profileId: string, token: string): { restored: number } | null {
  sweep();
  const entry = trash.get(token);
  if (!entry || entry.profileId !== profileId) return null;
  db.transaction(() => {
    for (const row of entry.plans) {
      // Two plans can't hold the same slot: one that was running while another
      // has since been started comes back paused rather than pushing it out.
      const slot = Number(row.is_active);
      const taken = (slot === 1 || slot === 2)
        && db.prepare('SELECT 1 FROM workout_plans WHERE profile_id = ? AND is_active = ?').get(profileId, slot);
      insertRow('workout_plans', taken ? { ...row, is_active: 0 } : row);
    }
    for (const row of entry.workouts) insertRow('workouts', row);
    for (const row of entry.history) insertRow('history', row);
  })();
  trash.delete(token);
  return { restored: entry.plans.length };
}
