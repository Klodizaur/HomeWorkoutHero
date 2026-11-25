import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { as, buildTestApp } from '../helpers.js';
import { clearFreePlanCache } from '../../src/routes/freePlans.js';

/**
 * Free plans come from a feed (the HomeWorkoutHero_Plans repo, behind the
 * website). Here a tiny local server plays the feed, so nothing goes online.
 */

const planFile = {
  format: 'homeworkouthero.plan',
  version: 1,
  exportedAt: '2026-11-24T00:00:00.000Z',
  appVersion: '2.3.0',
  plans: [{
    name: 'Take it easy',
    category: 'mobility',
    description: 'Gentle days.',
    workoutPattern: [1, 0],
    backgroundBlur: 0,
    workouts: [
      { name: 'Stretch', sequenceOrder: 0, videos: [{ source: 'youtube', externalId: 'abcdefghijk', title: 'Easy stretch', durationSeconds: 600, trainingType: ['Stretching'] }] },
      { name: 'Walk outside', sequenceOrder: 1, videos: [], placeholder: true, kind: 'activity', minutes: 30 },
    ],
  }],
};

const index = {
  version: 1,
  plans: [{
    slug: 'take-it-easy', name: 'Take it easy', category: 'mobility', description: 'Gentle days.',
    summary: { en: 'Gentle.', pl: 'Łagodnie.' }, credits: [{ name: 'Someone', url: 'https://www.youtube.com/@someone' }],
    author: 'Home Workout Hero', added: '2026-11-24', file: 'plans/take-it-easy/plan.json', cover: null,
    stats: { workouts: 2, videos: 1, sessionMinutes: 10, weeks: 1, rhythm: [1, 0] },
    tags: { trainingType: ['Stretching'], bodyParts: [], equipment: [], intensity: [] },
    preview: ['abcdefghijk', 'not an id!'],
  }],
};

let feed: http.Server;
let feedUp = true;
let requests: string[] = [];
let app: FastifyInstance;
let api: ReturnType<typeof as>;

beforeAll(async () => {
  feed = http.createServer((req, res) => {
    requests.push(req.url || '');
    if (!feedUp) { res.writeHead(503); res.end(); return; }
    const body = req.url === '/plans-feed/index.json' ? index
      : req.url === '/plans-feed/plans/take-it-easy/plan.json' ? planFile
      : null;
    if (!body) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>(resolve => feed.listen(0, '127.0.0.1', resolve));
  process.env.HWH_PLANS_FEED = `http://127.0.0.1:${(feed.address() as AddressInfo).port}/plans-feed/`;
  app = await buildTestApp();
  api = as(app);
});

afterAll(async () => {
  delete process.env.HWH_PLANS_FEED;
  await app.close();
  await new Promise(resolve => feed.close(resolve));
});

beforeEach(() => {
  clearFreePlanCache();
  feedUp = true;
  requests = [];
});

describe('free plans', () => {
  it('lists the published plans, and fetches the list once for a quick second look', async () => {
    const first = await api.get('/api/free-plans');
    expect(first.statusCode).toBe(200);
    expect(first.json().plans).toMatchObject([{ slug: 'take-it-easy', name: 'Take it easy', ownPlanId: null, coverUrl: null, preview: ['abcdefghijk'] }]);
    await api.get('/api/free-plans');
    expect(requests.filter(u => u.endsWith('index.json'))).toHaveLength(1);
  });

  it('previews a plan day by day, placeholders and all', async () => {
    const res = await api.get('/api/free-plans/take-it-easy');
    expect(res.statusCode).toBe(200);
    const { days, rhythm } = res.json();
    expect(rhythm).toEqual([1, 0]);
    expect(days).toEqual([
      expect.objectContaining({ placeholder: false, videos: [expect.objectContaining({ title: 'Easy stretch', externalId: 'abcdefghijk', durationSeconds: 600 })] }),
      expect.objectContaining({ name: 'Walk outside', placeholder: true, kind: 'activity', minutes: 30, videos: [] }),
    ]);
  });

  it('adds a plan to the profile, which the list then knows about', async () => {
    const res = await api.post('/api/free-plans/take-it-easy/import', {});
    expect(res.statusCode).toBe(200);
    const { planId, name } = res.json();
    expect(name).toBe('Take it easy');

    const plan = (await api.get(`/api/plan/${planId}`)).json();
    expect(plan.days.map((d: any) => [d.placeholder, d.kind, d.videos.length])).toEqual([[false, null, 1], [true, 'activity', 0]]);
    expect((await api.get('/api/free-plans')).json().plans[0].ownPlanId).toBe(planId);
  });

  it('says so plainly when the feed is offline or the plan is gone', async () => {
    feedUp = false;
    const offline = await api.get('/api/free-plans');
    expect(offline.statusCode).toBe(502);
    expect(offline.json().code).toBe('feed_unreachable');

    feedUp = true;
    expect((await api.get('/api/free-plans/no-such-plan')).statusCode).toBe(404);
    expect((await api.post('/api/free-plans/../etc/import', {})).statusCode).toBe(404);
  });

  it("remember per profile whether the Plans page's Free plans strip was closed", async () => {
    expect((await api.get('/api/settings')).json().free_plans_hidden).toBe(false);
    await api.post('/api/settings', { free_plans_hidden: true });
    expect((await api.get('/api/settings')).json().free_plans_hidden).toBe(true);
    await api.post('/api/settings', { free_plans_hidden: false });
    expect((await api.get('/api/settings')).json().free_plans_hidden).toBe(false);
  });
});
