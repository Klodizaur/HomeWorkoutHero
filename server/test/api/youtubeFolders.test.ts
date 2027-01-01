import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, seedVideo, twoProfiles } from '../helpers.js';
import { youtubeVideoId } from '../../src/youtubeFolders.js';

/**
 * Single YouTube videos and folders: one video goes into "From YouTube" or a
 * picked folder, videos move between folders, and checking a playlist for new
 * videos leaves the moved ones where they were put. All per profile.
 */

const VID = (n: number) => `video-id-0${n}`; // 11 characters, like YouTube's
const playlist = { ids: [VID(1), VID(2)] };
const asked: string[] = [];
const item = (externalId: string) => ({
  externalId, title: `Workout ${externalId}`, url: `https://www.youtube.com/watch?v=${externalId}`, durationSeconds: 600, thumbnailUrl: null,
});
vi.mock('../../src/external/ytdlp.js', () => ({
  default: {
    source: 'youtube',
    isAvailable: async () => true,
    canResolve: (url: string) => url.includes('youtube.com') || url.includes('youtu.be'),
    resolve: async (url: string) => {
      asked.push(url);
      if (url.includes('list=')) return { playlistId: 'PL-one', title: 'Kroki', truncated: false, items: playlist.ids.map(item) };
      const id = new URL(url).searchParams.get('v')!;
      return { playlistId: id, title: `Workout ${id}`, truncated: false, items: [item(id)] };
    },
    search: async (query: string) => {
      if (query === 'offline') throw new Error('no network');
      return query === 'nothing' ? [] : [item(VID(5)), item('not-added-1')];
    },
    fetchDescriptions: async () => new Map(),
  },
}));

let app: FastifyInstance;
let users: Awaited<ReturnType<typeof twoProfiles>>;
beforeAll(async () => { app = await buildTestApp(); users = await twoProfiles(app); });
afterAll(() => app.close());

const PLAYLIST = 'https://www.youtube.com/playlist?list=PL-one';
type User = typeof users.alice;
const add = (user: User, body: object) => user.post('/api/external/import', body);
const library = async (user: User) => (await user.get('/api/library/videos')).json() as any[];
const albumOf = async (user: User, externalId: string) => {
  const v = (await library(user)).find(x => x.external_id === externalId && x.in_library !== false && x.in_library !== 0);
  return v ? { id: v.external_playlist_id, title: v.external_playlist_title } : null;
};
const idOf = async (user: User, externalId: string) => (await library(user)).find(x => x.external_id === externalId).id as string;

it('knows a link to one video from anything else', () => {
  for (const link of [`https://www.youtube.com/watch?v=${VID(1)}&t=30`, `https://youtu.be/${VID(1)}?si=x`, `https://m.youtube.com/shorts/${VID(1)}`, `https://www.youtube.com/live/${VID(1)}`]) {
    expect(youtubeVideoId(link)).toBe(VID(1));
  }
  for (const link of [PLAYLIST, 'https://www.youtube.com/@someone', `https://example.com/watch?v=${VID(1)}`, 'nonsense']) expect(youtubeVideoId(link)).toBeNull();
});

describe('one video', () => {
  it('goes into the general folder, which the app names', async () => {
    const res = await add(users.alice, { url: `https://youtu.be/${VID(5)}` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ single: true, alreadyHere: false, playlistId: 'folder:youtube', totalCount: 1 });
    expect(await albumOf(users.alice, VID(5))).toEqual({ id: 'folder:youtube', title: null });
  });

  it('goes into a new folder, and the next one into the same by name or id', async () => {
    const first = (await add(users.alice, { url: `https://youtu.be/${VID(6)}`, folder: { name: ' Rowing ' } })).json();
    expect(first.playlistId).toMatch(/^folder:/);
    expect(first.playlistTitle).toBe('Rowing');
    const second = (await add(users.alice, { url: `https://youtu.be/${VID(7)}`, folder: { name: 'rowing' } })).json();
    const third = (await add(users.alice, { url: `https://youtu.be/${VID(8)}`, folder: { id: first.playlistId } })).json();
    expect([second.playlistId, third.playlistId]).toEqual([first.playlistId, first.playlistId]);
    const { folders } = (await users.alice.get('/api/external/folders')).json();
    expect(folders).toContainEqual({ id: first.playlistId, title: 'Rowing', count: 3 });
  });

  it('opened from a playlist, comes alone when asked to', async () => {
    const res = await add(users.alice, { url: `https://www.youtube.com/watch?v=${VID(9)}&list=PL-one&index=2`, single: true });
    expect(res.json().totalCount).toBe(1);
    expect(asked.at(-1)).toBe(`https://www.youtube.com/watch?v=${VID(9)}`);
  });

  it("refuses a folder that isn't there", async () => {
    expect((await add(users.alice, { url: `https://youtu.be/${VID(5)}`, folder: { id: 'folder:nope' } })).statusCode).toBe(400);
  });

  it("never shows one profile another's folder", async () => {
    await add(users.bob, { url: `https://youtu.be/${VID(6)}` });
    expect(await albumOf(users.bob, VID(6))).toEqual({ id: 'folder:youtube', title: null });
    expect((await albumOf(users.alice, VID(6)))?.title).toBe('Rowing');
  });
});

describe('moving videos', () => {
  it('moves them to a new folder and back to the playlist they came from', async () => {
    await add(users.alice, { url: PLAYLIST });
    const id = await idOf(users.alice, VID(1));
    const moved = (await users.alice.post('/api/external/move', { videoIds: [id], folder: { name: 'Mornings' } })).json();
    expect(moved.movedIds).toEqual([id]);
    expect(await albumOf(users.alice, VID(1))).toEqual({ id: moved.folder.id, title: 'Mornings' });

    await users.alice.post('/api/external/move', { videoIds: [id], folder: { id: 'PL-one' } });
    expect(await albumOf(users.alice, VID(1))).toEqual({ id: 'PL-one', title: 'Kroki' });
  });

  it("in the general folder, doesn't keep the name of the album it left", async () => {
    await users.alice.post('/api/external/move', { videoIds: [await idOf(users.alice, VID(1))], folder: { id: 'folder:youtube' } });
    expect(await albumOf(users.alice, VID(1))).toEqual({ id: 'folder:youtube', title: null });
  });

  it('checking the playlist leaves moved videos where they are, and keeps ones put into it', async () => {
    // VID(1) was moved out above; VID(5) goes in, though it isn't on YouTube's list.
    await users.alice.post('/api/external/move', { videoIds: [await idOf(users.alice, VID(5))], folder: { id: 'PL-one' } });
    const res = (await add(users.alice, { url: PLAYLIST, refresh: true })).json();
    expect(res).toMatchObject({ addedCount: 0, removedCount: 0 });
    expect((await albumOf(users.alice, VID(1)))?.id).toBe('folder:youtube');
    expect((await albumOf(users.alice, VID(5)))?.id).toBe('PL-one');
  });

  it('adding a video already in an album leaves it there, unless a folder was picked', async () => {
    const stay = (await add(users.alice, { url: `https://youtu.be/${VID(2)}` })).json();
    expect(stay).toMatchObject({ alreadyHere: true, playlistId: 'PL-one' });
    const go = (await add(users.alice, { url: `https://youtu.be/${VID(2)}`, folder: { name: 'Rowing' } })).json();
    expect(go.playlistTitle).toBe('Rowing');
  });

  it('leaves files on the computer where they are', async () => {
    seedVideo({ id: 'on-disk', filename: 'on-disk.mp4', relativePath: 'Cardio/on-disk.mp4' });
    await add(users.alice, { url: `https://youtu.be/${VID(5)}` });
    const online = await idOf(users.alice, VID(5));
    const res = await users.alice.post('/api/external/move', { videoIds: ['on-disk', online], folder: { name: 'Mixed' } });
    expect(res.json().movedIds).toEqual([online]);
    const file = (await library(users.alice)).find(v => v.id === 'on-disk');
    expect(file.external_playlist_id).toBeNull();
    expect(file.relative_path).toBe('Cardio/on-disk.mp4');
  });

  it("can't move somebody else's videos, or into somebody else's folder", async () => {
    const mine = await idOf(users.alice, VID(7));
    expect((await users.bob.post('/api/external/move', { videoIds: [mine], folder: { name: 'Taken' } })).statusCode).toBe(404);
    const rowing = (await albumOf(users.alice, VID(7)))!.id;
    const bobs = await idOf(users.bob, VID(6));
    expect((await users.bob.post('/api/external/move', { videoIds: [bobs], folder: { id: rowing } })).statusCode).toBe(400);
  });
});

describe('searching YouTube', () => {
  const search = (user: User, q: string) => user.get(`/api/external/search?q=${encodeURIComponent(q)}`);

  it('finds videos, and says which this profile has already', async () => {
    const mine = (await search(users.alice, 'full body')).json().videos;
    expect(mine.map((v: any) => [v.externalId, v.inLibrary])).toEqual([[VID(5), true], ['not-added-1', false]]);
    const theirs = (await search(users.bob, 'full body')).json().videos;
    expect(theirs.map((v: any) => v.inLibrary)).toEqual([false, false]);
  });

  it('answers plainly when there is nothing, no words or no internet', async () => {
    expect((await search(users.alice, 'nothing')).json()).toEqual({ videos: [] });
    expect((await search(users.alice, '   ')).statusCode).toBe(400);
    const failed = await search(users.alice, 'offline');
    expect([failed.statusCode, failed.json().code]).toEqual([502, 'failed']);
  });
});
