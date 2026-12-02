import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import db from '../../src/db.js';
import { buildTestApp, seedVideo, twoProfiles } from '../helpers.js';

/**
 * Picking several plans at once on the Plans page: put them in a category, or
 * delete them, and take either back. Only your own plans are ever touched.
 */

let app: FastifyInstance;
let users: Awaited<ReturnType<typeof twoProfiles>>;
const today = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();

beforeAll(async () => {
  app = await buildTestApp();
  users = await twoProfiles(app);
  seedVideo({ id: 'v1', filename: 'V1.mp4' }, [users.aliceId, users.bobId]);
});
afterAll(() => app.close());

const make = async (who: 'alice' | 'bob', name: string) => (await users[who].post('/api/plan/create', {
  name, workoutPattern: [1], days: [{ name: 'D1', videoIds: ['v1'] }, { name: 'D2', videoIds: ['v1'] }],
})).json().planId as string;
const planIds = async (who: 'alice' | 'bob') => ((await users[who].get('/api/plan')).json() as any[]).map(p => p.id);

describe('many plans at once', () => {
  it("moves plans into a category and back, leaving anyone else's alone", async () => {
    const a = await make('alice', 'A');
    const b = await make('alice', 'B');
    const bobs = await make('bob', 'Bob');
    await users.alice.post('/api/plan/bulk-category', { ids: [b], category: 'Kids' });
    const res = (await users.alice.post('/api/plan/bulk-category', { ids: [a, b, bobs], category: '  Christmas ' })).json();
    expect(res.moved).toBe(2);
    const cat = (id: string) => (db.prepare('SELECT category FROM workout_plans WHERE id = ?').get(id) as any).category;
    expect([cat(a), cat(b), cat(bobs)]).toEqual(['Christmas', 'Christmas', null]);
    await users.alice.post('/api/plan/bulk-category', { plans: res.before });
    expect([cat(a), cat(b)]).toEqual([null, 'Kids']);
  });

  it('deletes plans with their days and ticks, and undo brings it all back', async () => {
    const plan = await make('alice', 'Ticked');
    await users.alice.post(`/api/plan/activate/${plan}`, { startDate: today });
    const sched = (await users.alice.get('/api/schedule')).json();
    const workout = sched.schedules[0].schedule.find((d: any) => d.workout).workout;
    await users.alice.post('/api/schedule/toggle-done', { workoutId: workout.id });
    const bobs = await make('bob', 'Bob keeps');

    const res = (await users.alice.post('/api/plan/bulk-delete', { ids: [plan, bobs] })).json();
    expect(res.deleted).toBe(1);
    expect(await planIds('alice')).not.toContain(plan);
    expect(await planIds('bob')).toContain(bobs);
    // Bob can't undo Alice's delete.
    expect((await users.bob.post('/api/plan/undo-delete', { token: res.undo })).statusCode).toBe(410);

    expect((await users.alice.post('/api/plan/undo-delete', { token: res.undo })).json().restored).toBe(1);
    const back = (await users.alice.get(`/api/plan/${plan}`)).json();
    expect(back.days).toHaveLength(2);
    const again = (await users.alice.get('/api/schedule')).json();
    expect(again.schedules[0].schedule.find((d: any) => d.workout?.id === workout.id)?.workout.isCompleted).toBe(true);
    // Once only.
    expect((await users.alice.post('/api/plan/undo-delete', { token: res.undo })).statusCode).toBe(410);
  });
});
