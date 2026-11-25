import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import db from '../../src/db.js';
import { as, buildTestApp, seedVideo } from '../helpers.js';
import { clearFreePlanCache } from '../../src/routes/freePlans.js';

/**
 * A plan carries its videos' tags: custom ones and the difficulty level too.
 * Whoever imports it gets those tags shown (custom tags they hadn't got are
 * added to their list), and a video they already have gains the tags it was
 * missing without losing any of its own.
 */

let app: FastifyInstance;
let api: ReturnType<typeof as>;

beforeAll(async () => {
  app = await buildTestApp();
  api = as(app);
});

afterAll(() => app.close());

const yt = (externalId: string, over: Record<string, unknown> = {}) => ({
  source: 'youtube', externalId, title: `Video ${externalId}`, externalUrl: `https://www.youtube.com/watch?v=${externalId}`, durationSeconds: 600, ...over,
});
const fileWith = (videos: Record<string, unknown>[], name = 'Tagged plan') => ({
  format: 'homeworkouthero.plan', version: 1, exportedAt: '2026-11-25T00:00:00.000Z', appVersion: '2.3.0',
  plans: [{ name, category: null, description: null, workoutPattern: [1], backgroundBlur: 0,
    workouts: [{ name: 'Day', sequenceOrder: 0, videos }] }],
});
const customTags = async () => (await api.get('/api/library/tags')).json().custom;
const videoRow = (externalId: string) =>
  db.prepare('SELECT equipment, training_type, body_parts, intensity, level FROM videos WHERE external_id = ?').get(externalId) as any;
const shown = async (externalId: string) =>
  ((await api.get('/api/library/videos')).json() as any[]).find(v => v.external_id === externalId);

describe('tags in plan files', () => {
  it('export a custom tag and the level with each video', async () => {
    await api.post('/api/library/tags', { kind: 'training_type', label: 'Glute burn' });
    seedVideo({ id: 'v-own', filename: 'Glutes', source: 'youtube', externalId: 'aaaaaaaaaaa', trainingType: ['Strength', 'Glute burn'] });
    db.prepare("UPDATE videos SET level = 'beginner' WHERE id = 'v-own'").run();
    const plan = (await api.post('/api/plan/create', { name: 'Mine', days: [{ name: 'D', videoIds: ['v-own'] }] })).json().planId;

    const file = (await api.get(`/api/plan/export?ids=${plan}`)).json();
    expect(file.plans[0].workouts[0].videos[0]).toMatchObject({ trainingType: ['Strength', 'Glute burn'], level: 'beginner' });
  });

  it("bring custom tags along to a machine that hasn't got them, and show them", async () => {
    // Another computer: it has never heard of "Hip opener" or "Booty band".
    expect((await customTags()).training_type).not.toContain('Hip opener');
    const res = await api.post('/api/plan/import', {
      file: fileWith([yt('bbbbbbbbbbb', {
        trainingType: ['Yoga', 'Hip opener', 'dance', ''],   // "dance" is the built-in "Dance"; '' is nothing
        bodyParts: ['hips'],
        equipment: ['Booty band', 'x'.repeat(80)],           // too long to be a tag: dropped
        intensity: 'low', level: 'intermediate',
      })]),
    });
    expect(res.statusCode).toBe(200);

    expect(videoRow('bbbbbbbbbbb')).toMatchObject({
      training_type: JSON.stringify(['Yoga', 'Hip opener', 'Dance']),
      equipment: JSON.stringify(['Booty band']),
      body_parts: JSON.stringify(['hips']),
      intensity: 'low', level: 'intermediate',
    });
    const custom = await customTags();
    expect(custom.training_type).toContain('Hip opener');
    expect(custom.training_type).not.toContain('dance');
    expect(custom.equipment).toContain('Booty band');
    // And the library shows them, rather than filtering them out as unknown.
    expect(await shown('bbbbbbbbbbb')).toMatchObject({ training_type: ['Yoga', 'Hip opener', 'Dance'], equipment: ['Booty band'], level: 'intermediate' });
  });

  it("add only the tags a video they already have is missing, never removing or changing theirs", async () => {
    seedVideo({ id: 'v-theirs', filename: 'Theirs', source: 'youtube', externalId: 'ccccccccccc', trainingType: ['Cardio'], bodyParts: ['legs'], intensity: 'low' });
    await api.post('/api/plan/import', {
      file: fileWith([yt('ccccccccccc', {
        trainingType: ['Cardio', 'HIIT', 'Sweaty'],
        bodyParts: ['core'],
        equipment: ['mat'],
        intensity: 'high',            // theirs says low: theirs stays
        level: 'advanced',            // theirs has none: filled in
      })], 'Second plan'),
    });
    expect(videoRow('ccccccccccc')).toMatchObject({
      training_type: JSON.stringify(['Cardio', 'HIIT', 'Sweaty']),
      body_parts: JSON.stringify(['legs', 'core']),
      equipment: JSON.stringify(['mat']),
      intensity: 'low',
      level: 'advanced',
    });
    // Still one row for that video: reused, not duplicated.
    expect((db.prepare("SELECT COUNT(*) AS n FROM videos WHERE external_id = 'ccccccccccc'").get() as any).n).toBe(1);
  });

  it("don't let one file flood the tag list", async () => {
    const many = Array.from({ length: 80 }, (_, i) => `Made up tag ${i}`);
    await api.post('/api/plan/import', { file: fileWith([yt('ddddddddddd', { trainingType: many })], 'Spam') });
    const added = (await customTags()).training_type.filter((t: string) => t.startsWith('Made up tag'));
    expect(added.length).toBe(60);
  });

  it('come along when a plan is added from Free plans too', async () => {
    const plan = fileWith([yt('eeeeeeeeeee', { trainingType: ['Wall pilates'], level: 'beginner' })], 'From the feed');
    const index = { version: 1, plans: [{
      slug: 'from-the-feed', name: 'From the feed', category: null, description: null, summary: { en: 'x' },
      credits: [{ name: 'Someone', url: 'https://www.youtube.com/@someone' }], author: null, added: '2026-11-25',
      file: 'plans/from-the-feed/plan.json', cover: null,
      stats: { workouts: 1, videos: 1, sessionMinutes: 10, weeks: 1, rhythm: [1] },
      tags: { trainingType: [], bodyParts: [], equipment: [], intensity: [] },
    }] };
    const feed = http.createServer((req, res) => {
      const body = req.url === '/f/index.json' ? index : req.url === '/f/plans/from-the-feed/plan.json' ? plan : null;
      res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/json' });
      res.end(body ? JSON.stringify(body) : '');
    });
    await new Promise<void>(resolve => feed.listen(0, '127.0.0.1', resolve));
    process.env.HWH_PLANS_FEED = `http://127.0.0.1:${(feed.address() as AddressInfo).port}/f`;
    clearFreePlanCache();
    try {
      expect((await api.post('/api/free-plans/from-the-feed/import', {})).statusCode).toBe(200);
      expect(videoRow('eeeeeeeeeee')).toMatchObject({ training_type: JSON.stringify(['Wall pilates']), level: 'beginner' });
      expect((await customTags()).training_type).toContain('Wall pilates');
    } finally {
      delete process.env.HWH_PLANS_FEED;
      clearFreePlanCache();
      await new Promise(resolve => feed.close(resolve));
    }
  });
});
