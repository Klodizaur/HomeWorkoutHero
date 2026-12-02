import { beforeAll, describe, expect, it } from 'vitest';
import db from '../src/db.js';
import { fetchOriginalTitles, repairTranslatedTitlesOnce } from '../src/originalTitles.js';
import { seedVideo } from './helpers.js';

/**
 * A YouTube playlist lists its videos with titles translated for an English
 * visitor; videos keep the title their creator gave them instead.
 */

// YouTube's oEmbed, offline: the creators' own titles, and one video that's gone.
const ORIGINAL: Record<string, string> = {
  kgvspF5sj8I: 'NABIJ KROKI W DOMU! 🔥 15 MIN | chodzony trening do muzyki 🎵',
  GX_45aCN6zU: '20 MIN SZYBKI MARSZ - Cardio Trening na Stojąco - SPALAMY KALORIE🔥',
  english0001: '10 Minute Morning Stretch',
};
const oembed = (async (input: string | URL) => {
  const id = decodeURIComponent(String(input)).match(/v=([\w-]{11})/)?.[1] ?? '';
  if (id === 'offline0001') throw new Error('network down');
  return ORIGINAL[id]
    ? new Response(JSON.stringify({ title: ORIGINAL[id], author_name: 'Someone' }), { status: 200 })
    : new Response('Not Found', { status: 404 });
}) as typeof fetch;
const offline = (async () => { throw new Error('network down'); }) as typeof fetch;

const title = (id: string) => (db.prepare('SELECT filename FROM videos WHERE id = ?').get(id) as { filename: string }).filename;

describe('fetchOriginalTitles', () => {
  it("gives each video its creator's title, and leaves out the ones YouTube doesn't answer for", async () => {
    const titles = await fetchOriginalTitles(['kgvspF5sj8I', 'english0001', 'missing0001', 'offline0001'], oembed);
    expect(titles.get('kgvspF5sj8I')).toBe(ORIGINAL.kgvspF5sj8I);
    expect(titles.get('english0001')).toBe('10 Minute Morning Stretch');
    expect(titles.has('missing0001')).toBe(false);
    expect(titles.has('offline0001')).toBe(false);
  });
});

describe('repairTranslatedTitlesOnce', () => {
  beforeAll(() => {
    seedVideo({ id: 'steps', filename: 'GET YOUR STEPS IN AT HOME! 🔥 15 MIN | walking cardio workout to music 🎵', source: 'youtube', externalId: 'kgvspF5sj8I' });
    seedVideo({ id: 'march', filename: '20 MIN BRIGHT MARCH - Standing Cardio Workout - BURN CALORIES🔥', source: 'youtube', externalId: 'GX_45aCN6zU' });
    seedVideo({ id: 'stretch', filename: '10 Minute Morning Stretch', source: 'youtube', externalId: 'english0001' });
    seedVideo({ id: 'gone', filename: 'A deleted video', source: 'youtube', externalId: 'missing0001' });
    seedVideo({ id: 'file', filename: 'my-own-recording.mp4' });
    // A plan whose first day was named after its video, and a second day named by hand.
    db.prepare("INSERT INTO workout_plans (id, name, uploaded_at, is_active) VALUES ('steps-plan', 'Steps', '2026-11-25 00:00:00', 0)").run();
    db.prepare('INSERT INTO workouts (id, plan_id, name, sequence_order, video_ids) VALUES (?, ?, ?, ?, ?)')
      .run('day1', 'steps-plan', 'GET YOUR STEPS IN AT HOME! 🔥 15 MIN | walking cardio workout to music 🎵', 0, JSON.stringify(['steps']));
    db.prepare('INSERT INTO workouts (id, plan_id, name, sequence_order, video_ids) VALUES (?, ?, ?, ?, ?)')
      .run('day2', 'steps-plan', 'My march day', 1, JSON.stringify(['march']));
  });
  const dayName = (id: string) => (db.prepare('SELECT name FROM workouts WHERE id = ?').get(id) as { name: string }).name;

  it('waits for another launch when YouTube cannot be reached', async () => {
    expect(await repairTranslatedTitlesOnce(offline)).toEqual({ checked: 0, fixed: 0 });
    expect(title('steps')).toMatch(/^GET YOUR STEPS/);
  });

  it('puts back the original titles, once, and touches nothing else', async () => {
    const result = await repairTranslatedTitlesOnce(oembed);
    expect(result?.fixed).toBe(2);
    expect(title('steps')).toBe(ORIGINAL.kgvspF5sj8I);
    expect(title('march')).toBe(ORIGINAL.GX_45aCN6zU);
    expect(title('stretch')).toBe('10 Minute Morning Stretch');
    expect(title('gone')).toBe('A deleted video');
    expect(title('file')).toBe('my-own-recording.mp4');
    // The day named after its video follows it; the one named by hand stays.
    expect(dayName('day1')).toBe(ORIGINAL.kgvspF5sj8I);
    expect(dayName('day2')).toBe('My march day');

    // Done: it doesn't run again.
    expect(await repairTranslatedTitlesOnce(oembed)).toBeNull();
  });
});
