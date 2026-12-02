import { FastifyInstance } from 'fastify';
import { parseMinutes } from '../minutes.js';
import { kindOf, parsePlaceholderKind } from '../placeholderKind.js';
import db, { DATA_DIR } from '../db.js';
import { nanoid } from 'nanoid';
import { parse } from 'csv-parse/sync';
import path from 'path';
import fs from 'fs';

const planBackgroundsDir = path.join(DATA_DIR, 'plan-backgrounds');
if (!fs.existsSync(planBackgroundsDir)) {
  fs.mkdirSync(planBackgroundsDir, { recursive: true });
}

const DAY_NAMES = new Set([
  'mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'
]);

import { matchVideo, rematchPlanWorkouts, rematchAllPlans } from '../matcher.js';
import { analyzeImport, exportPlans, importPlans, validateExportFile } from '../planTransfer.js';
import { appVersion } from '../version.js';
import { ownsPlan, profileHook, PROFILE_VIDEOS } from '../profiles.js';
import { copyPlanTo } from '../planCopy.js';
import { isPlanComplete, startNewRun } from '../planRuns.js';
import { backfillYoutubeThumbnails } from './external.js';
import { endTakeItEasy } from '../takeItEasy.js';
import { parseActivity } from '../activities.js';
import { fillChannelsWithin } from '../channels.js';
import { deletePlans, undoDelete } from '../planTrash.js';
import { cleanItems, dayItems, itemColumns } from '../dayItems.js';

function isSkip(cell: string): boolean {
  const t = cell.trim();
  if (!t) return true;
  if (/^[-–—\s]+$/.test(t)) return true;
  return false;
}

function isStructural(cell: string): boolean {
  const t = cell.trim().toLowerCase();
  if (!t || isSkip(cell)) return true;
  if (/^(week|day|workout|date|program)\s*\d*$/i.test(t)) return true;
  if (DAY_NAMES.has(t)) return true;
  return false;
}

function isWeekHeader(row: string[]): boolean {
  return /^week\s*\d+/i.test(row[0]?.trim() || '');
}

function isDayHeaderRow(row: string[]): boolean {
  return row.some(c => DAY_NAMES.has(c.trim().toLowerCase()));
}

interface Session { name: string; videoNames: string[]; }

// A plan's category is either a preset key the client translates, or a custom
// label typed by the user. Empty/blank clears it. Capped so a stray paste can't
// blow out the Plans page headings.
function normalizeCategory(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed ? trimmed.slice(0, 60) : null;
}

// Two plans can be active at once, each in its own slot: the main plan and an
// optional extra plan running alongside it. The slot is stored in `is_active`
// (0 = inactive), so every existing "WHERE is_active = 1" still means "the main
// plan". At most one plan occupies a slot at a time.
const ACTIVE_NONE = 0;
const ACTIVE_MAIN = 1;
const ACTIVE_EXTRA = 2;

type Slot = 'main' | 'extra';
const FLAG_BY_SLOT: Record<Slot, number> = { main: ACTIVE_MAIN, extra: ACTIVE_EXTRA };

function parseSlot(raw: unknown): Slot {
  return raw === 'extra' ? 'extra' : 'main';
}

function parseJsonArray(raw: string | null): string[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// A plan's own note. Blank clears it; capped so a pasted essay can't blow out
// the plan card it's rendered on.
function normalizeDescription(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed ? trimmed.slice(0, 1000) : null;
}

/**
 * A plan's own workout/rest rhythm: an array of 0/1, one entry per day of the
 * repeating cycle. Returned as JSON for storage, or null to fall back to the
 * global pattern in Settings.
 *
 * A pattern of all rest days would generate a schedule that never places a
 * workout — an infinite loop in the schedule builder — so it is rejected here
 * rather than stored.
 */
// Up to 12 weeks, so a plan can have a week-by-week rhythm (the plan builder's
// longest option); a plain repeating cycle is kept to 28 days in the client.
const MAX_PATTERN_DAYS = 84;

function normalizePattern(raw: unknown): string | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const days = raw.slice(0, MAX_PATTERN_DAYS).map(value => (value ? 1 : 0));
  if (!days.some(day => day === 1)) return null;
  return JSON.stringify(days);
}

function detectFormat(records: string[][]): 'column' | 'row' {
  for (const row of records) {
    if (isWeekHeader(row) && isDayHeaderRow(row)) return 'column';
    if (!isWeekHeader(row) && isDayHeaderRow(row)) return 'column';
  }
  return 'row';
}

function parseColumnFormat(records: string[][]): Session[] {
  const sessions: Session[] = [];
  let i = 0;
  while (i < records.length) {
    const row = records[i];
    if (!isWeekHeader(row)) { i++; continue; }
    let dataCols: number[] = [];
    let dataStartRow: number;
    if (isDayHeaderRow(row)) {
      for (let c = 1; c < row.length; c++) {
        if (DAY_NAMES.has((row[c] || '').trim().toLowerCase())) dataCols.push(c);
      }
      dataStartRow = i + 1;
    } else {
      const nextRow = records[i + 1];
      if (!nextRow || !isDayHeaderRow(nextRow)) { i++; continue; }
      for (let c = 0; c < nextRow.length; c++) {
        if (DAY_NAMES.has((nextRow[c] || '').trim().toLowerCase())) dataCols.push(c);
      }
      dataStartRow = i + 2;
    }
    i = dataStartRow;
    const section: string[][] = [];
    while (i < records.length && !isWeekHeader(records[i])) {
      section.push(records[i]);
      i++;
    }
    for (const col of dataCols) {
      const videoNames: string[] = [];
      for (const sRow of section) {
        const cell = (sRow[col] || '').trim();
        if (!isSkip(cell) && !isStructural(cell)) videoNames.push(cell);
      }
      if (videoNames.length > 0) sessions.push({ name: videoNames.join('\n'), videoNames });
    }
  }
  return sessions;
}

function parseRowFormat(records: string[][]): Session[] {
  const sessions: Session[] = [];
  for (let r = 0; r < records.length; r++) {
    const row = records[r];
    if (!row || row.length === 0) continue;
    if (row.length === 1) {
      const cell = (row[0] || '').trim();
      if (cell && !isSkip(cell) && !isStructural(cell)) sessions.push({ name: cell, videoNames: [cell] });
      continue;
    }
    for (let c = 1; c < row.length; c++) {
      const cell = (row[c] || '').trim();
      if (!cell || isSkip(cell) || isStructural(cell)) continue;
      sessions.push({ name: cell, videoNames: [cell] });
    }
  }
  return sessions;
}

/** A day as the plan builder sends it: videos, or a placeholder's text. */
interface BuilderDayInput { name: string; videoIds: string[]; workoutId?: string; placeholder?: boolean; minutes?: number | null; kind?: string | null; activity?: string | null; activityName?: string | null; items?: unknown }

const MAX_PLACEHOLDER_TEXT = 200;

/**
 * The days worth saving: those with videos, and placeholder days with text
 * (a day to fill in later). A placeholder carries no videos; its text is its name.
 */
function keptDays(raw: unknown, profileId: string): BuilderDayInput[] {
  const activity = (v: unknown) => parseActivity(v, profileId);
  if (!Array.isArray(raw)) return [];
  const out: BuilderDayInput[] = [];
  for (const day of raw as BuilderDayInput[]) {
    // The builder sends a day as its items in order (videos, activities, placeholders).
    if (day && Array.isArray(day.items)) {
      const items = cleanItems(day.items, parseMinutes, activity);
      if (items.length === 0) continue;
      const cols = itemColumns(items, typeof day.name === 'string' ? day.name : '');
      out.push({
        name: cols.name, videoIds: cols.videoIds, workoutId: day.workoutId, placeholder: Boolean(cols.placeholder),
        minutes: cols.minutes, kind: cols.kind, activity: cols.activity, activityName: null, items: cols.items,
      });
      continue;
    }
    if (!day || !Array.isArray(day.videoIds)) continue;
    if (day.placeholder) {
      const text = typeof day.name === 'string' ? day.name.trim().slice(0, MAX_PLACEHOLDER_TEXT) : '';
      if (text) {
        const kind = parsePlaceholderKind(day.kind);
        // Which activity it is (swimming…), for activity days only.
        out.push({ name: text, videoIds: [], workoutId: day.workoutId, placeholder: true, minutes: parseMinutes(day.minutes), kind, activity: kind === 'activity' ? activity(day.activity) : null });
      }
    } else if (day.videoIds.length > 0) {
      // An activity can sit alongside the videos ("Swimming" + a stretch video).
      const activityName = typeof day.activityName === 'string' ? day.activityName.trim().slice(0, MAX_PLACEHOLDER_TEXT) : '';
      out.push(activityName
        ? { ...day, placeholder: false, kind: null, activityName, minutes: parseMinutes(day.minutes), activity: activity(day.activity) }
        : { ...day, placeholder: false, minutes: null, kind: null, activity: null, activityName: null });
    }
  }
  return out;
}

export default async function (fastify: FastifyInstance) {
  // Every plan belongs to a profile. Any route naming a plan (`:id`) answers
  // "not found" for someone else's — checked once here rather than in each
  // handler, so no route can forget.
  fastify.addHook('preHandler', profileHook);
  fastify.addHook('preHandler', async (request, reply) => {
    const id = (request.params as { id?: string } | undefined)?.id;
    if (id && !ownsPlan(request.profileId, id)) {
      reply.code(404).send({ error: 'Plan not found' });
      return reply;
    }
  });

  fastify.post('/upload', async (request, reply) => {
    const profileId = request.profileId;
    const data = await request.file();
    if (!data) return reply.code(400).send({ error: 'No file uploaded' });

    const fileContent = await data.toBuffer();
    // A plan file (JSON) isn't a spreadsheet: reading it as one makes a broken plan.
    if (/\.json$/i.test(data.filename) || /^\s*[{[]/.test(fileContent.subarray(0, 64).toString('utf8'))) {
      return reply.code(400).send({ error: 'This is a plan file: use Import from JSON', code: 'plan_file' });
    }
    const isTsv = data.filename.endsWith('.tsv');

    let records: string[][];
    try {
      records = parse(fileContent, {
        delimiter: isTsv ? '\t' : ',',
        skip_empty_lines: false, // preserve rows to keep column alignment
        relax_column_count: true,
        relax_quotes: true,
      });
    } catch (err) {
      return reply.code(400).send({ error: 'Failed to parse file' });
    }

    const format = detectFormat(records);
    const sessions = format === 'column'
      ? parseColumnFormat(records)
      : parseRowFormat(records);

    if (!sessions.length) {
      return reply.code(400).send({ error: 'No valid workouts found in file' });
    }

    const planId = nanoid();
    const planName = data.filename.replace(/\.[^/.]+$/, '');

    const startDate = new Date().toISOString().split('T')[0];
    // An upload takes over the main slot only; a plan in the extra slot stays active.
    db.prepare('UPDATE workout_plans SET is_active = 0 WHERE is_active = ? AND profile_id = ?').run(ACTIVE_MAIN, profileId);
    db.prepare('INSERT INTO workout_plans (id, profile_id, name, is_active, start_date) VALUES (?, ?, ?, ?, ?)').run(planId, profileId, planName, ACTIVE_MAIN, startDate);

    const videos = db.prepare(`SELECT id, filename FROM ${PROFILE_VIDEOS} AS videos`).all(profileId) as { id: string; filename: string }[];

    const insertStmt = db.prepare(
      'INSERT INTO workouts (id, plan_id, name, sequence_order, video_ids) VALUES (?, ?, ?, ?, ?)'
    );

    db.transaction((ss: Session[]) => {
      ss.forEach((session, index) => {
        const videoIds: string[] = [];
        for (const vname of session.videoNames) {
          const vid = matchVideo(vname, videos);
          if (vid && !videoIds.includes(vid)) videoIds.push(vid);
        }
        insertStmt.run(nanoid(), planId, session.name, index, JSON.stringify(videoIds));
      });
    })(sessions);

    return reply.send({
      success: true,
      planId,
      format,
      workoutCount: sessions.length
    });
  });

  fastify.post('/create', async (request, reply) => {
    const body = request.body as { name?: string; startDate?: string; category?: string; description?: string; workoutPattern?: number[]; days?: BuilderDayInput[] };
    const days = keptDays(body.days, request.profileId!);
    if (!days.length) {
      return reply.code(400).send({ error: 'No workouts provided' });
    }

    const planId = nanoid();
    const planName = body.name?.trim() || `Custom Plan ${new Date().toISOString().split('T')[0]}`;
    const startDate = body.startDate || new Date().toISOString().split('T')[0];
    const category = normalizeCategory(body.category);
    const description = normalizeDescription(body.description);
    const pattern = normalizePattern(body.workoutPattern);

    db.transaction(() => {
      db.prepare(
        'INSERT INTO workout_plans (id, profile_id, name, is_active, start_date, category, description, workout_pattern) VALUES (?, ?, ?, 0, ?, ?, ?, ?)'
      ).run(planId, request.profileId, planName, startDate, category, description, pattern);
      const insertStmt = db.prepare(
        'INSERT INTO workouts (id, plan_id, name, sequence_order, video_ids, placeholder, placeholder_minutes, placeholder_kind, activity, activity_name, items) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      days.forEach((day, index) => {
        insertStmt.run(nanoid(), planId, day.name || `Day ${index + 1}`, index, JSON.stringify(day.videoIds), day.placeholder ? 1 : 0, day.minutes ?? null, day.kind ?? null, day.activity ?? null, day.activityName ?? null, (day.items as string | undefined) ?? null);
      });
    })();

    return reply.send({ success: true, planId, workoutCount: days.length });
  });

  fastify.put('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { name?: string; startDate?: string; category?: string; description?: string; workoutPattern?: number[]; days?: BuilderDayInput[] };
    const days = keptDays(body.days, request.profileId!);
    if (!days.length) {
      return reply.code(400).send({ error: 'No workouts provided' });
    }

    const planName = body.name?.trim() || `Custom Plan ${new Date().toISOString().split('T')[0]}`;
    const startDate = body.startDate || new Date().toISOString().split('T')[0];
    const category = normalizeCategory(body.category);
    const description = normalizeDescription(body.description);
    const pattern = normalizePattern(body.workoutPattern);

    db.transaction(() => {
      // Update plan name, start date, category, description and rhythm
      db.prepare(
        'UPDATE workout_plans SET name = ?, start_date = ?, category = ?, description = ?, workout_pattern = ? WHERE id = ?'
      ).run(planName, startDate, category, description, pattern, id);
      
      // Update days in place rather than deleting and rebuilding them.
      //
      // Completion ticks (`history`) hang off the workout row's id, so the old
      // delete-and-reinsert wiped every tick on every save — add one video to
      // an active plan and it forgot everything you'd done. Now a day the
      // builder loaded comes back with its `workoutId` and keeps its row.
      //
      // The rule is deliberately one line: anything you've already ticked
      // stays ticked; an edit only changes what's left to do.
      //   - A day that was finished stays finished, even if its videos change
      //     afterwards. You did that workout; editing the plan doesn't undo it.
      //     (What you actually watched is still in the workout log, which this
      //     never touches.)
      //   - A day in progress keeps the ticks on videos still in it; anything
      //     new starts unticked.
      //   - New days start unticked; days that are gone take their ticks.
      const existing = db.prepare(
        'SELECT id, video_ids FROM workouts WHERE plan_id = ?'
      ).all(id) as { id: string; video_ids: string | null }[];
      const existingById = new Map(existing.map(w => [w.id, w]));

      const marks = db.prepare(
        'SELECT workout_id, video_id FROM history WHERE workout_id IN (SELECT id FROM workouts WHERE plan_id = ?)'
      ).all(id) as { workout_id: string; video_id: string | null }[];
      const dayMarked = new Set(marks.filter(m => !m.video_id).map(m => m.workout_id));
      const videoMarked = new Set(marks.filter(m => m.video_id).map(m => `${m.workout_id}:${m.video_id}`));

      const parseIds = (raw: string | null): string[] => {
        try {
          const parsed = JSON.parse(raw || '[]');
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      };
      // Mirrors how the schedule decides a day is done (schedule.ts): a
      // whole-day mark, or every one of its videos ticked.
      const wasFinished = (w: { id: string; video_ids: string | null }) => {
        if (dayMarked.has(w.id)) return true;
        const ids = parseIds(w.video_ids);
        return ids.length > 0 && ids.every(v => videoMarked.has(`${w.id}:${v}`));
      };

      const updateWorkout = db.prepare(
        'UPDATE workouts SET name = ?, sequence_order = ?, video_ids = ?, placeholder = ?, placeholder_minutes = ?, placeholder_kind = ?, activity = ?, activity_name = ?, items = ? WHERE id = ?'
      );
      const insertWorkout = db.prepare(
        'INSERT INTO workouts (id, plan_id, name, sequence_order, video_ids, placeholder, placeholder_minutes, placeholder_kind, activity, activity_name, items) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      const addDayMark = db.prepare(
        'INSERT INTO history (id, workout_id, video_id) VALUES (?, ?, NULL)'
      );
      const dropVideoMark = db.prepare(
        'DELETE FROM history WHERE workout_id = ? AND video_id = ?'
      );

      const kept = new Set<string>();
      days.forEach((day, index) => {
        const name = day.name || `Day ${index + 1}`;
        const videoIds = JSON.stringify(day.videoIds);
        const previous = day.workoutId ? existingById.get(day.workoutId) : undefined;

        // A fresh day, or an id that isn't this plan's (or was already used by
        // an earlier day in this save): a new row with no progress.
        if (!previous || kept.has(previous.id)) {
          insertWorkout.run(nanoid(), id, name, index, videoIds, day.placeholder ? 1 : 0, day.minutes ?? null, day.kind ?? null, day.activity ?? null, day.activityName ?? null, (day.items as string | undefined) ?? null);
          return;
        }

        kept.add(previous.id);

        // Finished before the edit, and the new contents wouldn't read as
        // finished on their own (a video was swapped or added): pin it with a
        // whole-day mark so it stays done.
        // An activity or placeholder added to a finished day is new, and open;
        // only a change to its videos needs the pin.
        const videosStillTicked = day.videoIds.length > 0 && day.videoIds.every(v => videoMarked.has(`${previous.id}:${v}`));
        if (wasFinished(previous) && !dayMarked.has(previous.id) && !(day.items && videosStillTicked)) {
          addDayMark.run(nanoid(), previous.id);
        }

        // Ticks on videos no longer in this day would otherwise linger and
        // silently reappear if that video were ever added back.
        const stillThere = new Set(day.videoIds);
        for (const v of parseIds(previous.video_ids)) {
          if (!stillThere.has(v) && videoMarked.has(`${previous.id}:${v}`)) {
            dropVideoMark.run(previous.id, v);
          }
        }

        updateWorkout.run(name, index, videoIds, day.placeholder ? 1 : 0, day.minutes ?? null, day.kind ?? null, day.activity ?? null, day.activityName ?? null, (day.items as string | undefined) ?? null, previous.id);
      });

      // Days that didn't come back were removed in the builder. Their ticks go
      // with them (history references workouts, so it has to be first).
      const removed = existing.filter(w => !kept.has(w.id)).map(w => w.id);
      const deleteHistory = db.prepare('DELETE FROM history WHERE workout_id = ?');
      const deleteWorkout = db.prepare('DELETE FROM workouts WHERE id = ?');
      for (const workoutId of removed) {
        deleteHistory.run(workoutId);
        deleteWorkout.run(workoutId);
      }
    })();

    return reply.send({ success: true, planId: id, workoutCount: days.length });
  });

  fastify.get('/active', async (request, reply) => {
    // Main slot first, then the extra plan when one is active.
    const plans = db.prepare(
      'SELECT * FROM workout_plans WHERE is_active IN (?, ?) AND profile_id = ? ORDER BY is_active ASC'
    ).all(ACTIVE_MAIN, ACTIVE_EXTRA, request.profileId) as any[];
    const withWorkouts = plans.map(plan => ({
      slot: plan.is_active === ACTIVE_EXTRA ? 'extra' : 'main',
      plan,
      workouts: db.prepare(
        'SELECT id, name, sequence_order, video_ids, placeholder, placeholder_minutes, placeholder_kind, activity, activity_name, items FROM workouts WHERE plan_id = ? ORDER BY sequence_order ASC'
      ).all(plan.id),
    }));
    const main = withWorkouts.find(entry => entry.slot === 'main') || null;
    return reply.send({
      activePlans: withWorkouts,
      // Single-plan fields, mirroring the main slot.
      activePlan: main?.plan ?? null,
      workouts: main?.workouts ?? [],
    });
  });

  fastify.get('/', async (request, reply) => {
    // Active plans first (main, then extra), then newest uploads. Each plan is
    // enriched with its workout count and the union of equipment tags across its videos.
    const plans = db.prepare(`
      SELECT * FROM workout_plans WHERE profile_id = ? AND COALESCE(is_break, 0) = 0
      ORDER BY (CASE is_active WHEN ${ACTIVE_MAIN} THEN 0 WHEN ${ACTIVE_EXTRA} THEN 1 ELSE 2 END), uploaded_at DESC
    `).all(request.profileId) as any[];
    const workouts = db.prepare(
      'SELECT plan_id, video_ids FROM workouts WHERE plan_id IN (SELECT id FROM workout_plans WHERE profile_id = ?) ORDER BY plan_id, sequence_order'
    ).all(request.profileId) as { plan_id: string; video_ids: string | null }[];
    const videos = db.prepare('SELECT id, equipment, source, thumbnail_path FROM videos').all() as { id: string; equipment: string | null; source: string | null; thumbnail_path: string | null }[];
    const thumbByVideo = new Map(videos.filter(v => v.thumbnail_path).map(v => [v.id, v.thumbnail_path as string]));

    const equipmentByVideo = new Map<string, string[]>();
    for (const v of videos) {
      try {
        const parsed = JSON.parse(v.equipment || '[]');
        equipmentByVideo.set(v.id, Array.isArray(parsed) ? parsed : []);
      } catch {
        equipmentByVideo.set(v.id, []);
      }
    }

    // Videos with no file on disk. A plan containing any of these can't be done
    // offline, which the Plans page warns about on the card.
    const externalVideoIds = new Set(videos.filter(v => (v.source || 'local') !== 'local').map(v => v.id));

    // Times each plan has been finished, from the durable record.
    const finishes = new Map(
      (db.prepare('SELECT plan_id, COUNT(*) AS n FROM plan_completions WHERE plan_id IS NOT NULL AND profile_id = ? GROUP BY plan_id')
        .all(request.profileId) as { plan_id: string; n: number }[]).map(r => [r.plan_id, r.n])
    );

    const enriched = plans.map(plan => {
      const planWorkouts = workouts.filter(w => w.plan_id === plan.id);
      const equipmentSet = new Set<string>();
      // The plan's first few video pictures, in plan order: its cover as a
      // collage when it has no picture of its own.
      const thumbs: string[] = [];
      let hasExternal = false;
      for (const w of planWorkouts) {
        let videoIds: string[] = [];
        try {
          const parsed = JSON.parse(w.video_ids || '[]');
          if (Array.isArray(parsed)) videoIds = parsed;
        } catch {}
        for (const vid of videoIds) {
          for (const eq of equipmentByVideo.get(vid) || []) equipmentSet.add(eq);
          if (externalVideoIds.has(vid)) hasExternal = true;
          const thumb = thumbByVideo.get(vid);
          if (thumb && thumbs.length < 4 && !thumbs.includes(thumb)) thumbs.push(thumb);
        }
      }
      return {
        ...plan,
        workout_count: planWorkouts.length,
        equipment: Array.from(equipmentSet),
        has_external: hasExternal,
        completion_count: finishes.get(plan.id) || 0,
        preview_thumbs: thumbs,
      };
    });

    return reply.send(enriched);
  });

  fastify.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const plan = db.prepare('SELECT * FROM workout_plans WHERE id = ?').get(id) as any;
    if (!plan) {
      return reply.code(404).send({ error: 'Plan not found' });
    }
    const workouts = db.prepare(
      'SELECT id, name, sequence_order, video_ids, placeholder, placeholder_minutes, placeholder_kind, activity, activity_name, items FROM workouts WHERE plan_id = ? ORDER BY sequence_order ASC'
    ).all(id) as { id: string; name: string; sequence_order: number; video_ids: string | null; placeholder: number; placeholder_minutes: number | null; placeholder_kind: string | null; activity: string | null; activity_name: string | null; items: string | null }[];

    // Every video the plan uses, resolved once so the plan details view doesn't
    // have to fetch and filter the whole library. Returned two ways: attached to
    // the day that uses it (the details view shows the plan day by day), and as
    // a flat de-duplicated list (the background picker just wants thumbnails).
    const orderedIds: string[] = [];
    const seenIds = new Set<string>();
    const idsByWorkout = new Map<string, string[]>();
    workouts.forEach(workout => {
      const ids = parseJsonArray(workout.video_ids);
      idsByWorkout.set(workout.id, ids);
      for (const vid of ids) {
        if (seenIds.has(vid)) continue;
        seenIds.add(vid);
        orderedIds.push(vid);
      }
    });

    // Who made the YouTube ones, for the credits (looked up once, briefly).
    await fillChannelsWithin(orderedIds, 2500);
    const videoRows = orderedIds.length
      ? db.prepare(
          `SELECT id, filename, relative_path, thumbnail_path, description, equipment, training_type,
                  body_parts, intensity, duration_seconds, source, external_id, external_url, channel_name, channel_url
           FROM ${PROFILE_VIDEOS} AS videos WHERE id IN (${orderedIds.map(() => '?').join(', ')})`
        ).all(request.profileId, ...orderedIds) as any[]
      : [];

    const resolved = new Map(
      videoRows.map(row => [
        row.id,
        {
          ...row,
          equipment: parseJsonArray(row.equipment),
          training_type: parseJsonArray(row.training_type),
          body_parts: parseJsonArray(row.body_parts),
        },
      ])
    );

    const videos = orderedIds.filter(vid => resolved.has(vid)).map(vid => resolved.get(vid));

    // Days keep their own order and their repeats: a video used on three days
    // appears on all three, which is what a day-by-day view needs.
    const days = workouts.map(workout => ({
      id: workout.id,
      name: workout.name,
      sequence_order: workout.sequence_order,
      placeholder: Boolean(workout.placeholder),
      minutes: workout.placeholder || workout.activity_name ? workout.placeholder_minutes ?? null : null,
      kind: workout.placeholder ? kindOf(workout.placeholder_kind) : null,
      activity: workout.placeholder || workout.activity_name ? workout.activity ?? null : null,
      // An activity alongside the videos, when the day has one.
      activityName: workout.placeholder ? null : workout.activity_name ?? null,
      // The day in order: videos (by id) and its activities and placeholders.
      items: dayItems(workout),
      videos: (idsByWorkout.get(workout.id) || [])
        .filter(vid => resolved.has(vid))
        .map(vid => resolved.get(vid)),
    }));

    return reply.send({ plan, workouts, days, videos });
  });

  // Delete a plan, with its days and their ticks. The reply carries a token
  // that undoes it for a few minutes (see planTrash.ts).
  fastify.delete('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { undo } = deletePlans(request.profileId, [id]);
    return reply.send({ success: true, undo });
  });

  // --- Many plans at once (the Plans page's Select) ---------------------------
  // Each takes plan ids and touches only this profile's own; anyone else's is
  // simply skipped.
  const ownIds = (raw: unknown, profileId: string): string[] =>
    (Array.isArray(raw) ? [...new Set(raw.filter((x): x is string => typeof x === 'string'))] : [])
      .slice(0, 500)
      .filter(id => ownsPlan(profileId, id));

  /** Delete several plans. Answers with a token that undoes it for a few minutes. */
  fastify.post('/bulk-delete', async (request, reply) => {
    const ids = ownIds((request.body as { ids?: unknown } | null)?.ids, request.profileId);
    if (ids.length === 0) return reply.code(400).send({ error: 'no_plans', code: 'no_plans' });
    return reply.send(deletePlans(request.profileId, ids));
  });

  /** Undo a delete: the plans come back exactly as they were. */
  fastify.post('/undo-delete', async (request, reply) => {
    const token = (request.body as { token?: unknown } | null)?.token;
    const done = typeof token === 'string' ? undoDelete(request.profileId, token) : null;
    if (!done) return reply.code(410).send({ error: 'too_late', code: 'too_late' });
    return reply.send(done);
  });

  /**
   * Put plans in a category ('' or null for none), or each back in its own
   * ({ plans: [{ id, category }] }, for undo). Answers with where each was.
   */
  fastify.post('/bulk-category', async (request, reply) => {
    const body = (request.body || {}) as { ids?: unknown; category?: unknown; plans?: unknown };
    const clean = (v: unknown) => (typeof v === 'string' && v.replace(/\s+/g, ' ').trim() ? v.replace(/\s+/g, ' ').trim().slice(0, 60) : null);
    const moves: { id: string; category: string | null }[] = Array.isArray(body.plans)
      ? (body.plans as { id?: unknown; category?: unknown }[])
          .filter(p => typeof p?.id === 'string' && ownsPlan(request.profileId, p.id as string))
          .map(p => ({ id: p.id as string, category: clean(p.category) }))
      : ownIds(body.ids, request.profileId).map(id => ({ id, category: clean(body.category) }));
    if (moves.length === 0) return reply.code(400).send({ error: 'no_plans', code: 'no_plans' });
    const before = moves.map(m => ({ id: m.id, category: (db.prepare('SELECT category FROM workout_plans WHERE id = ?').get(m.id) as { category: string | null }).category }));
    const write = db.prepare('UPDATE workout_plans SET category = ? WHERE id = ? AND profile_id = ?');
    db.transaction(() => { for (const m of moves) write.run(m.category, m.id, request.profileId); })();
    return reply.send({ moved: moves.length, before });
  });

  // Activate a plan into one of the two slots. Activating into a slot only
  // evicts whatever was in that slot, so the other active plan is left alone.
  // A plan already active in the other slot moves rather than being duplicated,
  // which the single UPDATE below handles on its own.
  fastify.post('/activate/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { startDate, slot } = request.body as { startDate?: string; slot?: string };

    const plan = db.prepare('SELECT id, is_active FROM workout_plans WHERE id = ?').get(id) as { id: string; is_active: number } | undefined;
    if (!plan) return reply.code(404).send({ error: 'Plan not found' });

    const finalStartDate = startDate || new Date().toISOString().split('T')[0];
    const targetSlot = parseSlot(slot);
    const flag = FLAG_BY_SLOT[targetSlot];

    // Starting a plan you've already finished is doing it again: a fresh run
    // with every day open. Its finish and its log entries stay. A plan that's
    // still running (just moved or re-dated) or was only paused part-way keeps
    // its ticks.
    const restarted = plan.is_active === ACTIVE_NONE && isPlanComplete(id).complete;

    // A new main plan: a break that was pausing the old one ends with it.
    if (flag === ACTIVE_MAIN && plan.is_active !== ACTIVE_MAIN) {
      const now = new Date();
      endTakeItEasy(request.profileId, `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`);
    }

    db.transaction(() => {
      if (restarted) startNewRun(id);
      // Only your own plan in that slot makes way; slots are per profile.
      db.prepare('UPDATE workout_plans SET is_active = ? WHERE is_active = ? AND profile_id = ?').run(ACTIVE_NONE, flag, request.profileId);
      db.prepare('UPDATE workout_plans SET is_active = ?, start_date = ? WHERE id = ?').run(flag, finalStartDate, id);
    })();

    return reply.send({ success: true, slot: targetSlot, restarted });
  });

  // Copy a plan, its days and its look. The copy is never active: duplicating is
  // how you branch a plan you're already running without disturbing the original.
  fastify.post('/:id/duplicate', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { name } = request.body as { name?: string } | null || {};

    const plan = db.prepare('SELECT name FROM workout_plans WHERE id = ?').get(id) as { name: string } | undefined;
    if (!plan) return reply.code(404).send({ error: 'Plan not found' });

    // The client supplies the copy's name so it follows the UI language.
    const copyName = (typeof name === 'string' && name.trim() ? name.trim() : `${plan.name} (copy)`).slice(0, 200);
    const copy = copyPlanTo(id, request.profileId, copyName)!;

    return reply.send({ success: true, planId: copy.planId, workoutCount: copy.workoutCount });
  });

  // Take a plan out of whichever slot it occupies, without deleting it.
  fastify.post('/deactivate/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const plan = db.prepare('SELECT id, is_active, profile_id FROM workout_plans WHERE id = ?').get(id) as { id: string; is_active: number; profile_id: string } | undefined;
    if (!plan) return reply.code(404).send({ error: 'Plan not found' });

    db.prepare('UPDATE workout_plans SET is_active = ? WHERE id = ?').run(ACTIVE_NONE, id);
    // A Take it easy break belongs to the main plan: it ends with it.
    if (plan.is_active === ACTIVE_MAIN) {
      const now = new Date();
      endTakeItEasy(plan.profile_id, `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`);
    }
    return reply.send({ success: true });
  });

  fastify.post('/rematch-active', async (request, reply) => {
    const activePlans = db.prepare(
      'SELECT id FROM workout_plans WHERE is_active IN (?, ?) AND profile_id = ?'
    ).all(ACTIVE_MAIN, ACTIVE_EXTRA, request.profileId) as { id: string }[];
    if (!activePlans.length) return reply.code(404).send({ error: 'No active plan' });

    for (const plan of activePlans) rematchPlanWorkouts(plan.id);
    return reply.send({ success: true, count: activePlans.length });
  });

  // Upload a custom background image for a plan
  fastify.post('/:id/background', async (request, reply) => {
    const { id } = request.params as { id: string };
    const plan = db.prepare('SELECT id FROM workout_plans WHERE id = ?').get(id);
    if (!plan) return reply.code(404).send({ error: 'Plan not found' });

    const data = await request.file();
    if (!data) return reply.code(400).send({ error: 'No file uploaded' });

    const allowedExt = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
    const ext = path.extname(data.filename).toLowerCase();
    if (!allowedExt.includes(ext)) {
      return reply.code(400).send({ error: 'Unsupported image format' });
    }

    const buffer = await data.toBuffer();
    const savedFilename = `${nanoid()}${ext}`;
    fs.writeFileSync(path.join(planBackgroundsDir, savedFilename), buffer);

    const backgroundImage = `/plan-backgrounds/${savedFilename}`;
    db.prepare('UPDATE workout_plans SET background_image = ? WHERE id = ?').run(backgroundImage, id);

    return reply.send({ success: true, backgroundImage });
  });

  // Set a plan's background image to an existing video thumbnail
  fastify.put('/:id/background', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { thumbnailPath } = request.body as { thumbnailPath?: string };
    if (!thumbnailPath) return reply.code(400).send({ error: 'thumbnailPath is required' });

    const plan = db.prepare('SELECT id FROM workout_plans WHERE id = ?').get(id);
    if (!plan) return reply.code(404).send({ error: 'Plan not found' });

    const backgroundImage = `/thumbnails/${thumbnailPath}`;
    db.prepare('UPDATE workout_plans SET background_image = ? WHERE id = ?').run(backgroundImage, id);

    return reply.send({ success: true, backgroundImage });
  });

  // Clear a plan's background image
  fastify.delete('/:id/background', async (request, reply) => {
    const { id } = request.params as { id: string };
    const plan = db.prepare('SELECT id FROM workout_plans WHERE id = ?').get(id);
    if (!plan) return reply.code(404).send({ error: 'Plan not found' });

    db.prepare('UPDATE workout_plans SET background_image = NULL WHERE id = ?').run(id);
    return reply.send({ success: true });
  });

  // Toggle a slight blur on the plan's background image
  fastify.put('/:id/background-blur', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { blur } = request.body as { blur?: boolean };
    const plan = db.prepare('SELECT id FROM workout_plans WHERE id = ?').get(id);
    if (!plan) return reply.code(404).send({ error: 'Plan not found' });

    const value = blur ? 1 : 0;
    db.prepare('UPDATE workout_plans SET background_blur = ? WHERE id = ?').run(value, id);
    return reply.send({ success: true, backgroundBlur: value });
  });

  // Star or un-star a plan.
  fastify.put('/:id/favorite', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { favorite } = request.body as { favorite?: boolean };
    const plan = db.prepare('SELECT id FROM workout_plans WHERE id = ?').get(id);
    if (!plan) return reply.code(404).send({ error: 'Plan not found' });

    const value = favorite ? 1 : 0;
    db.prepare('UPDATE workout_plans SET is_favorite = ? WHERE id = ?').run(value, id);
    return reply.send({ success: true, isFavorite: value });
  });

  fastify.post('/rematch-all', async (request, reply) => {
    const plans = db.prepare('SELECT id FROM workout_plans WHERE profile_id = ?').all(request.profileId) as { id: string }[];
    for (const plan of plans) {
      rematchPlanWorkouts(plan.id);
    }
    return reply.send({ success: true, count: plans.length });
  });

  // --- Export / import -------------------------------------------------------
  // `/export` is registered as a static path, which find-my-way prefers over the
  // `/:id` route above, so there is no ambiguity between them.

  /** One plan (`?ids=a,b`) or, with no ids, every plan as a backup. */
  fastify.get('/export', async (request, reply) => {
    const { ids } = request.query as { ids?: string };
    const planIds = typeof ids === 'string' && ids.trim()
      ? ids.split(',').map(v => v.trim()).filter(Boolean)
      : null;

    const file = exportPlans(request.profileId, planIds, appVersion);
    if (file.plans.length === 0) return reply.code(404).send({ error: 'No plans to export' });

    return reply.type('application/json').send(file);
  });

  /**
   * Create plans from an exported file.
   *
   * `dryRun` answers "what would this do" without doing any of it, which is what
   * the import dialog shows before the user commits — including whether adding
   * the playlist first would bring more of the plan across.
   */
  // Fastify's 1MB default is too small for a whole-library backup: a few hundred
  // plans' worth of titles, descriptions and tags runs past it easily.
  fastify.post('/import', { bodyLimit: 20 * 1024 * 1024 }, async (request, reply) => {
    const body = request.body as { file?: unknown; dryRun?: boolean } | null;
    const validated = validateExportFile(body?.file);
    if (!validated.ok) {
      return reply.code(400).send({ error: validated.error, code: validated.error });
    }

    if (body?.dryRun) {
      return reply.send({ dryRun: true, reports: analyzeImport(request.profileId, validated.file) });
    }

    const { reports, planIds } = importPlans(request.profileId, validated.file);
    // Plan files carry YouTube IDs, not pictures: fetch the thumbnails now.
    await backfillYoutubeThumbnails();
    return reply.send({ success: true, reports, planIds });
  });
}
