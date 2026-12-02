import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import db from '../../src/db.js';
import { as, buildTestApp, seedVideo } from '../helpers.js';

/**
 * Activity days know which activity they are (swimming, a walk…), so they get
 * an icon and can be picked instead of typed. People add their own activities
 * like custom tags, and a plan file brings its activities along.
 */

let app: FastifyInstance;
let api: ReturnType<typeof as>;

beforeAll(async () => {
  app = await buildTestApp();
  api = as(app);
  seedVideo({ id: 'v1', filename: 'Legs.mp4' });
});
afterAll(() => app.close());

const days = (customId?: string) => [
  { name: 'Legs', videoIds: ['v1'] },
  { name: 'Swimming at the pool', videoIds: [], placeholder: true, kind: 'activity', activity: 'swimming', minutes: 45 },
  { name: 'Climbing with Ana', videoIds: [], placeholder: true, kind: 'activity', activity: customId },
  { name: 'Add videos later', videoIds: [], placeholder: true, activity: 'swimming' },   // a placeholder: no activity
  { name: 'Moon walking', videoIds: [], placeholder: true, kind: 'activity', activity: 'not-a-thing' },
];

describe('activities', () => {
  it('lets people add their own, once per name, with an icon', async () => {
    const made = (await api.post('/api/activities', { label: '  Climbing ', icon: 'mountain' })).json();
    expect(made).toMatchObject({ label: 'Climbing', icon: 'mountain' });
    expect((await api.post('/api/activities', { label: 'climbing', icon: 'zap' })).json().id).toBe(made.id);
    expect((await api.post('/api/activities', { label: 'Bouldering', icon: '<svg>' })).json().icon).toBe('activity');
    expect((await api.post('/api/activities', { label: '   ' })).statusCode).toBe(400);
    expect((await api.get('/api/activities')).json().custom.map((a: any) => a.label)).toEqual(['Climbing', 'Bouldering']);
  });

  it('are saved on activity days only, and only when they exist', async () => {
    const climbing = (await api.get('/api/activities')).json().custom[0].id;
    const planId = (await api.post('/api/plan/create', { name: 'Active', workoutPattern: [1], days: days(climbing) })).json().planId;
    const got = (await api.get(`/api/plan/${planId}`)).json().days.map((d: any) => [d.name, d.kind, d.activity]);
    expect(got).toEqual([
      ['Legs', null, null],
      ['Swimming at the pool', 'activity', 'swimming'],
      ['Climbing with Ana', 'activity', climbing],
      ['Add videos later', 'placeholder', null],
      ['Moon walking', 'activity', null],
    ]);
    await api.post(`/api/plan/activate/${planId}`, { startDate: '2026-01-05' });
    const sched = (await api.get('/api/schedule')).json().schedule;
    expect(sched.find((d: any) => d.workout?.name === 'Swimming at the pool').workout.activity).toBe('swimming');
  });

  it('travel in plan files: built in by key, your own by name and icon', async () => {
    const planId = (db.prepare("SELECT id FROM workout_plans WHERE name = 'Active'").get() as any).id;
    const file = (await api.get(`/api/plan/export?ids=${planId}`)).json();
    const ws = file.plans[0].workouts;
    expect(ws[1]).toMatchObject({ kind: 'activity', activity: 'swimming' });
    expect(ws[2]).toMatchObject({ activity: 'custom', activityLabel: 'Climbing', activityIcon: 'mountain' });

    // On a machine that doesn't have "Climbing" yet, it's added.
    db.prepare("DELETE FROM custom_activities WHERE label = 'Climbing'").run();
    const imported = (await api.post('/api/plan/import', { file })).json().planIds[0];
    const climbing = (await api.get('/api/activities')).json().custom.find((a: any) => a.label === 'Climbing');
    expect(climbing).toMatchObject({ icon: 'mountain' });
    const got = (await api.get(`/api/plan/${imported}`)).json().days;
    expect(got[1].activity).toBe('swimming');
    expect(got[2].activity).toBe(climbing.id);
  });

  it('removing one leaves its days as plain activities, text and all', async () => {
    const climbing = (await api.get('/api/activities')).json().custom.find((a: any) => a.label === 'Climbing');
    expect((await api.delete(`/api/activities/${climbing.id}`)).statusCode).toBe(200);
    const row = db.prepare('SELECT name, placeholder_kind, activity FROM workouts WHERE activity = ?').get(climbing.id);
    expect(row).toBeUndefined();
    expect((db.prepare("SELECT COUNT(*) AS n FROM workouts WHERE name = 'Climbing with Ana' AND placeholder_kind = 'activity'").get() as any).n).toBeGreaterThan(0);
  });

  it('an activity saved beside videos the older way still reads, and ticks, as an item after them', async () => {
    const planId = (await api.post('/api/plan/create', { name: 'Mixed', workoutPattern: [1], days: [
      { name: 'Legs', videoIds: ['v1'], activityName: 'Swim after', minutes: 30, activity: 'swimming' },
    ] })).json().planId;
    const day = (await api.get(`/api/plan/${planId}`)).json().days[0];
    expect(day.items).toEqual([{ type: 'video', id: 'v1' }, expect.objectContaining({ type: 'activity', key: '__activity__', text: 'Swim after', minutes: 30, activity: 'swimming' })]);

    await api.post(`/api/plan/activate/${planId}`, { startDate: '2026-01-05' });
    const workout = async () => (await api.get('/api/schedule')).json().schedule[0].workout;
    expect((await workout()).items[1]).toMatchObject({ text: 'Swim after', part: '__activity__', isCompleted: false });
    await api.post('/api/schedule/toggle-done', { workoutId: day.id, videoId: 'v1' });
    expect((await workout()).isCompleted).toBe(false);
    await api.post('/api/schedule/toggle-done', { workoutId: day.id, videoId: '__activity__' });
    expect((await workout()).isCompleted).toBe(true);
    expect(db.prepare("SELECT workout_name, duration_seconds FROM workout_log WHERE workout_id = ? AND video_id = '__activity__'").get(day.id))
      .toMatchObject({ workout_name: 'Swim after', duration_seconds: 1800 });
  });
});
