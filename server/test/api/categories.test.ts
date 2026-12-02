import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, twoProfiles } from '../helpers.js';

/**
 * Your own plan categories: the ones you add and the ones your plans use
 * (an imported plan's included), offered again for every plan; renamed with
 * their plans, deleted without losing them. Each profile has its own.
 */

let app: FastifyInstance;
let users: Awaited<ReturnType<typeof twoProfiles>>;

beforeAll(async () => {
  app = await buildTestApp();
  users = await twoProfiles(app);
});
afterAll(() => app.close());

const names = async (who: 'alice' | 'bob') => ((await users[who].get('/api/categories')).json().custom as { name: string; plans: number }[]);
const planWith = async (category: string | null) => (await users.alice.post('/api/plan/create', {
  name: `In ${category}`, category, workoutPattern: [1], days: [{ name: 'D', items: [{ type: 'placeholder', key: 'p', text: 'Later', tags: {} }] }],
})).json().planId as string;
const categoryOf = async (id: string) => (await users.alice.get(`/api/plan/${id}`)).json().plan.category;

describe('your categories', () => {
  it('lists the ones you add and the ones your plans use, but not the built-in ones', async () => {
    await users.alice.post('/api/categories', { name: '  Christmas ' });
    expect((await users.alice.post('/api/categories', { name: 'christmas' })).json().name).toBe('Christmas');
    expect((await users.alice.post('/api/categories', { name: 'Strength' })).statusCode).toBe(400);
    await planWith('Weekend');
    await planWith('strength');
    expect(await names('alice')).toEqual([{ name: 'Christmas', plans: 0 }, { name: 'Weekend', plans: 1 }]);
    expect(await names('bob')).toEqual([]);
  });

  it('renames with its plans, and deleting leaves the plans uncategorised', async () => {
    const plan = await planWith('Weekend');
    await users.alice.put('/api/categories', { from: 'Weekend', to: 'Family' });
    expect(await categoryOf(plan)).toBe('Family');
    expect((await names('alice')).map(c => c.name)).toEqual(['Christmas', 'Family']);

    const res = (await users.alice.delete('/api/categories', { name: 'Family' })).json();
    expect(res.moved).toBe(2);
    expect(await categoryOf(plan)).toBeNull();
    expect((await names('alice')).map(c => c.name)).toEqual(['Christmas']);
  });
});
