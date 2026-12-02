import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import db from '../../src/db.js';
import { addDays } from '../../src/takeItEasy.js';
import { as, buildTestApp, seedVideo } from '../helpers.js';

/**
 * Take it easy: a few lighter days without losing your place. The main plan
 * pauses and picks up where it stopped; the days in between come from a
 * lighter plan (only the part that fits), or are simply rest. The lighter
 * plan itself is never touched.
 */

let app: FastifyInstance;
let api: ReturnType<typeof as>;
let mainId: string;
let lightId: string;

const today = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();

const schedule = async () => (await api.get('/api/schedule')).json();
const slot = (s: any, name: string) => (s.schedules as any[]).find(x => x.slot === name);
const firstWorkoutDate = (sched: any) => sched.schedule.find((d: any) => d.workout)?.date;

beforeAll(async () => {
  app = await buildTestApp();
  api = as(app);
  seedVideo({ id: 'hard', filename: 'Hard.mp4' });
  seedVideo({ id: 'soft', filename: 'Soft.mp4' });
  mainId = (await api.post('/api/plan/create', {
    name: 'Strong', workoutPattern: [1],
    days: Array.from({ length: 5 }, (_, i) => ({ name: `Hard ${i + 1}`, videoIds: ['hard'] })),
  })).json().planId;
  lightId = (await api.post('/api/plan/create', {
    name: 'Gentle', workoutPattern: [1, 0],
    days: [
      { name: 'Soft 1', videoIds: ['soft'] },
      { name: 'Walk', videoIds: [], placeholder: true, kind: 'activity', minutes: 20 },
      { name: 'Soft 3', videoIds: ['soft'] },
      { name: 'Soft 4', videoIds: ['soft'] },
    ],
  })).json().planId;
});

beforeEach(async () => {
  await api.post('/api/schedule/take-it-easy/end', {});
  db.prepare('DELETE FROM plan_freezes').run();
  await api.post(`/api/plan/activate/${mainId}`, { startDate: today });
});

afterAll(() => app.close());

describe('take it easy', () => {
  it('pauses the plan and fills the days with just the part of a lighter plan that fits', async () => {
    const res = await api.post('/api/schedule/take-it-easy', { days: 3, planId: lightId });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ dates: [today, addDays(today, 1), addDays(today, 2)], resumes: addDays(today, 3) });

    const s = await schedule();
    // The main plan's first workout waits until the break is over.
    expect(firstWorkoutDate(slot(s, 'main'))).toBe(addDays(today, 3));
    expect(slot(s, 'main').schedule[0]).toMatchObject({ date: today, frozen: 'easy', workout: null });
    // Gentle's rhythm is every other day: 2 of its days fit in 3.
    const brk = slot(s, 'break');
    expect(brk.planName).toBe('Gentle');
    expect(brk.schedule.filter((d: any) => d.workout).map((d: any) => [d.date, d.workout.name]))
      .toEqual([[today, 'Soft 1'], [addDays(today, 2), 'Walk']]);
    expect(s.takeItEasy).toMatchObject({ start: today, until: addDays(today, 2), days: 3, day: 1, planName: 'Gentle' });
  });

  it("leaves the lighter plan itself alone, and keeps the copy out of your plans", async () => {
    await api.post('/api/schedule/take-it-easy', { days: 2, planId: lightId });
    const brk = slot(await schedule(), 'break');
    await api.post('/api/schedule/toggle-done', { workoutId: brk.schedule[0].workout.id });

    const plans = (await api.get('/api/plan')).json() as any[];
    expect(plans.filter(p => p.name === 'Gentle')).toHaveLength(1);
    const progress = (await api.get('/api/profile/plan-progress')).json();
    const list = Array.isArray(progress) ? progress : progress.plans;
    expect(list.find((p: any) => p.id === lightId).completedWorkouts).toBe(0);
    expect(list.some((p: any) => p.name === 'Gentle' && p.id !== lightId)).toBe(false);
    expect((db.prepare('SELECT COUNT(*) AS n FROM plan_completions').get() as any).n).toBe(0);
  });

  it('can be just rest, and ends early on request', async () => {
    await api.post('/api/schedule/take-it-easy', { days: 4, planId: null });
    let s = await schedule();
    expect(slot(s, 'break')).toBeUndefined();
    expect(firstWorkoutDate(slot(s, 'main'))).toBe(addDays(today, 4));
    expect(s.takeItEasy).toMatchObject({ days: 4, planName: null });

    expect((await api.post('/api/schedule/take-it-easy/end', {})).json().ended).toBe(true);
    s = await schedule();
    expect(firstWorkoutDate(slot(s, 'main'))).toBe(today);
    expect(s.takeItEasy).toBeNull();
  });

  it('pauses the extra plan too only when asked', async () => {
    await api.post(`/api/plan/activate/${lightId}`, { startDate: today, slot: 'extra' });
    await api.post('/api/schedule/take-it-easy', { days: 2, planId: null });
    expect(firstWorkoutDate(slot(await schedule(), 'extra'))).toBe(today);
    await api.post('/api/schedule/take-it-easy/end', {});

    await api.post('/api/schedule/take-it-easy', { days: 2, planId: null, pauseExtra: true });
    expect(firstWorkoutDate(slot(await schedule(), 'extra'))).toBe(addDays(today, 2));
    await api.post(`/api/plan/deactivate/${lightId}`, {});
  });

  it('runs one at a time, and needs a plan to pause', async () => {
    await api.post('/api/schedule/take-it-easy', { days: 2, planId: lightId });
    expect((await api.post('/api/schedule/take-it-easy', { days: 2, planId: lightId })).statusCode).toBe(409);
    await api.post('/api/schedule/take-it-easy/end', {});
    expect((await api.post('/api/schedule/take-it-easy', { days: 2, planId: mainId })).json().code).toBe('same_plan');
    expect((await api.post('/api/schedule/take-it-easy', { days: 2, planId: 'nope' })).statusCode).toBe(404);
  });

  it('ends with the main plan, so nothing is left running on its own', async () => {
    await api.post('/api/schedule/take-it-easy', { days: 3, planId: lightId });
    await api.post(`/api/plan/deactivate/${mainId}`, {});
    const s = await schedule();
    expect(slot(s, 'break')).toBeUndefined();
    expect(s.takeItEasy).toBeNull();
    expect((db.prepare("SELECT COUNT(*) AS n FROM plan_freezes WHERE reason = 'easy' AND date >= ?").get(today) as any).n).toBe(0);
  });

  it('can say why: unwell or period, shown on the paused days, and still ends as one break', async () => {
    await api.post('/api/schedule/take-it-easy', { days: 2, planId: null, reason: 'unwell' });
    let s = await schedule();
    expect(slot(s, 'main').schedule[0]).toMatchObject({ frozen: 'unwell', breakDay: true });
    expect(s.takeItEasy).toMatchObject({ reason: 'unwell', days: 2 });
    await api.post('/api/schedule/take-it-easy/end', {});
    s = await schedule();
    expect(slot(s, 'main').schedule[0].frozen).toBeNull();
    // Anything else is just a break.
    await api.post('/api/schedule/take-it-easy', { days: 1, planId: null, reason: 'nonsense' });
    expect((await schedule()).takeItEasy.reason).toBe('easy');
  });

  it("leaves days frozen by hand alone: they're not part of a break", async () => {
    await api.post('/api/schedule/freeze', { planId: mainId, reason: 'period', days: 1, startDate: addDays(today, 3) });
    await api.post('/api/schedule/take-it-easy', { days: 2, planId: null });
    await api.post('/api/schedule/take-it-easy/end', {});
    const day = slot(await schedule(), 'main').schedule.find((d: any) => d.frozen);
    expect(day).toMatchObject({ frozen: 'period', breakDay: false });
  });

  it('ends when another plan becomes the main one', async () => {
    await api.post('/api/schedule/take-it-easy', { days: 3, planId: lightId });
    await api.post(`/api/plan/activate/${lightId}`, { startDate: today, slot: 'main' });
    const s = await schedule();
    expect(slot(s, 'break')).toBeUndefined();
    expect(s.takeItEasy).toBeNull();
    await api.post(`/api/plan/activate/${mainId}`, { startDate: today, slot: 'main' });
  });

  it('leaves the schedule by itself once its last day has passed', async () => {
    await api.post('/api/schedule/take-it-easy', { days: 2, planId: lightId });
    db.prepare('UPDATE workout_plans SET break_until = ? WHERE is_active = 3').run(addDays(today, -1));
    expect(slot(await schedule(), 'break')).toBeUndefined();
  });
});
