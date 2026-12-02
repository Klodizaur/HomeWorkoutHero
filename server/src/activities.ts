/**
 * Activities: what a plan's activity day is (swimming, a walk, a gym class),
 * so it gets its own icon and can be picked instead of typed. A handful are
 * built in; each profile adds its own, like custom tags. A day stores one key:
 * a built-in name ("swimming") or a custom activity's id ("a_…"), always one
 * of the plan owner's. The day's text stays the day's own words.
 */
import { nanoid } from 'nanoid';
import db from './db.js';

/** Built-in activities, by key. The client has their names and icons. */
export const BUILTIN_ACTIVITIES = [
  'swimming', 'walking', 'running', 'cycling', 'hiking', 'skiing',
  'gym', 'dance', 'yoga', 'team_sports', 'rowing', 'outdoors',
] as const;

/** Icons a custom activity can wear (lucide names the client knows). */
export const ACTIVITY_ICONS = [
  'activity', 'waves', 'footprints', 'route', 'bike', 'mountain', 'mountain-snow', 'dumbbell',
  'music', 'person-standing', 'volleyball', 'sailboat', 'tree-pine', 'flower-2', 'heart-pulse',
  'timer', 'goal', 'trophy', 'swords', 'sun', 'tent', 'dog', 'zap', 'flame', 'wind', 'sprout', 'baby', 'hand-heart',
] as const;

const MAX_LABEL = 40;
const MAX_CUSTOM = 100;

db.exec(`
  CREATE TABLE IF NOT EXISTS custom_activities (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    icon TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);
{
  const cols = db.pragma("table_info('workouts')") as any[];
  if (!cols.some((c: any) => c.name === 'activity')) db.exec('ALTER TABLE workouts ADD COLUMN activity TEXT');
  // An activity alongside a day's videos ("Swimming" + a stretch video): its
  // text. Its minutes and key reuse placeholder_minutes and activity.
  if (!cols.some((c: any) => c.name === 'activity_name')) db.exec('ALTER TABLE workouts ADD COLUMN activity_name TEXT');
  // A day's items in order: videos, activities, placeholders (see dayItems.ts).
  if (!cols.some((c: any) => c.name === 'items')) db.exec('ALTER TABLE workouts ADD COLUMN items TEXT');
}

// Custom activities used to be shared by every profile on an install. Each
// profile now has its own. Whoever's plans already use one keeps it (the
// oldest profile, when nobody does yet); everyone else gets their own copy,
// and their plans' days point at that copy. Ids are unique strings, so
// swapping them inside a day's items JSON is a plain text replace.
if (!(db.pragma("table_info('custom_activities')") as any[]).some((c: any) => c.name === 'profile_id')) {
  db.transaction(() => {
    db.exec('ALTER TABLE custom_activities ADD COLUMN profile_id TEXT');
    const profiles = (db.prepare('SELECT id FROM profiles ORDER BY created_at ASC, rowid ASC').all() as { id: string }[]).map(p => p.id);
    const rows = db.prepare('SELECT id, label, icon, created_at FROM custom_activities').all() as { id: string; label: string; icon: string; created_at: string }[];
    const uses = db.prepare(`
      SELECT DISTINCT p.profile_id AS id FROM workouts w JOIN workout_plans p ON p.id = w.plan_id
      WHERE w.activity = ? OR instr(COALESCE(w.items, ''), ?) > 0
    `);
    const setOwner = db.prepare('UPDATE custom_activities SET profile_id = ? WHERE id = ?');
    const copy = db.prepare('INSERT INTO custom_activities (id, profile_id, label, icon, created_at) VALUES (?, ?, ?, ?, ?)');
    const repoint = db.prepare(`
      UPDATE workouts SET
        activity = CASE WHEN activity = ? THEN ? ELSE activity END,
        items = CASE WHEN items IS NULL THEN NULL ELSE replace(items, ?, ?) END
      WHERE plan_id IN (SELECT id FROM workout_plans WHERE profile_id = ?)
    `);
    for (const row of rows) {
      const users = (uses.all(row.id, `"${row.id}"`) as { id: string }[]).map(u => u.id);
      const owner = profiles.find(id => users.includes(id)) ?? profiles[0];
      if (!owner) continue;
      setOwner.run(owner, row.id);
      for (const profileId of profiles) {
        if (profileId === owner) continue;
        const id = `a_${nanoid(10)}`;
        copy.run(id, profileId, row.label, row.icon, row.created_at);
        repoint.run(row.id, id, `"${row.id}"`, `"${id}"`, profileId);
      }
    }
  })();
}

/**
 * The tick for a day's activity alongside its videos, stored in history (and
 * the log) where a video's id would go. Never a real video id.
 */
export const ACTIVITY_PART = '__activity__';


export interface CustomActivity { id: string; label: string; icon: string }

export class ActivityError extends Error {
  constructor(readonly code: string) { super(code); }
}

const fold = (s: string) => s.replace(/\s+/g, ' ').trim().toLocaleLowerCase();
export const isIcon = (v: unknown): v is string => typeof v === 'string' && (ACTIVITY_ICONS as readonly string[]).includes(v);

export function listCustomActivities(profileId: string): CustomActivity[] {
  return db.prepare('SELECT id, label, icon FROM custom_activities WHERE profile_id = ? ORDER BY created_at ASC, rowid ASC').all(profileId) as CustomActivity[];
}

/** Add one to this profile's (or find the one already called that). Returns it. */
export function addCustomActivity(profileId: string, label: unknown, icon: unknown): CustomActivity {
  const clean = typeof label === 'string' ? label.replace(/\s+/g, ' ').trim() : '';
  if (!clean) throw new ActivityError('empty');
  if (clean.length > MAX_LABEL) throw new ActivityError('too_long');
  const mine = listCustomActivities(profileId);
  const existing = mine.find(a => fold(a.label) === fold(clean));
  if (existing) return existing;
  if (mine.length >= MAX_CUSTOM) throw new ActivityError('too_many');
  const made = { id: `a_${nanoid(10)}`, label: clean, icon: isIcon(icon) ? icon : 'activity' };
  db.prepare('INSERT INTO custom_activities (id, profile_id, label, icon) VALUES (?, ?, ?, ?)').run(made.id, profileId, made.label, made.icon);
  return made;
}

export function updateCustomActivity(profileId: string, id: string, patch: { label?: unknown; icon?: unknown }): CustomActivity {
  const row = db.prepare('SELECT id, label, icon FROM custom_activities WHERE id = ? AND profile_id = ?').get(id, profileId) as CustomActivity | undefined;
  if (!row) throw new ActivityError('not_found');
  const label = typeof patch.label === 'string' && patch.label.trim() ? patch.label.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL) : row.label;
  const icon = isIcon(patch.icon) ? patch.icon : row.icon;
  db.prepare('UPDATE custom_activities SET label = ?, icon = ? WHERE id = ?').run(label, icon, id);
  return { id, label, icon };
}

/**
 * Remove one of this profile's; its days (only this profile's plans can have
 * it) keep their text and become a plain activity.
 */
export function removeCustomActivity(profileId: string, id: string): void {
  db.transaction(() => {
    const gone = db.prepare('DELETE FROM custom_activities WHERE id = ? AND profile_id = ?').run(id, profileId).changes;
    if (!gone) throw new ActivityError('not_found');
    db.prepare('UPDATE workouts SET activity = NULL WHERE activity = ? AND plan_id IN (SELECT id FROM workout_plans WHERE profile_id = ?)').run(id, profileId);
  })();
}

/** A day's activity key, if it's a real one: built in, or one of this profile's custom activities. */
export function parseActivity(raw: unknown, profileId: string): string | null {
  if (typeof raw !== 'string' || !raw) return null;
  if ((BUILTIN_ACTIVITIES as readonly string[]).includes(raw)) return raw;
  if (/^a_[A-Za-z0-9_-]{4,40}$/.test(raw) && db.prepare('SELECT 1 FROM custom_activities WHERE id = ? AND profile_id = ?').get(raw, profileId)) return raw;
  return null;
}

/**
 * The same activity for another profile: a built-in key as it is, a custom one
 * by its name in their own list (added if they haven't got it). For a plan
 * copied across profiles.
 */
export function activityFor(key: string | null, profileId: string): string | null {
  if (!key) return null;
  if ((BUILTIN_ACTIVITIES as readonly string[]).includes(key)) return key;
  const row = db.prepare('SELECT profile_id, label, icon FROM custom_activities WHERE id = ?').get(key) as { profile_id: string; label: string; icon: string } | undefined;
  if (!row) return null;
  if (row.profile_id === profileId) return key;
  try { return addCustomActivity(profileId, row.label, row.icon).id; } catch { return null; }
}

/** A day's items JSON with each activity swapped for the profile's own (see activityFor). */
export function itemsForProfile(items: string | null, profileId: string): string | null {
  if (!items) return items;
  try {
    const list = JSON.parse(items);
    if (!Array.isArray(list)) return items;
    return JSON.stringify(list.map(it => (it && it.type === 'activity' && it.activity ? { ...it, activity: activityFor(it.activity, profileId) } : it)));
  } catch {
    return items;
  }
}

/** What a plan file says about a day's activity: a built-in key, or a custom one by name and icon. */
export function activityForFile(key: string | null): { activity?: string; activityLabel?: string; activityIcon?: string } {
  if (!key) return {};
  if ((BUILTIN_ACTIVITIES as readonly string[]).includes(key)) return { activity: key };
  const row = db.prepare('SELECT label, icon FROM custom_activities WHERE id = ?').get(key) as { label: string; icon: string } | undefined;
  return row ? { activity: 'custom', activityLabel: row.label, activityIcon: row.icon } : {};
}

/** Back from a plan file: a built-in key, or the importer's custom activity of that name (added if new). */
export function activityFromFile(w: { activity?: unknown; activityLabel?: unknown; activityIcon?: unknown }, profileId: string): string | null {
  if (typeof w.activity !== 'string') return null;
  if ((BUILTIN_ACTIVITIES as readonly string[]).includes(w.activity)) return w.activity;
  if (w.activity === 'custom') {
    try { return addCustomActivity(profileId, w.activityLabel, w.activityIcon).id; } catch { return null; }
  }
  return null;
}
