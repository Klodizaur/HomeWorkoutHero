/**
 * Take it easy: a few lighter days without losing your place.
 *
 * Your main plan (and the extra one, if you like) is paused for the chosen days
 * with an "easy" freeze, so it picks up exactly where it stopped — frozen days
 * pause a plan's rhythm. Those days are filled from a lighter plan: a hidden
 * copy of just the part of it that fits, running in its own "break" slot, so
 * ticking it off never touches the original plan's progress and it never shows
 * up in your list of plans. Or nothing: "just rest" is the freeze alone.
 *
 * Its paused days are plan_freezes rows with is_break = 1, the reason being why
 * (easy, unwell, period). The break copy is a plan row with is_active = 3 and is_break = 1. It leaves
 * the schedule by itself the day after break_until; its rows stay so the log
 * and the calendar's past days keep their names.
 */
import { nanoid } from 'nanoid';
import db from './db.js';

export const ACTIVE_BREAK = 3;
export const MAX_EASY_DAYS = 14;
export const EASY_REASON = 'easy';
/** Why the days are paused: just a break, or feeling unwell, or a period. Shown on the calendar. */
export const BREAK_REASONS = ['easy', 'unwell', 'period'] as const;
export type BreakReason = typeof BREAK_REASONS[number];
export const isBreakReason = (v: unknown): v is BreakReason => typeof v === 'string' && (BREAK_REASONS as readonly string[]).includes(v);

/** YYYY-MM-DD, `n` days after `date`, in calendar days (no timezone involved). */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** A plan's own rhythm, or the profile's when it has none: 0/1 per day, at least one workout day. */
export function rhythmOf(raw: string | null, fallback: number[]): number[] {
  try {
    const parsed = JSON.parse(raw || 'null');
    if (Array.isArray(parsed) && parsed.some(Boolean)) return parsed.map(v => (v ? 1 : 0));
  } catch { /* fall through */ }
  return fallback.some(Boolean) ? fallback : [1];
}

/** How many of a plan's workout days land in the first `days` days of its rhythm. */
export function workoutDaysIn(days: number, rhythm: number[]): number {
  let count = 0;
  for (let i = 0; i < days; i++) if (rhythm[i % rhythm.length]) count++;
  return count;
}

export class EasyError extends Error {
  constructor(readonly code: string, readonly status = 400) { super(code); }
}

/** The break running for this profile (or starting later), if any. */
export function activeBreak(profileId: string): { id: string; name: string; start_date: string; break_until: string } | undefined {
  return db.prepare(
    'SELECT id, name, start_date, break_until FROM workout_plans WHERE profile_id = ? AND is_active = ? LIMIT 1'
  ).get(profileId, ACTIVE_BREAK) as any;
}

/** Retire breaks whose last day has passed: they leave the schedule, their rows stay. */
export function expireBreaks(profileId: string, today: string): void {
  db.prepare('UPDATE workout_plans SET is_active = 0 WHERE profile_id = ? AND is_active = ? AND break_until < ?')
    .run(profileId, ACTIVE_BREAK, today);
}

export interface StartEasy {
  profileId: string;
  today: string;
  startDate?: string;
  days: number;
  /** The lighter plan to take days from; null to just rest. */
  planId: string | null;
  pauseExtra: boolean;
  /** Why: shown on the paused days. Defaults to just taking it easy. */
  reason?: BreakReason;
  /** The profile's own rhythm, for plans that don't have one. */
  profileRhythm: number[];
}

/**
 * Start a break. Pauses the main plan (and the extra one when asked) for the
 * days, and fills them from the chosen plan. Returns the dates, the break
 * plan's id (null when just resting) and the day the main plan resumes.
 */
export function startTakeItEasy(input: StartEasy): { dates: string[]; breakPlanId: string | null; resumes: string } {
  const { profileId, today } = input;
  expireBreaks(profileId, today);
  const start = input.startDate && /^\d{4}-\d{2}-\d{2}$/.test(input.startDate) && input.startDate >= today ? input.startDate : today;
  const days = Math.min(Math.max(Math.round(Number(input.days) || 0), 1), MAX_EASY_DAYS);

  const main = db.prepare('SELECT id FROM workout_plans WHERE profile_id = ? AND is_active = 1').get(profileId) as { id: string } | undefined;
  if (!main) throw new EasyError('no_main_plan');
  if (activeBreak(profileId)) throw new EasyError('already_easy', 409);

  let source: any = null;
  if (input.planId) {
    source = db.prepare('SELECT * FROM workout_plans WHERE id = ? AND profile_id = ? AND COALESCE(is_break, 0) = 0').get(input.planId, profileId);
    if (!source) throw new EasyError('plan_not_found', 404);
    if (source.id === main.id) throw new EasyError('same_plan');
  }

  const dates = Array.from({ length: days }, (_, i) => addDays(start, i));
  const until = dates[dates.length - 1];
  const paused = [main.id];
  if (input.pauseExtra) {
    const extra = db.prepare('SELECT id FROM workout_plans WHERE profile_id = ? AND is_active = 2').get(profileId) as { id: string } | undefined;
    if (extra && extra.id !== source?.id) paused.push(extra.id);
  }

  let breakPlanId: string | null = null;
  db.transaction(() => {
    const freeze = db.prepare(`
      INSERT INTO plan_freezes (id, plan_id, date, reason, is_break) VALUES (?, ?, ?, ?, 1)
      ON CONFLICT(plan_id, date) DO UPDATE SET reason = excluded.reason, is_break = 1
    `);
    const reason = isBreakReason(input.reason) ? input.reason : EASY_REASON;
    for (const planId of paused) for (const date of dates) freeze.run(nanoid(), planId, date, reason);

    if (!source) return;
    // Only the part of the lighter plan that fits: its workout days within the
    // break, laid out on its own rhythm. A plan shorter than the break simply
    // ends, and the rest of the break is rest.
    const rhythm = rhythmOf(source.workout_pattern, input.profileRhythm);
    const wanted = workoutDaysIn(days, rhythm);
    const workouts = db.prepare(
      'SELECT name, video_ids, placeholder, placeholder_minutes, placeholder_kind, activity, activity_name, items FROM workouts WHERE plan_id = ? ORDER BY sequence_order ASC LIMIT ?'
    ).all(source.id, wanted) as any[];

    breakPlanId = nanoid();
    db.prepare(`
      INSERT INTO workout_plans
        (id, profile_id, name, is_active, start_date, category, description, background_image, background_blur,
         workout_pattern, is_break, break_until, break_source_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      breakPlanId, profileId, source.name, ACTIVE_BREAK, start, source.category ?? null, source.description ?? null,
      source.background_image ?? null, source.background_blur ?? 0, JSON.stringify(rhythm), until, source.id
    );
    const insert = db.prepare(
      'INSERT INTO workouts (id, plan_id, name, sequence_order, video_ids, placeholder, placeholder_minutes, placeholder_kind, activity, activity_name, items) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    workouts.forEach((w, i) => insert.run(nanoid(), breakPlanId, w.name, i, w.video_ids, w.placeholder ? 1 : 0, w.placeholder_minutes ?? null, w.placeholder_kind ?? null, w.activity ?? null, w.activity_name ?? null, w.items ?? null));
  })();

  return { dates, breakPlanId, resumes: addDays(until, 1) };
}

/**
 * Back to the plan early: today and the days after it stop being "easy" for
 * every plan of this profile, and the break plan leaves the schedule. Days
 * already taken easy stay as they were.
 */
export function endTakeItEasy(profileId: string, today: string): { ended: boolean } {
  let ended = false;
  db.transaction(() => {
    const removed = db.prepare(`
      DELETE FROM plan_freezes
      WHERE is_break = 1 AND date >= ? AND plan_id IN (SELECT id FROM workout_plans WHERE profile_id = ?)
    `).run(today, profileId).changes;
    const stopped = db.prepare(
      'UPDATE workout_plans SET is_active = 0, break_until = ? WHERE profile_id = ? AND is_active = ?'
    ).run(addDays(today, -1), profileId, ACTIVE_BREAK).changes;
    ended = removed > 0 || stopped > 0;
  })();
  return { ended };
}

/**
 * What the app shows about a break: the stretch of easy days on the main plan
 * that's running or coming up, and the plan filling it. Null when there's none.
 */
export function easyInfo(profileId: string, today: string): null | {
  start: string; until: string; days: number; day: number; resumes: string; planId: string | null; planName: string | null; reason: string;
} {
  const main = db.prepare('SELECT id FROM workout_plans WHERE profile_id = ? AND is_active = 1').get(profileId) as { id: string } | undefined;
  if (!main) return null;
  const rows = db.prepare('SELECT date, reason FROM plan_freezes WHERE plan_id = ? AND is_break = 1 ORDER BY date ASC').all(main.id) as { date: string; reason: string }[];
  const dates = rows.map(r => r.date);
  // Split into runs of consecutive days; the first that hasn't ended yet is the one.
  const runs: string[][] = [];
  for (const date of dates) {
    const last = runs[runs.length - 1];
    if (last && addDays(last[last.length - 1], 1) === date) last.push(date);
    else runs.push([date]);
  }
  const run = runs.find(r => r[r.length - 1] >= today);
  if (!run) return null;
  const start = run[0];
  const until = run[run.length - 1];
  const brk = activeBreak(profileId);
  const day = today < start ? 0 : Math.round((Date.parse(today) - Date.parse(start)) / 86400000) + 1;
  const reason = rows.find(r => r.date === start)?.reason ?? EASY_REASON;
  return { start, until, days: run.length, day, resumes: addDays(until, 1), planId: brk?.id ?? null, planName: brk?.name ?? null, reason };
}
