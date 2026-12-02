import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import db from '../../src/db.js';
import { as, buildTestApp, seedVideo } from '../helpers.js';

/**
 * Who made a YouTube video travels with it: shown on the plan, written into
 * plan files, and kept when someone imports one.
 */

let app: FastifyInstance;
let api: ReturnType<typeof as>;

beforeAll(async () => {
  app = await buildTestApp();
  api = as(app);
  seedVideo({ id: 'yt1', filename: 'Morning stretch', source: 'youtube', externalId: 'abcdefghijk' });
  db.prepare("UPDATE videos SET channel_name = 'FitnessBlender', channel_url = 'https://www.youtube.com/@fitnessblender' WHERE id = 'yt1'").run();
});
afterAll(() => app.close());

describe('video credits', () => {
  it('shows the channel on the plan, and carries it through a plan file', async () => {
    const planId = (await api.post('/api/plan/create', { name: 'Stretchy', workoutPattern: [1], days: [{ name: 'D1', videoIds: ['yt1'] }] })).json().planId;
    const plan = (await api.get(`/api/plan/${planId}`)).json();
    expect(plan.days[0].videos[0]).toMatchObject({ channel_name: 'FitnessBlender', channel_url: 'https://www.youtube.com/@fitnessblender' });

    const file = (await api.get(`/api/plan/export?ids=${planId}`)).json();
    expect(file.plans[0].workouts[0].videos[0]).toMatchObject({ channelName: 'FitnessBlender', channelUrl: 'https://www.youtube.com/@fitnessblender' });

    // Someone without the video gets it with its credit.
    file.plans[0].workouts[0].videos[0].externalId = 'zyxwvutsrqp';
    file.plans[0].workouts[0].videos[0].channelUrl = 'javascript:alert(1)';
    const imported = (await api.post('/api/plan/import', { file })).json().planIds[0];
    const copy = (await api.get(`/api/plan/${imported}`)).json();
    expect(copy.days[0].videos[0]).toMatchObject({ channel_name: 'FitnessBlender', channel_url: null });
  });
});
