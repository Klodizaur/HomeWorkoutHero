import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import db from '../../src/db.js';
import { buildTestApp, seedVideo, twoProfiles } from '../helpers.js';

/**
 * Nothing one profile does changes anything another profile sees. Bob sets
 * up his library, plans and history; Alice then does nearly everything the
 * app lets her do, to the very same videos; every page of Bob's comes back
 * exactly as it was.
 */

let app: FastifyInstance;
let users: Awaited<ReturnType<typeof twoProfiles>>;
let bobPlan: string;

const today = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();

beforeAll(async () => {
  app = await buildTestApp();
  users = await twoProfiles(app);
  const both = [users.aliceId, users.bobId];
  seedVideo({ id: 'loc', filename: 'Legs.mp4', trainingType: ['Strength'], description: 'Shared words' }, both);
  seedVideo({ id: 'yt1', filename: 'Walk', source: 'youtube', externalId: 'aaaaaaaaaaa' }, both);
  seedVideo({ id: 'yt2', filename: 'Stretch', source: 'youtube', externalId: 'bbbbbbbbbbb' }, both);
  db.prepare("UPDATE videos SET external_playlist_id = 'PL1', external_playlist_title = 'Walks' WHERE id IN ('yt1', 'yt2')").run();

  // Bob's own things.
  const { bob } = users;
  await bob.post('/api/library/tags', { kind: 'training_type', label: 'Salsa' });
  await bob.patch('/api/library/videos/loc', { description: 'Bob notes', training_type: ['Salsa', 'Strength'], equipment: ['mat'], intensity: 'medium', level: 'beginner' });
  const climbing = (await bob.post('/api/activities', { label: 'Climbing', icon: 'mountain' })).json();
  await bob.post('/api/library/pins', { key: 'PL1', pinned: true });
  await bob.put('/api/library/videos/yt1/favorite', { favorite: true });
  bobPlan = (await bob.post('/api/plan/create', {
    name: 'Bob plan', workoutPattern: [1],
    days: [{ name: 'D1', items: [{ type: 'video', id: 'loc' }, { type: 'activity', key: 'k', text: 'Bouldering', activity: climbing.id, tags: {} }] }, { name: 'D2', videoIds: ['yt1'] }],
  })).json().planId;
  await bob.post(`/api/plan/activate/${bobPlan}`, { startDate: today });
  const sched = (await bob.get('/api/schedule')).json();
  const first = sched.schedules?.[0]?.schedule?.find((d: any) => d.workout)?.workout;
  if (first) await bob.post('/api/schedule/toggle-done', { workoutId: first.id });
  await bob.post('/api/settings', { theme: 'midnight', workout_pattern: [1, 1, 0] });
});
afterAll(() => app.close());

const bobsView = async () => {
  const pages = ['/api/library/videos', '/api/library/tags', '/api/library/pins', '/api/activities', '/api/plan', `/api/plan/${bobPlan}`,
    '/api/settings', '/api/schedule', '/api/profile/history', '/api/profile/plan-progress'];
  const out: Record<string, unknown> = {};
  for (const page of pages) {
    const res = await users.bob.get(page);
    out[page] = [res.statusCode, res.json()];
  }
  return JSON.stringify(out);
};

describe('profiles are separate', () => {
  it("leaves every page of Bob's exactly as it was, whatever Alice does", async () => {
    const before = await bobsView();
    // Bob's view really holds what Alice is about to touch.
    for (const mark of ['Bob notes', 'Salsa', 'Walks', 'Climbing', 'Bob plan', 'midnight', 'Bouldering']) expect(before).toContain(mark);
    const { alice } = users;

    // Library: tags, descriptions, favourites, pins, custom tags, albums.
    await alice.post('/api/library/tags', { kind: 'training_type', label: 'Salsa' });
    await alice.patch('/api/library/videos/loc', { description: 'Alice words', training_type: ['Salsa'], equipment: [], intensity: 'high', level: 'advanced' });
    const bulk = (await alice.post('/api/library/videos/bulk-tags', { ids: ['loc', 'yt1', 'yt2'], add: { training_type: ['HIIT'], body_parts: ['legs'] }, intensity: 'low', level: '' })).json();
    await alice.post('/api/library/videos/restore-tags', { videos: bulk.before });
    await alice.post('/api/library/videos/bulk-favorite', { ids: ['loc', 'yt1', 'yt2'], favorite: true });
    await alice.post('/api/library/videos/bulk-favorite', { ids: ['yt1'], favorite: false });
    await alice.post('/api/library/pins', { key: 'PL1', pinned: true });
    await alice.post('/api/library/pins', { key: 'PL1', pinned: false });
    expect((await alice.delete('/api/library/tags', { kind: 'training_type', value: 'Salsa' })).statusCode).toBe(200);
    expect((await alice.patch('/api/external/playlist/PL1', { title: 'My walks' })).statusCode).toBe(200);

    // Activities, settings.
    const mine = (await alice.post('/api/activities', { label: 'Climbing', icon: 'tent' })).json();
    await alice.put(`/api/activities/${mine.id}`, { label: 'Rock climbing' });
    await alice.delete(`/api/activities/${mine.id}`);
    await alice.post('/api/settings', { theme: 'pumpkin-patch', workout_pattern: [1, 0], free_plans_hidden: true, home_layout: { order: ['today'], hidden: [] } });

    // Plans, schedule, history.
    const plan = (await alice.post('/api/plan/create', { name: 'Alice plan', workoutPattern: [1], days: [{ name: 'A1', videoIds: ['loc', 'yt1'] }, { name: 'A2', videoIds: ['yt2'] }] })).json().planId;
    await alice.post(`/api/plan/activate/${plan}`, { startDate: today });
    const sched = (await alice.get('/api/schedule')).json();
    const workout = sched.schedules?.[0]?.schedule?.find((d: any) => d.workout)?.workout;
    if (workout) await alice.post('/api/schedule/toggle-done', { workoutId: workout.id });
    await alice.post('/api/schedule/take-it-easy', { days: 2, planId: null, reason: 'unwell' });
    await alice.post('/api/schedule/take-it-easy/end', {});
    await alice.post('/api/schedule/freeze', { planId: plan, reason: 'period', days: 1 });
    await alice.post('/api/profile/history', { date: today, title: 'Run', durationMinutes: 30 });
    await alice.post(`/api/plan/${plan}/duplicate`, {});
    await alice.post(`/api/plan/deactivate/${plan}`, {});
    await alice.delete(`/api/plan/${plan}`);

    // Someone else's things can't even be reached.
    expect((await alice.get(`/api/plan/${bobPlan}`)).statusCode).toBe(404);
    expect((await alice.delete(`/api/plan/${bobPlan}`)).statusCode).toBe(404);

    // Last, the album leaves Alice's library.
    await alice.delete('/api/external/playlist/PL1');

    expect(await bobsView()).toBe(before);
  });
});
