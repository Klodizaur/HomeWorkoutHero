import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import db from '../../src/db.js';
import { buildTestApp, profileTags, seedVideo, twoProfiles } from '../helpers.js';

/**
 * Tags belong to the person who sets them. Two profiles can have the same
 * video in their libraries; each tags it their own way, has their own custom
 * tags, and deleting one of yours never touches anyone else's.
 */

let app: FastifyInstance;
let users: Awaited<ReturnType<typeof twoProfiles>>;
const tagsOf = (profileId: string) => {
  const row = profileTags("v.id = 'shared'", [], profileId)!;
  return { type: JSON.parse(row.training_type || '[]'), gear: JSON.parse(row.equipment || '[]'), intensity: row.intensity };
};

beforeAll(async () => {
  app = await buildTestApp();
  users = await twoProfiles(app);
  seedVideo({ id: 'shared', filename: 'Shared.mp4', trainingType: ['Cardio'] }, [users.aliceId, users.bobId]);
});
afterAll(() => app.close());

describe('tags per profile', () => {
  it('starts everyone from the video as it comes, then keeps each profile\'s edits to itself', async () => {
    expect(tagsOf(users.aliceId).type).toEqual(['Cardio']);
    await users.alice.patch('/api/library/videos/shared', { description: '', training_type: ['Cardio', 'Yoga'], equipment: ['mat'], intensity: 'low' });
    expect(tagsOf(users.aliceId)).toEqual({ type: ['Cardio', 'Yoga'], gear: ['mat'], intensity: 'low' });
    expect(tagsOf(users.bobId)).toEqual({ type: ['Cardio'], gear: [], intensity: '' });

    await users.bob.post('/api/library/videos/bulk-tags', { ids: ['shared'], add: { training_type: ['HIIT'] } });
    expect(tagsOf(users.bobId).type).toEqual(['Cardio', 'HIIT']);
    expect(tagsOf(users.aliceId).type).toEqual(['Cardio', 'Yoga']);
  });

  it('gives each profile its own custom tags, and deleting one only touches yours', async () => {
    await users.alice.post('/api/library/tags', { kind: 'training_type', label: 'Salsa' });
    await users.bob.post('/api/library/tags', { kind: 'training_type', label: 'Salsa' });
    await users.alice.post('/api/library/tags', { kind: 'training_type', label: 'Alice only' });
    expect((await users.bob.get('/api/library/tags')).json().custom.training_type).toEqual(['Salsa']);

    await users.alice.post('/api/library/videos/bulk-tags', { ids: ['shared'], add: { training_type: ['Salsa'] } });
    await users.bob.post('/api/library/videos/bulk-tags', { ids: ['shared'], add: { training_type: ['Salsa', 'Alice only'] } });
    // Bob can't use a tag only Alice has.
    expect(tagsOf(users.bobId).type).toEqual(['Cardio', 'HIIT', 'Salsa']);

    const res = await users.alice.delete('/api/library/tags', { kind: 'training_type', value: 'Salsa' });
    expect(res.json().videos).toBe(1);
    expect(tagsOf(users.aliceId).type).toEqual(['Cardio', 'Yoga']);
    expect((await users.alice.get('/api/library/tags')).json().custom.training_type).toEqual(['Alice only']);
    // Bob's list and his video keep theirs.
    expect(tagsOf(users.bobId).type).toEqual(['Cardio', 'HIIT', 'Salsa']);
    expect((await users.bob.get('/api/library/tags')).json().custom.training_type).toEqual(['Salsa']);
  });

  it("keeps each profile's description and album name to itself", async () => {
    seedVideo({ id: 'yt-a', filename: 'A', source: 'youtube', externalId: 'aaaaaaaaaaa', description: 'As it comes' }, [users.aliceId, users.bobId]);
    seedVideo({ id: 'yt-b', filename: 'B', source: 'youtube', externalId: 'bbbbbbbbbbb' }, [users.aliceId, users.bobId]);
    db.prepare("UPDATE videos SET external_playlist_id = 'PL1', external_playlist_title = 'Morning moves' WHERE id IN ('yt-a', 'yt-b')").run();
    const video = async (who: 'alice' | 'bob', id: string) =>
      ((await users[who].get('/api/library/videos')).json() as any[]).find(v => v.id === id);

    await users.alice.patch('/api/library/videos/yt-a', { description: 'My own words', training_type: [] });
    expect((await video('alice', 'yt-a')).description).toBe('My own words');
    expect((await video('bob', 'yt-a')).description).toBe('As it comes');

    const renamed = await users.bob.patch('/api/external/playlist/PL1', { title: "Bob's mornings" });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect((await video('bob', 'yt-b')).external_playlist_title).toBe("Bob's mornings");
    expect((await video('alice', 'yt-b')).external_playlist_title).toBe('Morning moves');
  });
});
