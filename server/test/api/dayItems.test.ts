import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import db from '../../src/db.js';
import { as, buildTestApp, seedVideo } from '../helpers.js';

/**
 * A day is a list of items in any order: videos, activities and placeholders,
 * as many as you like. Each activity or placeholder has its text, minutes and
 * tags, and its own tick; the day is done when everything is.
 */

let app: FastifyInstance;
let api: ReturnType<typeof as>;
let planId: string;

const cardio = { trainingType: ['Cardio'], bodyParts: ['full_body'], equipment: [], intensity: 'medium' };
const items = [
  { type: 'activity', key: 'swim', text: 'Swimming', minutes: 30, activity: 'swimming', tags: cardio },
  { type: 'video', id: 'v1' },
  { type: 'placeholder', key: 'core', text: 'Core video, to pick', minutes: 10, tags: {} },
  { type: 'video', id: 'v2' },
  { type: 'activity', text: '   ' },                       // nothing to say: dropped
];

beforeAll(async () => {
  app = await buildTestApp();
  api = as(app);
  seedVideo({ id: 'v1', filename: 'Warm up.mp4' });
  seedVideo({ id: 'v2', filename: 'Stretch.mp4' });
  planId = (await api.post('/api/plan/create', { name: 'Items', workoutPattern: [1], days: [
    { name: 'Warm up\nStretch', videoIds: [], items },
    { name: '', videoIds: [], items: [
      { type: 'activity', key: 'a', text: 'Walk', minutes: 20, activity: 'walking' },
      { type: 'activity', key: 'b', text: 'Yoga class', activity: 'yoga' },
    ] },
    { name: '', videoIds: [], items: [{ type: 'activity', key: 'solo', text: 'Swimming at the pool', activity: 'swimming' }] },
  ] })).json().planId;
  await api.post(`/api/plan/activate/${planId}`, { startDate: '2026-01-05' });
});
afterAll(() => app.close());

const days = async () => (await api.get(`/api/plan/${planId}`)).json().days;
const sched = async () => (await api.get('/api/schedule')).json().schedule.filter((d: any) => d.workout).map((d: any) => d.workout);

describe('day items', () => {
  it('keep their order, text, minutes, activity and tags; videos are still the day’s videos', async () => {
    const [mixed, two, solo] = await days();
    expect(mixed.items.map((i: any) => i.type === 'video' ? i.id : i.text)).toEqual(['Swimming', 'v1', 'Core video, to pick', 'v2']);
    expect(mixed.items[0]).toMatchObject({ key: 'swim', minutes: 30, activity: 'swimming', tags: cardio });
    expect(mixed.videos.map((v: any) => v.id)).toEqual(['v1', 'v2']);
    expect(mixed.placeholder).toBe(false);
    // A day of just activities reads like a text day to anything older: its first one.
    expect(two).toMatchObject({ placeholder: true, name: 'Walk', kind: 'activity', minutes: 20, activity: 'walking' });
    expect(solo.items).toHaveLength(1);
  });

  it('are each ticked on their own; the day is done when all of it is', async () => {
    const [mixed] = await sched();
    expect(mixed.items.map((i: any) => i.type === 'video' ? `video ${i.videoIndex}` : `${i.text}:${i.part}`))
      .toEqual(['Swimming:item:swim', 'video 0', 'Core video, to pick:item:core', 'video 1']);
    for (const v of ['v1', 'v2', 'item:swim']) await api.post('/api/schedule/toggle-done', { workoutId: mixed.id, videoId: v });
    expect((await sched())[0].isCompleted).toBe(false);
    await api.post('/api/schedule/toggle-done', { workoutId: mixed.id, videoId: 'item:core' });
    const done = (await sched())[0];
    expect(done.isCompleted).toBe(true);
    expect(done.items.filter((i: any) => i.type !== 'video').every((i: any) => i.isCompleted)).toBe(true);
  });

  it('log an activity under its own name, minutes and tags, so Breakdown counts it', async () => {
    const [mixed] = await sched();
    const row = db.prepare("SELECT workout_name, duration_seconds, training_type, body_parts, intensity FROM workout_log WHERE workout_id = ? AND video_id = 'item:swim'").get(mixed.id);
    expect(row).toMatchObject({ workout_name: 'Swimming', duration_seconds: 1800, training_type: '["Cardio"]', body_parts: '["full_body"]', intensity: 'medium' });
    const entry = (await api.get('/api/profile/history')).json().entries.find((e: any) => e.videoId === 'item:swim');
    expect(entry).toMatchObject({ trainingType: ['Cardio'], bodyParts: ['full_body'], intensity: 'medium', durationSeconds: 1800 });
  });

  it('a day of several activities ticks each; a day of just one ticks as a whole, as such days always did', async () => {
    const [, two, solo] = await sched();
    expect(two.items.map((i: any) => i.part)).toEqual(['item:a', 'item:b']);
    expect(solo.items[0].part).toBeNull();
    await api.post('/api/schedule/toggle-done', { workoutId: solo.id });
    expect((await sched())[2].items[0].isCompleted).toBe(true);
  });

  it('keep their ticks through an edit that moves them around', async () => {
    const [mixed, two, solo] = await days();
    const moved = [items[2], items[1], items[0], items[3]];
    const res = await api.put(`/api/plan/${planId}`, { name: 'Items', startDate: '2026-01-05', workoutPattern: [1], days: [
      { name: 'Warm up\nStretch', videoIds: [], items: moved, workoutId: mixed.id },
      { name: '', videoIds: [], items: two.items, workoutId: two.id },
      { name: '', videoIds: [], items: solo.items, workoutId: solo.id },
    ] });
    expect(res.statusCode).toBe(200);
    const first = (await sched())[0];
    expect(first.items[0]).toMatchObject({ text: 'Core video, to pick', isCompleted: true });
    expect(first.isCompleted).toBe(true);
  });

  it('an activity added to a finished day is open; videos stay done', async () => {
    const plan = (await api.post('/api/plan/create', { name: 'Finished', workoutPattern: [1], days: [{ name: 'Warm up', videoIds: [], items: [{ type: 'video', id: 'v1' }] }] })).json().planId;
    const [day] = (await api.get(`/api/plan/${plan}`)).json().days;
    await api.post('/api/schedule/toggle-done', { workoutId: day.id, videoId: 'v1' });
    await api.put(`/api/plan/${plan}`, { name: 'Finished', workoutPattern: [1], days: [{ name: 'Warm up', videoIds: [], workoutId: day.id, items: [
      { type: 'video', id: 'v1' }, { type: 'activity', key: 'late', text: 'Swim', activity: 'swimming' },
    ] }] });
    const marks = db.prepare('SELECT video_id FROM history WHERE workout_id = ? ORDER BY video_id').all(day.id).map((r: any) => r.video_id);
    expect(marks).toEqual(['v1']);   // no whole-day pin: the swim is still to do
  });

  it('unticking one part of a day marked done as a whole leaves the rest ticked', async () => {
    const plan = (await api.post('/api/plan/create', { name: 'Whole', workoutPattern: [1], days: [{ name: 'Warm up', videoIds: [], items: [
      { type: 'video', id: 'v1' }, { type: 'activity', key: 'sw', text: 'Swim' }, { type: 'placeholder', key: 'ph', text: 'Later' },
    ] }] })).json().planId;
    const [day] = (await api.get(`/api/plan/${plan}`)).json().days;
    await api.post('/api/schedule/toggle-done', { workoutId: day.id });      // the whole day
    await api.post('/api/schedule/toggle-done', { workoutId: day.id, videoId: 'item:sw' });
    const marks = db.prepare('SELECT video_id FROM history WHERE workout_id = ?').all(day.id).map((r: any) => r.video_id).sort();
    expect(marks).toEqual(['item:ph', 'v1']);
  });

  it('travel in plan files, tags and order and all, and old apps still get the first text item', async () => {
    const file = (await api.get(`/api/plan/export?ids=${planId}`)).json();
    const w = file.plans[0].workouts[0];
    expect(w.items.map((i: any) => i.type === 'video' ? `#${i.index}` : i.text)).toEqual(['Core video, to pick', '#0', 'Swimming', '#1']);
    expect(file.plans[0].workouts[1]).toMatchObject({ placeholder: true, kind: 'activity', name: 'Walk' });

    const copy = (await api.post('/api/plan/import', { file })).json().planIds[0];
    const got = (await api.get(`/api/plan/${copy}`)).json().days[0];
    expect(got.items.map((i: any) => i.type === 'video' ? 'video' : i.text)).toEqual(['Core video, to pick', 'video', 'Swimming', 'video']);
    expect(got.items[2]).toMatchObject({ activity: 'swimming', tags: cardio, minutes: 30 });
  });

  it('days saved before items read the same as ever', async () => {
    const old = (await api.post('/api/plan/create', { name: 'Old', workoutPattern: [1], days: [
      { name: 'Swim', videoIds: [], placeholder: true, kind: 'activity', minutes: 40 },
      { name: 'Legs', videoIds: ['v1'] },
    ] })).json().planId;
    const [a, b] = (await api.get(`/api/plan/${old}`)).json().days;
    expect(a.items).toEqual([expect.objectContaining({ type: 'activity', key: 'day', text: 'Swim', minutes: 40 })]);
    expect(b.items).toEqual([{ type: 'video', id: 'v1' }]);
  });
});
