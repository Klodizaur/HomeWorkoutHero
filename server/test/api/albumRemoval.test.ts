import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import db from '../../src/db.js';
import { buildTestApp, seedVideo, twoProfiles } from '../helpers.js';

/**
 * Removing an imported album never takes a video out from under a plan: one
 * the plan uses stays (out of the Library, still playable in the plan); the
 * rest go.
 */
let app: FastifyInstance;
let users: Awaited<ReturnType<typeof twoProfiles>>;

beforeAll(async () => {
  app = await buildTestApp();
  users = await twoProfiles(app);
  for (const id of ['in-plan', 'not-in-plan']) {
    seedVideo({ id, filename: id, source: 'youtube', externalId: `yt-${id}` });
    db.prepare("UPDATE videos SET external_playlist_id = 'PL-album', external_playlist_title = 'Album' WHERE id = ?").run(id);
  }
  const created = await users.alice.post('/api/plan/create', { name: 'Runs', startDate: '2026-01-05', days: [{ name: 'Day 1', videoIds: ['in-plan'] }] });
  expect(created.statusCode).toBe(200);
});

afterAll(() => app.close());

describe('removing an album', () => {
  it("keeps the videos a plan uses and drops the rest", async () => {
    const res = await users.alice.delete('/api/external/playlist/PL-album');
    expect(res.statusCode).toBe(200);

    expect(db.prepare("SELECT 1 FROM videos WHERE id = 'in-plan'").get()).toBeTruthy();
    expect(db.prepare("SELECT in_library FROM profile_videos WHERE profile_id = ? AND video_id = 'in-plan'").get(users.aliceId)).toEqual({ in_library: 0 });
    expect(db.prepare("SELECT 1 FROM videos WHERE id = 'not-in-plan'").get()).toBeUndefined();
  });
});
