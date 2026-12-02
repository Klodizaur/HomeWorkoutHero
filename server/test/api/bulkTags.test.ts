import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import db from '../../src/db.js';
import { as, buildTestApp, profileTags, seedVideo, twoProfiles } from '../helpers.js';

/**
 * Tagging many videos at once: tags to add go on every video that hasn't got
 * them, tags to remove come off, and everything else stays as it was on each.
 */

let app: FastifyInstance;
let api: ReturnType<typeof as>;

beforeAll(async () => {
  app = await buildTestApp();
  api = as(app);
  seedVideo({ id: 'a', filename: 'A.mp4', trainingType: ['Yoga'], bodyParts: ['core'], equipment: ['mat'] });
  seedVideo({ id: 'b', filename: 'B.mp4', trainingType: ['Cardio', 'HIIT'], bodyParts: [] });
  seedVideo({ id: 'c', filename: 'C.mp4', trainingType: [] });
});
afterAll(() => app.close());

// No level is stored as '' or null: the same thing.
const row = (id: string) => { const { id: _id, description: _d, ...tags } = profileTags('v.id = ?', [id])!; return { ...tags, level: tags.level || null } as any; };

describe('bulk tags', () => {
  it('adds and removes across the chosen videos, leaving the rest of their tags alone', async () => {
    const res = await api.post('/api/library/videos/bulk-tags', {
      ids: ['a', 'b'],
      add: { training_type: ['Stretching', 'not a tag'], body_parts: ['legs'] },
      remove: { training_type: ['HIIT'] },
      intensity: 'low',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().updated).toBe(2);
    expect(row('a')).toMatchObject({ training_type: '["Yoga","Stretching"]', body_parts: '["core","legs"]', equipment: '["mat"]', intensity: 'low' });
    expect(row('b')).toMatchObject({ training_type: '["Cardio","Stretching"]', body_parts: '["legs"]', intensity: 'low' });
    expect(row('c').training_type).toBe('[]');   // not chosen: untouched
  });

  it('leaves intensity and level as they are unless sent; an empty one clears', async () => {
    await api.post('/api/library/videos/bulk-tags', { ids: ['a'], level: 'beginner' });
    expect(row('a')).toMatchObject({ intensity: 'low', level: 'beginner' });
    await api.post('/api/library/videos/bulk-tags', { ids: ['a'], intensity: '' });
    expect(row('a')).toMatchObject({ intensity: '', level: 'beginner' });
  });

  it('can be undone: it says how the videos were, and putting that back restores them', async () => {
    const was = [row('a'), row('b')];
    const res = (await api.post('/api/library/videos/bulk-tags', {
      ids: ['a', 'b'], add: { equipment: ['dumbbells'] }, remove: { training_type: ['Yoga'] }, intensity: 'high', level: 'advanced',
    })).json();
    expect(res.before.map((b: any) => b.id)).toEqual(['a', 'b']);
    expect(row('a').intensity).toBe('high');
    const undo = await api.post('/api/library/videos/restore-tags', { videos: res.before });
    expect(undo.json().restored).toBe(2);
    expect([row('a'), row('b')]).toEqual(was);
  });

  it('stars many at once, and says which ones changed so undo flips only those', async () => {
    await api.put('/api/library/videos/a/favorite', { favorite: true });
    const res = (await api.post('/api/library/videos/bulk-favorite', { ids: ['a', 'b', 'c'], favorite: true })).json();
    expect(res.changed).toEqual(['b', 'c']);
    const fav = (id: string) => (db.prepare('SELECT is_favorite FROM profile_videos WHERE video_id = ?').get(id) as any).is_favorite;
    expect([fav('a'), fav('b'), fav('c')]).toEqual([1, 1, 1]);
    await api.post('/api/library/videos/bulk-favorite', { ids: res.changed, favorite: false });
    expect([fav('a'), fav('b'), fav('c')]).toEqual([1, 0, 0]);
    expect((await api.post('/api/library/videos/bulk-favorite', { ids: ['a'] })).statusCode).toBe(400);
  });

  it('counts how many videos carry each tag, for ordering the pickers by use', async () => {
    const { usage } = (await api.get('/api/library/tags')).json();
    const types = ['a', 'b', 'c'].flatMap(id => JSON.parse(row(id).training_type) as string[]);
    for (const tag of new Set(types)) expect(usage.training_type[tag]).toBe(types.filter(v => v === tag).length);
    expect(usage.equipment.mat).toBe(1);
  });

  it("only touches videos in this profile's library", async () => {
    const { alice, bob } = await twoProfiles(app);
    const res = await bob.post('/api/library/videos/bulk-tags', { ids: ['a', 'b'], add: { equipment: ['dumbbells'] } });
    expect(res.json().updated).toBe(0);
    expect(row('a').equipment).toBe('["mat"]');
    expect((await alice.post('/api/library/videos/bulk-tags', { ids: [] })).statusCode).toBe(400);
    expect((await bob.post('/api/library/videos/restore-tags', { videos: [{ id: 'a', equipment: [] }] })).json().restored).toBe(0);
    expect(row('a').equipment).toBe('["mat"]');
  });
});
