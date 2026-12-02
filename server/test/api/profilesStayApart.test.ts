import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import db from '../../src/db.js';
import { retagOnce } from '../../src/retag.js';
import { buildTestApp, seedVideo, twoProfiles } from '../helpers.js';

/**
 * Everything added lately — themes, moving and merging tags, theme
 * recognition, the re-tag, YouTube albums — stays inside the profile that did
 * it. Alice and Bob share videos (the same YouTube video is one row); what
 * either of them does to their own tags, themes and albums never reaches the
 * other.
 */

// YouTube, offline: each "playlist" is a fixed list of videos.
const PLAYLISTS: Record<string, { title: string; ids: string[] }> = {
  'PL-alice': { title: 'Alice workouts', ids: ['yt-1', 'yt-2'] },
  'PL-bob': { title: 'Bob workouts', ids: ['yt-2', 'yt-3'] },
};
vi.mock('../../src/external/ytdlp.js', () => ({
  default: {
    source: 'youtube',
    isAvailable: async () => true,
    canResolve: (url: string) => url.includes('list=PL-'),
    resolve: async (url: string) => {
      const id = url.split('list=')[1];
      const p = PLAYLISTS[id];
      return {
        playlistId: id, title: p.title, truncated: false,
        items: p.ids.map(externalId => ({ externalId, title: `Video ${externalId}`, url: `https://www.youtube.com/watch?v=${externalId}`, durationSeconds: 600, thumbnailUrl: null })),
      };
    },
    fetchDescriptions: async () => new Map(),
  },
}));

let app: FastifyInstance;
let users: Awaited<ReturnType<typeof twoProfiles>>;

const view = async (who: 'alice' | 'bob', id: string) =>
  ((await users[who].get('/api/library/videos')).json() as any[]).find(v => v.id === id);
const tagsOf = async (who: 'alice' | 'bob') => (await users[who].get('/api/library/tags')).json().custom;
const videoIdFor = (externalId: string) => (db.prepare('SELECT id FROM videos WHERE external_id = ?').get(externalId) as { id: string }).id;

beforeAll(async () => {
  app = await buildTestApp();
  users = await twoProfiles(app);
  // One video both of them have.
  seedVideo({ id: 'shared', filename: 'SHREK DANCE WORKOUT', source: 'youtube', externalId: 'yt-shared', trainingType: ['Dance'] }, [users.aliceId, users.bobId]);
});

afterAll(() => app.close());

describe('themes and custom tags', () => {
  it("one profile's own theme and tags on a shared video aren't the other's", async () => {
    await users.alice.post('/api/library/tags', { kind: 'theme', label: 'Ogres' });
    await users.alice.patch('/api/library/videos/shared', { description: '', equipment: [], training_type: ['Dance'], body_parts: [], themes: ['Ogres', 'christmas'], intensity: '' });

    expect((await tagsOf('bob')).theme).not.toContain('Ogres');
    expect((await view('bob', 'shared')).themes).not.toContain('Ogres');
    expect((await view('bob', 'shared')).themes).not.toContain('christmas');
    expect((await view('alice', 'shared')).themes).toEqual(['Ogres', 'christmas']);
  });

  it("deleting a theme takes it off only that profile's videos", async () => {
    await users.bob.post('/api/library/tags', { kind: 'theme', label: 'Ogres' });
    await users.bob.patch('/api/library/videos/shared', { description: '', equipment: [], training_type: ['Dance'], body_parts: [], themes: ['Ogres'], intensity: '' });

    await users.alice.delete('/api/library/tags', { kind: 'theme', value: 'Ogres' });

    expect((await tagsOf('alice')).theme).not.toContain('Ogres');
    expect((await tagsOf('bob')).theme).toContain('Ogres');
    expect((await view('bob', 'shared')).themes).toEqual(['Ogres']);
  });

  it("moving a tag to themes is the mover's alone", async () => {
    for (const who of ['alice', 'bob'] as const) {
      await users[who].post('/api/library/tags', { kind: 'training_type', label: 'Swamp' });
      await users[who].post('/api/library/videos/bulk-tags', { ids: ['shared'], add: { training_type: ['Swamp'] } });
    }
    await users.alice.post('/api/library/tags/move', { value: 'Swamp', from: 'training_type', to: 'theme' });

    expect((await tagsOf('bob')).training_type).toContain('Swamp');
    expect((await tagsOf('bob')).theme).not.toContain('Swamp');
    expect((await view('bob', 'shared')).training_type).toContain('Swamp');
    expect((await view('alice', 'shared')).training_type).not.toContain('Swamp');
  });

  it("making a theme tags only the maker's videos by title", async () => {
    await users.alice.post('/api/library/tags', { kind: 'theme', label: 'Shrek' });
    expect((await view('alice', 'shared')).themes).toContain('Shrek');
    expect((await view('bob', 'shared')).themes).not.toContain('Shrek');
  });

  it("the re-tag adds a profile's own themes only to that profile", async () => {
    await users.bob.post('/api/library/tags', { kind: 'theme', label: 'Dance party' });
    db.prepare("DELETE FROM settings WHERE key = 'autotag_rules_version'").run();
    retagOnce();
    expect((await view('alice', 'shared')).themes).not.toContain('Dance party');
  });
});

describe('YouTube albums', () => {
  it('importing a playlist that shares a video never moves it out of the other profile\'s album', async () => {
    expect((await users.alice.post('/api/external/import', { url: 'https://www.youtube.com/playlist?list=PL-alice' })).statusCode).toBe(200);
    expect((await users.bob.post('/api/external/import', { url: 'https://www.youtube.com/playlist?list=PL-bob' })).statusCode).toBe(200);

    const two = videoIdFor('yt-2');
    const alice = await view('alice', two);
    const bob = await view('bob', two);
    expect(alice).toMatchObject({ external_playlist_id: 'PL-alice', external_playlist_title: 'Alice workouts' });
    expect(bob).toMatchObject({ external_playlist_id: 'PL-bob', external_playlist_title: 'Bob workouts' });
  });

  it("renaming an album is that profile's own", async () => {
    await users.bob.patch('/api/external/playlist/PL-bob', { title: 'My runs' });
    expect((await view('alice', videoIdFor('yt-2'))).external_playlist_title).toBe('Alice workouts');
    expect((await view('bob', videoIdFor('yt-2'))).external_playlist_title).toBe('My runs');
  });

  it("removing an album leaves the other profile's library and album as they were", async () => {
    const one = videoIdFor('yt-1');
    const two = videoIdFor('yt-2');
    expect((await users.alice.delete('/api/external/playlist/PL-alice')).statusCode).toBe(200);

    // yt-1 was only Alice's: gone. yt-2 is Bob's too: still his, in his album.
    expect(db.prepare('SELECT 1 FROM videos WHERE id = ?').get(one)).toBeUndefined();
    expect(await view('alice', two)).toBeUndefined();
    expect(await view('bob', two)).toMatchObject({ external_playlist_id: 'PL-bob', external_playlist_title: 'My runs', in_library: true });
    expect(await view('bob', videoIdFor('yt-3'))).toBeTruthy();
  });
});
