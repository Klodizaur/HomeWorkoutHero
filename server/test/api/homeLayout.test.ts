import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { as, buildTestApp } from '../helpers.js';

/** Home's layout (section order, hidden sections) is kept per profile, and only sensible names get in. */

let app: FastifyInstance;
let api: ReturnType<typeof as>;

beforeAll(async () => { app = await buildTestApp(); api = as(app); });
afterAll(() => app.close());

describe('home layout', () => {
  it('starts unset, then keeps the order and hidden sections it was given', async () => {
    expect((await api.get('/api/settings')).json().home_layout).toBeNull();
    await api.post('/api/settings', { home_layout: { order: ['free_plans', 'today', 'upcoming'], hidden: ['recent'] } });
    expect((await api.get('/api/settings')).json().home_layout).toMatchObject({ order: ['free_plans', 'today', 'upcoming'], hidden: ['recent'] });
  });

  it('drops anything that is not a plain section name', async () => {
    await api.post('/api/settings', { home_layout: { order: ['today', '<script>', 42, 'x'.repeat(40)], hidden: 'recent' } });
    expect((await api.get('/api/settings')).json().home_layout).toMatchObject({ order: ['today'], hidden: [] });
  });

  it("keeps each section's settings, within what Home understands", async () => {
    await api.post('/api/settings', { home_layout: {
      order: ['today'], hidden: [],
      settings: { upcoming: { count: 5, layout: 'columns', plans: 'viewed' }, collection: { pinned: ['Yoga', 'yt:PL123', 7] }, plans: { mode: 'latest' }, breakdown: { range: 'month' } },
    } });
    expect((await api.get('/api/settings')).json().home_layout.settings).toEqual({
      upcoming: { count: 5, layout: 'columns', plans: 'viewed' }, collection: { pinned: ['Yoga', 'yt:PL123'] }, plans: { mode: 'latest' }, breakdown: { range: 'month' },
    });
    await api.post('/api/settings', { home_layout: { order: [], hidden: [], settings: { upcoming: { count: 999, layout: 'evil', plans: 'evil' }, plans: { mode: 'evil' } } } });
    expect((await api.get('/api/settings')).json().home_layout.settings).toMatchObject({ upcoming: { count: 2, layout: 'rows', plans: 'both' }, plans: { mode: 'favourites' } });
  });
});
