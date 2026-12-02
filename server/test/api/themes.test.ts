import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import db from '../../src/db.js';
import { buildTestApp, seedVideo, twoProfiles } from '../helpers.js';

/**
 * Themes (Christmas, a film or game a workout is built around) are their own
 * kind of tag, apart from training types: picked and saved on their own, a
 * training type made before themes existed can be moved over, and they travel
 * with a shared plan.
 */

let app: FastifyInstance;
let users: Awaited<ReturnType<typeof twoProfiles>>;

const ownTags = (profileId: string, videoId: string) =>
  db.prepare(`
    SELECT COALESCE(pv.training_type, v.training_type) AS training_type, COALESCE(pv.themes, v.themes) AS themes
    FROM videos v JOIN profile_videos pv ON pv.video_id = v.id AND pv.profile_id = ? WHERE v.id = ?
  `).get(profileId, videoId) as { training_type: string | null; themes: string | null };

beforeAll(async () => {
  app = await buildTestApp();
  users = await twoProfiles(app);
  seedVideo({ id: 'swamp', filename: 'Swamp dance', source: 'youtube', externalId: 'yt-swamp', trainingType: ['Dance'] });
});

afterAll(() => app.close());

describe('themes', () => {
  it('saves built-in and own themes on a video, apart from its training types', async () => {
    expect((await users.alice.post('/api/library/tags', { kind: 'theme', label: 'Ogres' })).json().value).toBe('Ogres');
    const res = await users.alice.patch('/api/library/videos/swamp', {
      description: '', equipment: [], training_type: ['Dance'], body_parts: [], themes: ['christmas', 'Ogres', 'made-up'], intensity: '',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ training_type: ['Dance'], themes: ['christmas', 'Ogres'] });
  });

  it('leaves themes alone when an edit does not send them', async () => {
    await users.alice.patch('/api/library/videos/swamp', { description: 'x', equipment: [], training_type: ['Dance'], body_parts: [], intensity: '' });
    expect(JSON.parse(ownTags(users.aliceId, 'swamp').themes || '[]')).toEqual(['christmas', 'Ogres']);
  });

  it('moves a training type that is really a theme, videos and all', async () => {
    await users.alice.post('/api/library/tags', { kind: 'training_type', label: 'Shrek' });
    await users.alice.post('/api/library/videos/bulk-tags', { ids: ['swamp'], add: { training_type: ['Shrek'] } });

    const moved = await users.alice.post('/api/library/tags/move', { value: 'Shrek', from: 'training_type', to: 'theme' });

    expect(moved.statusCode).toBe(200);
    expect(moved.json()).toMatchObject({ value: 'Shrek', videos: 1 });
    expect(moved.json().custom.training_type).not.toContain('Shrek');
    expect(moved.json().custom.theme).toContain('Shrek');
    const tags = ownTags(users.aliceId, 'swamp');
    expect(JSON.parse(tags.training_type || '[]')).toEqual(['Dance']);
    expect(JSON.parse(tags.themes || '[]')).toEqual(['christmas', 'Ogres', 'Shrek']);
  });

  it('merges a training type into a theme of the same name by itself', async () => {
    await users.alice.post('/api/library/tags', { kind: 'training_type', label: 'Grinch' });
    await users.alice.post('/api/library/videos/bulk-tags', { ids: ['swamp'], add: { training_type: ['Grinch'] } });
    // Making the theme is all it takes: the training type folds into it.
    await users.alice.post('/api/library/tags', { kind: 'theme', label: 'grinch' });

    const custom = (await users.alice.get('/api/library/tags')).json().custom;
    expect(custom.training_type).not.toContain('Grinch');
    // The theme keeps the name it was made with.
    expect(custom.theme).toContain('grinch');
    const tags = ownTags(users.aliceId, 'swamp');
    expect(JSON.parse(tags.training_type || '[]')).not.toContain('Grinch');
    expect(JSON.parse(tags.themes || '[]')).toContain('grinch');
  });

  it('turns a training type named like a built-in theme into that theme', async () => {
    await users.alice.post('/api/library/tags', { kind: 'training_type', label: 'Halloween' });
    await users.alice.post('/api/library/videos/bulk-tags', { ids: ['swamp'], add: { training_type: ['Halloween'] } });
    const custom = (await users.alice.get('/api/library/tags')).json().custom;
    expect(custom.training_type).not.toContain('Halloween');
    expect(JSON.parse(ownTags(users.aliceId, 'swamp').themes || '[]')).toContain('halloween');
  });

  it("won't move a tag that isn't the profile's own", async () => {
    const res = await users.alice.post('/api/library/tags/move', { value: 'Dance', from: 'training_type', to: 'theme' });
    expect(res.statusCode).toBe(400);
  });

  it('a file from before themes brings a theme back as a theme, not a training type', async () => {
    // Alice moved Shrek to Themes above; this file still lists it as a training type.
    const file = {
      format: 'homeworkouthero.plan', version: 1, exportedAt: '2026-01-01T00:00:00.000Z', appVersion: 'old',
      plans: [{ name: 'Old swamp', category: null, description: null, workoutPattern: null, backgroundBlur: 0,
        workouts: [{ name: 'Day 1', sequenceOrder: 0, videos: [{ source: 'youtube', title: 'Swamp dance', externalId: 'yt-swamp', trainingType: ['Dance', 'Shrek'] }] }] }],
    };
    expect((await users.alice.post('/api/plan/import', { file })).statusCode).toBe(200);

    const custom = (await users.alice.get('/api/library/tags')).json().custom;
    expect(custom.training_type).not.toContain('Shrek');
    const tags = ownTags(users.aliceId, 'swamp');
    expect(JSON.parse(tags.training_type || '[]')).toEqual(['Dance']);
    expect(JSON.parse(tags.themes || '[]')).toContain('Shrek');
  });

  it('travels with a shared plan, own themes and all', async () => {
    const created = await users.alice.post('/api/plan/create', { name: 'Swamp', startDate: '2026-01-05', days: [{ name: 'Day 1', videoIds: ['swamp'] }] });
    const planId = created.json().planId ?? created.json().id;
    const file = (await users.alice.get(`/api/plan/export?ids=${planId}`)).json();
    expect(file.plans[0].workouts[0].videos[0].themes).toEqual(expect.arrayContaining(['christmas', 'Ogres', 'Shrek']));

    const imported = await users.bob.post('/api/plan/import', { file });
    expect(imported.statusCode).toBe(200);

    // Bob had neither the video nor the tags: the video arrives themed, and his
    // own list gains the themes it uses that aren't built in.
    const row = db.prepare('SELECT id FROM videos WHERE external_id = ? AND id <> ?').get('yt-swamp', 'swamp') as { id: string } | undefined;
    const videoId = row?.id ?? 'swamp';
    expect(JSON.parse(ownTags(users.bobId, videoId).themes || '[]')).toEqual(expect.arrayContaining(['christmas', 'Ogres', 'Shrek']));
    const bobTags = (await users.bob.get('/api/library/tags')).json().custom;
    expect(bobTags.theme).toEqual(expect.arrayContaining(['Ogres', 'Shrek']));
    expect(bobTags.training_type).not.toContain('Shrek');
  });
});
