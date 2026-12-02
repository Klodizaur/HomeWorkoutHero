import { FastifyInstance } from 'fastify';
import db from '../db.js';
import { getProfileSetting, ownsPlan, ownsWorkout, profileHook, PROFILE_VIDEOS } from '../profiles.js';
import { isPlanComplete } from '../planRuns.js';
import { dayDone, dayItems, itemForPart, partFor, TextItem } from '../dayItems.js';
import { EasyError, easyInfo, endTakeItEasy, expireBreaks, isBreakReason, startTakeItEasy } from '../takeItEasy.js';

// Active plans occupy one of two slots: the main plan (is_active = 1) and an
// optional second plan (is_active = 2) that runs alongside it. Both are
// scheduled independently from their own start date, over the same
// workout/rest pattern.
type Slot = 'main' | 'extra' | 'break';
const SLOT_BY_FLAG: Record<number, Slot> = { 1: 'main', 2: 'extra', 3: 'break' };

function parseTags(raw: string | null): string[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Keep the durable record of finished plans in step with the plan's marks.
 *
 * A plan is finished when *every* workout day in it is marked — not when some
 * particular final one is. People skip around, do day 7 before day 5, and come
 * back to fill gaps; whichever mark happens to complete the set is the one that
 * finishes the plan, and its date is the finish date.
 *
 * Un-marking a day afterwards removes the record again, because you haven't
 * finished after all. Only un-marking does that — editing a plan also clears its
 * marks, but that must not erase a plan you genuinely completed, and edits never
 * come through here.
 *
 * A plan can be finished more than once, and each finish is its own record. A
 * record belongs to the run of marks that produced it: the current run starts at
 * the oldest mark the plan still has, so a finish recorded before the marks were
 * last cleared is an earlier run — never matched here, never deleted by an
 * un-mark now, and no reason to skip recording this one.
 */
async function syncPlanCompletion(planId: string, completedDate: string): Promise<void> {
  const plan = db.prepare('SELECT id, profile_id, name, start_date, is_break FROM workout_plans WHERE id = ?').get(planId) as any;
  // A Take it easy copy is a few borrowed days, not a plan you finish.
  if (!plan || plan.is_break) return;

  const { complete, workoutCount } = isPlanComplete(planId);
  const runStart = (db.prepare(`
    SELECT MIN(h.completed_at) AS start FROM history h
    JOIN workouts w ON w.id = h.workout_id
    WHERE w.plan_id = ?
  `).get(planId) as { start: string | null } | undefined)?.start ?? null;
  const existing = runStart
    ? db.prepare(
      'SELECT id FROM plan_completions WHERE plan_id = ? AND finished_at >= ? ORDER BY finished_at DESC LIMIT 1'
    ).get(planId, runStart) as { id: string } | undefined
    : undefined;

  if (!complete) {
    if (existing) db.prepare('DELETE FROM plan_completions WHERE id = ?').run(existing.id);
    return;
  }
  if (existing) return;

  const daysTaken = plan.start_date
    ? Math.max(1, Math.round((Date.parse(completedDate) - Date.parse(plan.start_date)) / 86400000) + 1)
    : null;

  const { nanoid } = await import('nanoid');
  db.prepare(`
    INSERT INTO plan_completions
      (id, profile_id, plan_id, plan_name, workout_count, started_on, finished_on, days_taken)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(nanoid(), plan.profile_id, plan.id, plan.name, workoutCount, plan.start_date ?? null, completedDate, daysTaken);
}

/** The plan a workout belongs to, or '' when the workout is already gone. */
function planIdOf(workoutId: string): string {
  const row = db.prepare('SELECT plan_id FROM workouts WHERE id = ?').get(workoutId) as
    | { plan_id?: string }
    | undefined;
  return row?.plan_id ?? '';
}

/** Local date for this desktop app, where the server clock is the user's clock. */
function todayLocal(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().split('T')[0];
}

const FREEZE_REASONS = ['unwell', 'period', 'freeze'] as const;
type FreezeReason = typeof FREEZE_REASONS[number];
function isFreezeReason(v: unknown): v is FreezeReason {
  return typeof v === 'string' && (FREEZE_REASONS as readonly string[]).includes(v);
}

export default async function (fastify: FastifyInstance) {
  // Everything here is one profile's schedule, ticks and freezes.
  fastify.addHook('preHandler', profileHook);

  fastify.get('/', async (request, reply) => {
    const profileId = request.profileId;
    // Get pattern and start date
    const patternSetting = getProfileSetting(profileId, 'workout_pattern');
    const globalStartDate = getProfileSetting(profileId, 'start_date');
    
    const FALLBACK_PATTERN = [1, 1, 1, 1, 1, 0];
    let globalPattern: number[] = FALLBACK_PATTERN;
    if (patternSetting) {
      try { globalPattern = JSON.parse(patternSetting); } catch (e) {}
    }

    /**
     * A plan's own rhythm, or the global one when it hasn't set one.
     *
     * Guarded rather than trusted: a pattern with no workout day would spin the
     * schedule loop below forever, so anything unusable falls back.
     */
    const patternFor = (raw: string | null): number[] => {
      let pattern = globalPattern;
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) pattern = parsed.map(v => (v ? 1 : 0));
        } catch (e) {}
      }
      return pattern.some(day => day === 1) ? pattern : FALLBACK_PATTERN;
    };

    // Active plans, main slot first.
    // A Take it easy break shows as a third slot until its last day has passed.
    expireBreaks(profileId, todayLocal());
    const activePlans = db.prepare(
      'SELECT id, name, start_date, is_active, workout_pattern, background_image, category FROM workout_plans WHERE is_active IN (1, 2, 3) AND profile_id = ? ORDER BY is_active ASC'
    ).all(profileId) as any[];
    if (!activePlans.length) {
      return reply.send({ schedule: [], schedules: [], pattern: globalPattern, takeItEasy: null });
    }

    const allVideos = db.prepare(`SELECT id, filename, relative_path, thumbnail_path, description, equipment, training_type, body_parts, intensity, source, external_id, duration_seconds FROM ${PROFILE_VIDEOS} AS videos`).all(profileId) as any[];
    const videoMap = new Map(allVideos.map(v => [v.id, {
      filename: v.filename,
      path: v.relative_path,
      thumbnail: v.thumbnail_path,
      description: v.description || '',
      source: v.source || 'local',
      externalId: v.external_id || null,
      equipment: parseTags(v.equipment),
      // Metadata tags, shown as chips on the calendar's video previews.
      trainingType: parseTags(v.training_type),
      bodyParts: parseTags(v.body_parts),
      intensity: v.intensity || '',
      // Probed at scan time, so present for nearly every local video even
      // when nobody has ever gotten around to tagging or describing it.
      duration: typeof v.duration_seconds === 'number' ? v.duration_seconds : null,
    }]));
    
    // Get history (both workout-level and video-level)
    const history = db.prepare(`
      SELECT workout_id, video_id FROM history
      WHERE workout_id IN (SELECT w.id FROM workouts w JOIN workout_plans p ON p.id = w.plan_id WHERE p.profile_id = ?)
    `).all(profileId) as any[];
    const completedWorkouts = new Set(history.filter(h => !h.video_id).map(h => h.workout_id));
    const completedVideos = new Set(history.filter(h => h.video_id).map(h => `${h.workout_id}:${h.video_id}`));

    const workoutsByPlan = db.prepare(`
      SELECT w.id, w.plan_id, w.name, w.sequence_order, w.video_ids, w.placeholder, w.placeholder_minutes, w.placeholder_kind, w.activity, w.activity_name, w.items
      FROM workouts w
      WHERE w.plan_id IN (${activePlans.map(() => '?').join(', ')})
      ORDER BY w.sequence_order ASC
    `).all(...activePlans.map(p => p.id)) as any[];

    // Frozen days, keyed `${plan_id}|${date}` so buildSchedule can look one up
    // per day without a query per row.
    const freezeRows = db.prepare(`
      SELECT plan_id, date, reason, is_break FROM plan_freezes
      WHERE plan_id IN (${activePlans.map(() => '?').join(', ')})
    `).all(...activePlans.map(p => p.id)) as any[];
    const freezeByPlanDate = new Map(freezeRows.map(f => [`${f.plan_id}|${f.date}`, f.reason as string]));
    // Days paused by a Take it easy break, as opposed to frozen by hand: they end with the break.
    const breakDays = new Set(freezeRows.filter(f => f.is_break).map(f => `${f.plan_id}|${f.date}`));

    const buildSchedule = (plan: any) => {
      const startDateStr = plan.start_date || globalStartDate || new Date().toISOString().split('T')[0];
      const startDate = new Date(startDateStr);
      // Each active plan lays out on its own rhythm, so two plans running side
      // by side don't have to share one.
      const pattern = patternFor(plan.workout_pattern);

      const workouts = workoutsByPlan.filter(w => w.plan_id === plan.id).map(w => {
        let videoIds = [];
        try {
          videoIds = JSON.parse(w.video_ids || '[]');
        } catch (e) {}

        const videos = videoIds.map((vid: string) => {
          const videoInfo = videoMap.get(vid);
          return videoInfo ? {
            id: vid,
            filename: videoInfo.filename,
            path: videoInfo.path,
            thumbnail: videoInfo.thumbnail,
            description: videoInfo.description,
            equipment: videoInfo.equipment,
            trainingType: videoInfo.trainingType,
            bodyParts: videoInfo.bodyParts,
            intensity: videoInfo.intensity,
            source: videoInfo.source,
            externalId: videoInfo.externalId,
            duration: videoInfo.duration,
            isCompleted: completedVideos.has(`${w.id}:${vid}`)
          } : null;
        }).filter((v: any) => v !== null);

        // The day in order: its videos (as positions in `videos`) and its
        // activities and placeholders, each with its own tick. `part` is what
        // ticks it (null: the whole day, for a day that's just that one item).
        const all = dayItems(w);
        const dayMarked = completedWorkouts.has(w.id);
        const shown = new Map<string, number[]>();
        videos.forEach((v: any, i: number) => shown.set(v.id, [...(shown.get(v.id) || []), i]));
        const items = all.flatMap((it): Record<string, unknown>[] => {
          if (it.type === 'video') {
            const at = shown.get(it.id)?.shift();
            return at === undefined ? [] : [{ type: 'video' as const, videoIndex: at }];
          }
          const part = partFor(it, all);
          return [{
            type: it.type, key: it.key, text: it.text, minutes: it.minutes, activity: it.activity, tags: it.tags, part,
            isCompleted: dayMarked || (part !== null && completedVideos.has(`${w.id}:${part}`)),
          }];
        });
        const workoutDone = dayMarked || dayDone(w, completedWorkouts, completedVideos);

        return {
          id: w.id,
          name: w.name,
          sequence_order: w.sequence_order,
          // Text only, no videos: shown like a note, never opened in the player.
          placeholder: Boolean(w.placeholder),
          // A placeholder's planned length, when given.
          minutes: w.placeholder ? w.placeholder_minutes ?? null : null,
          // 'placeholder' (videos to come) or 'activity' (a workout of its own).
          kind: w.placeholder ? (w.placeholder_kind === 'activity' ? 'activity' : 'placeholder') : null,
          // Which activity (swimming…), for its icon.
          activity: w.placeholder ? w.activity ?? null : null,
          items,
          videos,
          isCompleted: workoutDone,
          videosCompletedCount: videos.filter((v: any) => v.isCompleted).length,
          totalVideosCount: videos.length
        };
      });

      // Generate schedule
      const schedule = [];
      let workoutIndex = 0;
      let patternIndex = 0;
      const currentDate = new Date(startDate);

      while (workoutIndex < workouts.length) {
        const dateStr = currentDate.toISOString().split('T')[0];
        const frozenReason = freezeByPlanDate.get(`${plan.id}|${dateStr}`) || null;
        // A frozen day pauses the plan: neither the workout nor the rhythm moves
        // on, so the day after a freeze picks up exactly where the plan stopped
        // (the workout due that day, then the rest of the rhythm from there),
        // instead of landing on whatever the rhythm had planned for that date.
        const isWorkoutDay = pattern[patternIndex] === 1 && !frozenReason;

        schedule.push({
          date: dateStr,
          isWorkoutDay,
          workout: isWorkoutDay ? workouts[workoutIndex] : null,
          frozen: frozenReason,
          breakDay: breakDays.has(`${plan.id}|${dateStr}`),
        });

        if (isWorkoutDay) {
          workoutIndex++;
        }

        // Stepped in UTC, the way it's read back above. A local step would
        // follow the clocks: across a daylight-saving change the day would move
        // by 23 or 25 hours and the date would repeat or skip one.
        currentDate.setUTCDate(currentDate.getUTCDate() + 1);
        if (!frozenReason) patternIndex = (patternIndex + 1) % pattern.length;
      }

      return {
        slot: SLOT_BY_FLAG[plan.is_active as number] || 'main',
        planId: plan.id,
        planName: plan.name,
        startDate: startDateStr,
        // For the plan-switcher tabs when two plans are active, so they can
        // look like the plan rather than a bare text label.
        backgroundImage: plan.background_image || null,
        category: plan.category || null,
        pattern,
        schedule,
      };
    };

    const schedules = activePlans.map(buildSchedule);
    const main = schedules.find(s => s.slot === 'main') || schedules[0];

    return reply.send({
      schedules,
      // Single-plan fields, mirroring the main plan. Callers that only care
      // about the primary schedule (the dashboard) keep reading these.
      pattern: main.pattern,
      schedule: main.schedule,
      startDate: main.startDate,
      planName: main.planName,
      // The Take it easy stretch running or coming up on the main plan, if any.
      takeItEasy: easyInfo(profileId, todayLocal()),
    });
  });

  // Take it easy: pause the plan for a few days and fill them from a lighter
  // one (or just rest). See takeItEasy.ts.
  fastify.post('/take-it-easy', async (request, reply) => {
    const body = (request.body || {}) as { days?: number; planId?: string | null; startDate?: string; pauseExtra?: boolean; reason?: string };
    let profileRhythm = [1, 1, 1, 0];
    try {
      const raw = JSON.parse(getProfileSetting(request.profileId, 'workout_pattern') || 'null');
      if (Array.isArray(raw) && raw.some(Boolean)) profileRhythm = raw.map((v: unknown) => (v ? 1 : 0));
    } catch { /* default */ }
    try {
      const result = startTakeItEasy({
        profileId: request.profileId,
        today: todayLocal(),
        startDate: body.startDate,
        days: Number(body.days),
        planId: typeof body.planId === 'string' && body.planId ? body.planId : null,
        pauseExtra: Boolean(body.pauseExtra),
        reason: isBreakReason(body.reason) ? body.reason : undefined,
        profileRhythm,
      });
      return reply.send({ success: true, ...result });
    } catch (err) {
      if (err instanceof EasyError) return reply.code(err.status).send({ error: err.code, code: err.code });
      throw err;
    }
  });

  fastify.post('/take-it-easy/end', async (request, reply) => {
    return reply.send(endTakeItEasy(request.profileId, todayLocal()));
  });

  fastify.post('/toggle-done', async (request, reply) => {
    const { workoutId, videoId, loopCount } = request.body as { workoutId: string, videoId?: string, loopCount?: number };
    const profileId = request.profileId;
    if (!ownsWorkout(profileId, workoutId)) return reply.code(404).send({ error: 'Workout not found' });
    // Times through the video, when the player was looping it. Only a real set
    // (2+) is recorded; a single play needs no marker in the log.
    const rawLoops = Number(loopCount);
    const loops = Number.isFinite(rawLoops) && rawLoops > 1 ? Math.min(Math.floor(rawLoops), 999) : null;
    
    let existing;
    if (videoId) {
      existing = db.prepare('SELECT id FROM history WHERE workout_id = ? AND video_id = ?').get(workoutId, videoId) as { id: string } | undefined;
      // Unticking one part of a day that was marked done as a whole: the
      // whole-day mark gives way to the parts' own ticks, all but this one.
      const dayMark = !existing && db.prepare('SELECT id FROM history WHERE workout_id = ? AND video_id IS NULL').get(workoutId) as { id: string } | undefined;
      if (dayMark) {
        const row = db.prepare('SELECT id, name, video_ids, placeholder, placeholder_minutes, placeholder_kind, activity, activity_name, items FROM workouts WHERE id = ?').get(workoutId) as any;
        const all = dayItems(row);
        const parts = all.map(it => (it.type === 'video' ? it.id : partFor(it, all))).filter((p): p is string => Boolean(p));
        if (parts.includes(videoId)) {
          const { nanoid } = await import('nanoid');
          db.transaction(() => {
            db.prepare('DELETE FROM history WHERE id = ?').run(dayMark.id);
            const mark = db.prepare('INSERT INTO history (id, workout_id, video_id) VALUES (?, ?, ?)');
            const has = db.prepare('SELECT 1 FROM history WHERE workout_id = ? AND video_id = ?');
            for (const p of parts) if (p !== videoId && !has.get(workoutId, p)) mark.run(nanoid(), workoutId, p);
          })();
          await syncPlanCompletion(planIdOf(workoutId), todayLocal());
          return reply.send({ success: true, completed: false });
        }
      }
    } else {
      existing = db.prepare('SELECT id FROM history WHERE workout_id = ? AND video_id IS NULL').get(workoutId) as { id: string } | undefined;
    }
    
    if (existing) {
      // Un-mark: remove from both the (ephemeral) history and the durable log.
      if (videoId) {
        db.prepare('DELETE FROM history WHERE workout_id = ? AND video_id = ?').run(workoutId, videoId);
        db.prepare('DELETE FROM workout_log WHERE workout_id = ? AND video_id = ? AND profile_id = ?').run(workoutId, videoId, profileId);
      } else {
        db.prepare('DELETE FROM history WHERE workout_id = ? AND video_id IS NULL').run(workoutId);
        db.prepare('DELETE FROM workout_log WHERE workout_id = ? AND video_id IS NULL AND profile_id = ?').run(workoutId, profileId);
      }
      await syncPlanCompletion(planIdOf(workoutId), todayLocal());
      return reply.send({ success: true, completed: false });
    } else {
      const { nanoid } = await import('nanoid');
      if (videoId) {
        db.prepare('INSERT INTO history (id, workout_id, video_id) VALUES (?, ?, ?)').run(nanoid(), workoutId, videoId);
      } else {
        db.prepare('INSERT INTO history (id, workout_id) VALUES (?, ?)').run(nanoid(), workoutId);
      }

      // Also snapshot a durable workout_log entry. Names are copied in now so the
      // record survives future plan edits/deletes (which wipe `history`).
      const workout = db.prepare('SELECT id, name, plan_id, video_ids, placeholder, placeholder_minutes, placeholder_kind, activity, activity_name, items FROM workouts WHERE id = ?').get(workoutId) as any;
      // An activity or placeholder is logged under its own name, minutes and tags.
      // A day that's just one of them is ticked as a whole and logged the same way.
      const textItem = workout
        ? (videoId ? itemForPart(workout, videoId) : (() => { const all = dayItems(workout); const t = all.filter(i => i.type !== 'video'); return all.length === 1 && t.length === 1 ? t[0] as TextItem : null; })())
        : null;
      const isActivityPart = Boolean(videoId && textItem);
      const planName = workout?.plan_id
        ? ((db.prepare('SELECT name FROM workout_plans WHERE id = ?').get(workout.plan_id) as { name?: string } | undefined)?.name ?? null)
        : null;
      let videoFilename: string | null = null;
      let thumbnailPath: string | null = null;
      if (videoId && !isActivityPart) {
        const v = db.prepare('SELECT filename, thumbnail_path FROM videos WHERE id = ?').get(videoId) as { filename?: string, thumbnail_path?: string } | undefined;
        videoFilename = v?.filename ?? null;
        thumbnailPath = v?.thumbnail_path ?? null;
      }

      // Local date the workout was marked done. This is a local desktop app, so the
      // server clock is the user's clock.
      const now = new Date();
      const completedDate = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
        .toISOString()
        .split('T')[0];

      // Keep at most one log row per (workout_id, video_id), mirroring history.
      if (videoId) {
        db.prepare('DELETE FROM workout_log WHERE workout_id = ? AND video_id = ? AND profile_id = ?').run(workoutId, videoId, profileId);
      } else {
        db.prepare('DELETE FROM workout_log WHERE workout_id = ? AND video_id IS NULL AND profile_id = ?').run(workoutId, profileId);
      }
      // A part marked after the mood was given joins it: mood is per workout.
      const mood = db.prepare(`
        SELECT mood_before, mood_after, mood_reason FROM workout_log
        WHERE workout_id = ? AND profile_id = ? AND (mood_before IS NOT NULL OR mood_after IS NOT NULL OR mood_reason IS NOT NULL)
        LIMIT 1
      `).get(workoutId, profileId) as { mood_before: number | null; mood_after: number | null; mood_reason: string | null } | undefined;
      // A placeholder day has no video to time it: its planned minutes stand in.
      const durationSeconds = textItem?.minutes
        ? textItem.minutes * 60
        : !videoId && workout?.placeholder && workout.placeholder_minutes ? workout.placeholder_minutes * 60 : null;
      const tags = textItem?.tags;
      db.prepare(`
        INSERT INTO workout_log
          (id, profile_id, workout_id, video_id, plan_name, workout_name, video_filename, thumbnail_path, completed_date, loop_count,
           mood_before, mood_after, mood_reason, duration_seconds, training_type, body_parts, intensity, equipment)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(nanoid(), profileId, workoutId, videoId ?? null, planName, isActivityPart ? textItem?.text ?? null : workout?.name ?? null, videoFilename, thumbnailPath, completedDate, loops,
        mood?.mood_before ?? null, mood?.mood_after ?? null, mood?.mood_reason ?? null, durationSeconds,
        tags ? JSON.stringify(tags.trainingType) : null, tags ? JSON.stringify(tags.bodyParts) : null, tags?.intensity ?? null, tags ? JSON.stringify(tags.equipment) : null);

      // Did that leave the plan with nothing outstanding?
      if (workout?.plan_id) await syncPlanCompletion(workout.plan_id, completedDate);

      return reply.send({ success: true, completed: true });
    }
  });

  // Today's freeze state per active plan, for the Plans page card — cheap and
  // direct rather than computing each plan's full schedule just to read one day.
  fastify.get('/freeze-status', async (request, reply) => {
    const rows = db.prepare(`
      SELECT plan_id, reason FROM plan_freezes
      WHERE date = ? AND plan_id IN (SELECT id FROM workout_plans WHERE is_active IN (1, 2) AND profile_id = ?)
    `).all(todayLocal(), request.profileId) as { plan_id: string; reason: string }[];
    const byPlan: Record<string, string> = {};
    for (const r of rows) byPlan[r.plan_id] = r.reason;
    return reply.send(byPlan);
  });

  const MAX_FREEZE_DAYS = 60;

  // Freeze a run of consecutive days starting from `startDate` (today, unless
  // the caller is looking at a specific future day and means to freeze
  // forward from there), for an active plan: each day's calendar card shows
  // the reason instead of the scheduled day, and any workout that would've
  // landed on a frozen day is deferred to the next open one, pushing the rest
  // of the plan's dates back by the same span (see buildSchedule). Never
  // starts before today — there's no path to freezing a day already in the
  // past from outside the UI — but can reach forward, so a
  // Friday flare-up can be blocked out through the weekend in one go, or a
  // trip planned for next month can be frozen ahead of time. Each covered day
  // gets its own row, so any of them (including ones still in the future) can
  // be unfrozen independently before it arrives.
  fastify.post('/freeze', async (request, reply) => {
    const { planId, reason, days, startDate } = request.body as {
      planId?: string; reason?: string; days?: number; startDate?: string;
    };
    if (typeof planId !== 'string' || !planId) {
      return reply.code(400).send({ error: 'planId is required' });
    }
    if (!isFreezeReason(reason)) {
      return reply.code(400).send({ error: `reason must be one of: ${FREEZE_REASONS.join(', ')}` });
    }
    const today = todayLocal();
    // A given date must be today or later — a bare format check plus a string
    // comparison is enough since both sides are YYYY-MM-DD.
    const effectiveStart =
      typeof startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(startDate) && startDate >= today
        ? startDate
        : today;
    const dayCount = Number.isInteger(days) && (days as number) >= 1 ? Math.min(days as number, MAX_FREEZE_DAYS) : 1;
    const plan = db.prepare('SELECT id FROM workout_plans WHERE id = ? AND is_active IN (1, 2) AND profile_id = ?').get(planId, request.profileId);
    if (!plan) {
      return reply.code(404).send({ error: 'No active plan with that id' });
    }

    const { nanoid } = await import('nanoid');
    const upsert = db.prepare(`
      INSERT INTO plan_freezes (id, plan_id, date, reason) VALUES (?, ?, ?, ?)
      ON CONFLICT(plan_id, date) DO UPDATE SET reason = excluded.reason
    `);
    const dates: string[] = [];
    // UTC-anchored, not `new Date(effectiveStart + 'T00:00:00')`: that string
    // has no offset, so JS parses it as LOCAL midnight, and toISOString() below
    // would then convert it back to UTC — pushing the date back a day in any
    // positive-offset timezone (BST, CET, ...). Anchoring in UTC from the
    // start means the calendar date never has to survive a local-time round trip.
    const [ty, tm, td] = effectiveStart.split('-').map(Number);
    const cursor = new Date(Date.UTC(ty, tm - 1, td));
    const applyFreeze = db.transaction(() => {
      for (let i = 0; i < dayCount; i++) {
        const dateStr = cursor.toISOString().split('T')[0];
        dates.push(dateStr);
        upsert.run(nanoid(), planId, dateStr, reason);
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
    });
    applyFreeze();

    return reply.send({ success: true, dates, reason });
  });

  // Unfreeze a specific day. Not restricted to today: undoing a past freeze is
  // harmless (it just reveals the workout/rest that was already sitting there).
  // This is the individual day card's own toggle, so it only ever touches the
  // one date it's on.
  fastify.delete('/freeze/:planId/:date', async (request, reply) => {
    const { planId, date } = request.params as { planId: string; date: string };
    if (!ownsPlan(request.profileId, planId)) return reply.code(404).send({ error: 'Plan not found' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return reply.code(400).send({ error: 'date must be a YYYY-MM-DD string' });
    }
    const { changes } = db.prepare('DELETE FROM plan_freezes WHERE plan_id = ? AND date = ?').run(planId, date);
    return reply.send({ success: true, deleted: changes });
  });

  // Unfreeze everything from today onward: pairs with the header's "freeze the
  // next N days" tool, so undoing that is one click rather than N. Past frozen
  // days are left alone — they're history at this point, not something to undo.
  fastify.delete('/freeze/:planId', async (request, reply) => {
    const { planId } = request.params as { planId: string };
    if (!ownsPlan(request.profileId, planId)) return reply.code(404).send({ error: 'Plan not found' });
    const { changes } = db.prepare('DELETE FROM plan_freezes WHERE plan_id = ? AND date >= ?').run(
      planId, todayLocal()
    );
    return reply.send({ success: true, deleted: changes });
  });
}
