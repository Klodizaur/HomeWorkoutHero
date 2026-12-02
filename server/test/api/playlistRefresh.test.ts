import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import db from '../../src/db.js';
import { buildTestApp, twoProfiles } from '../helpers.js';

/**
 * Checking a YouTube album for changes: the playlist is read again and only
 * what's new is added. Videos already there keep their titles (never renamed
 * into another language), and new ones are named the way the album was first
 * imported. Videos gone from the playlist leave the album, but never a plan.
 */

// YouTube, offline. The playlist grows between imports, and "YouTube" answers
// in Polish or English depending on what's asked for.
const playlist = { ids: ['yt-1', 'yt-2'] };
const TITLES: Record<string, { pl: string; en: string }> = {
  'yt-1': { pl: 'NABIJ KROKI W DOMU', en: 'GET YOUR STEPS IN AT HOME' },
  'yt-2': { pl: 'SZYBKI MARSZ', en: 'BRIGHT MARCH' },
  'yt-3': { pl: 'CICHE CARDIO', en: 'QUIET CARDIO' },
};
const asked: any[] = [];
vi.mock('../../src/external/ytdlp.js', () => ({
  default: {
    source: 'youtube',
    isAvailable: async () => true,
    canResolve: (url: string) => url.includes('list=PL-steps'),
    resolve: async (_url: string, options: any = {}) => {
      asked.push(options);
      const lang = options.titles === 'translated' ? options.lang : 'pl';
      return {
        playlistId: 'PL-steps', title: 'Kroki', truncated: false,
        items: playlist.ids.map(externalId => ({
          externalId, title: lang === 'en' ? TITLES[externalId].en : TITLES[externalId].pl,
          url: `https://www.youtube.com/watch?v=${externalId}`, durationSeconds: 600, thumbnailUrl: null,
        })),
      };
    },
    fetchDescriptions: async () => new Map(),
  },
}));

let app: FastifyInstance;
let users: Awaited<ReturnType<typeof twoProfiles>>;
const titleOf = (externalId: string) => (db.prepare('SELECT filename FROM videos WHERE external_id = ?').get(externalId) as { filename: string } | undefined)?.filename;

beforeAll(async () => {
  app = await buildTestApp();
  users = await twoProfiles(app);
});
afterAll(() => app.close());

describe('checking a YouTube album for new videos', () => {
  it('imports with the chosen titles, and remembers the choice', async () => {
    const res = await users.alice.post('/api/external/import', { url: 'https://www.youtube.com/playlist?list=PL-steps', titles: 'translated', lang: 'en' });
    expect(res.statusCode).toBe(200);
    expect(res.json().addedCount).toBe(2);
    expect(titleOf('yt-1')).toBe('GET YOUR STEPS IN AT HOME');
  });

  it('adds only the new videos, named the way the album was imported', async () => {
    playlist.ids.push('yt-3');
    // The album page sends no title choice: the remembered one is used.
    const res = await users.alice.post('/api/external/import', { url: 'https://www.youtube.com/playlist?list=PL-steps', refresh: true });
    expect(res.statusCode).toBe(200);
    expect(res.json().addedCount).toBe(1);
    expect(asked.at(-1)).toMatchObject({ titles: 'translated', lang: 'en' });
    expect(titleOf('yt-3')).toBe('QUIET CARDIO');
    expect(res.json().videos.map((v: any) => v.external_id)).toEqual(['yt-1', 'yt-2', 'yt-3']);
  });

  it("never renames videos already there, even when imported again with the other choice", async () => {
    const res = await users.alice.post('/api/external/import', { url: 'https://www.youtube.com/playlist?list=PL-steps', titles: 'original' });
    expect(res.statusCode).toBe(200);
    expect(res.json().addedCount).toBe(0);
    expect(titleOf('yt-1')).toBe('GET YOUR STEPS IN AT HOME');
    expect(titleOf('yt-3')).toBe('QUIET CARDIO');
  });

  it("uses each profile's own choice", async () => {
    playlist.ids.push('yt-4' as any);
    TITLES['yt-4'] = { pl: 'MARSZ 10 000 KROKÓW', en: '10,000 STEP WALK' };
    // Bob never imported it: checking it names new videos as their creators did.
    await users.bob.post('/api/external/import', { url: 'https://www.youtube.com/playlist?list=PL-steps', refresh: true });
    expect(asked.at(-1)).toMatchObject({ titles: 'original' });
    expect(titleOf('yt-4')).toBe('MARSZ 10 000 KROKÓW');
  });

  it("takes out what's gone from the playlist, but never out of a plan, and only for that profile", async () => {
    const idOf = (externalId: string) => (db.prepare('SELECT id FROM videos WHERE external_id = ?').get(externalId) as { id: string }).id;
    const one = idOf('yt-1');
    const two = idOf('yt-2');
    // Alice's plan uses yt-2.
    expect((await users.alice.post('/api/plan/create', { name: 'Steps', startDate: '2026-12-01', days: [{ name: 'Day 1', videoIds: [two] }] })).statusCode).toBeLessThan(300);

    // On YouTube, yt-1 and yt-2 are taken out of the playlist.
    playlist.ids.splice(0, 2);
    const res = await users.alice.post('/api/external/import', { url: 'https://www.youtube.com/playlist?list=PL-steps', refresh: true });
    expect(res.json()).toMatchObject({ addedCount: 1, removedCount: 2 });

    const mine = (await users.alice.get('/api/library/videos')).json() as any[];
    const inLibrary = (id: string) => mine.find(v => v.id === id)?.in_library;
    // yt-1: out of Alice's library. yt-2: still hers for the plan, just not in the Library.
    expect(inLibrary(one)).toBeFalsy();
    expect(mine.find(v => v.id === two)).toMatchObject({ in_library: false });
    expect(inLibrary(idOf('yt-3'))).toBe(true);
    // Bob hasn't checked: his album is as it was.
    const bobs = (await users.bob.get('/api/library/videos')).json() as any[];
    expect(bobs.find(v => v.id === one)?.in_library).toBe(true);
  });
});
