import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import db from '../../src/db.js';
import { buildTestApp, twoProfiles } from '../helpers.js';

/**
 * Your own activities are yours: other profiles don't see them, can't use them,
 * and removing one never touches anyone else's plans. A plan copied to someone
 * else brings the activity along as their own.
 */

let app: FastifyInstance;
let users: Awaited<ReturnType<typeof twoProfiles>>;

beforeAll(async () => {
  app = await buildTestApp();
  users = await twoProfiles(app);
});
afterAll(() => app.close());

const planWith = async (who: 'alice' | 'bob', activity: string) => (await users[who].post('/api/plan/create', {
  name: `${who} climbs`, workoutPattern: [1],
  days: [{ name: 'Climb', items: [{ type: 'activity', key: 'k1', text: 'Bouldering', activity, tags: {} }] }],
})).json().planId as string;
const activityOf = (planId: string) => (db.prepare('SELECT items FROM workouts WHERE plan_id = ?').get(planId) as any).items
  ? JSON.parse((db.prepare('SELECT items FROM workouts WHERE plan_id = ?').get(planId) as any).items)[0].activity
  : (db.prepare('SELECT activity FROM workouts WHERE plan_id = ?').get(planId) as any).activity;

describe('activities per profile', () => {
  it("keeps each profile's list and plans to itself", async () => {
    const mine = (await users.alice.post('/api/activities', { label: 'Climbing', icon: 'mountain' })).json();
    expect((await users.bob.get('/api/activities')).json().custom).toEqual([]);

    // Bob can't put Alice's activity on his plan; Alice can.
    expect(activityOf(await planWith('bob', mine.id))).toBeNull();
    const alicePlan = await planWith('alice', mine.id);
    expect(activityOf(alicePlan)).toBe(mine.id);

    // Bob's own "Climbing" is a different one; removing it leaves Alice's plan alone.
    const his = (await users.bob.post('/api/activities', { label: 'Climbing', icon: 'mountain' })).json();
    expect(his.id).not.toBe(mine.id);
    expect((await users.bob.delete(`/api/activities/${his.id}`)).statusCode).toBe(200);
    expect(activityOf(alicePlan)).toBe(mine.id);
    // And nobody can remove someone else's.
    expect((await users.bob.delete(`/api/activities/${mine.id}`)).statusCode).toBe(404);
  });
});
