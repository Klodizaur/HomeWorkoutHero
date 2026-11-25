import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { nanoid } from 'nanoid';
import db, { FIRST_PROFILE_ID } from '../../src/db.js';
import { addDays } from '../../src/takeItEasy.js';
import { as, buildTestApp, seedVideo } from '../helpers.js';

/**
 * The desktop app's daily reminder: at most one a day, about today's workout,
 * or an "I miss you" after a few quiet days (and not every day after that).
 * Only the computer running the app can ask.
 */

let app: FastifyInstance;
let api: ReturnType<typeof as>;
let planId: string;

const today = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();
const due = async (at = '23:59', lang = 'en') => (await api.get(`/api/reminders/due?at=${at}&lang=${lang}`)).json().reminders as any[];
const newDay = () => db.prepare("DELETE FROM profile_settings WHERE key = 'reminder_sent_on'").run();
const logged = (date: string) => db.prepare(
  'INSERT INTO workout_log (id, profile_id, workout_id, completed_date) VALUES (?, ?, ?, ?)'
).run(nanoid(), FIRST_PROFILE_ID, 'w-old', date);

beforeAll(async () => {
  app = await buildTestApp();
  api = as(app);
  seedVideo({ id: 'v1', filename: 'Morning flow.mp4' });
  db.prepare('UPDATE videos SET duration_seconds = 1260 WHERE id = ?').run('v1');
  planId = (await api.post('/api/plan/create', { name: 'Daily', workoutPattern: [1], days: [{ name: 'Morning flow', videoIds: ['v1'] }, { name: 'Two', videoIds: ['v1'] }] })).json().planId;
});

beforeEach(() => {
  newDay();
  db.prepare("DELETE FROM profile_settings WHERE key IN ('reminder_missed_on', 'reminders', 'reminder_time')").run();
  db.prepare('DELETE FROM workout_log').run();
});

afterAll(() => app.close());

describe('desktop reminders', () => {
  it("say there's a workout today, once, and not before the chosen time", async () => {
    await api.post(`/api/plan/activate/${planId}`, { startDate: today });
    expect(await due('17:59')).toEqual([]);
    expect(await due('18:00')).toEqual([
      expect.objectContaining({ kind: 'today', title: "You've got a workout today", body: 'Morning flow is waiting for you. About 21 minutes.' }),
    ]);
    expect(await due('18:30')).toEqual([]);
  });

  it('follow the time and the switch in Settings, and speak Polish', async () => {
    await api.post(`/api/plan/activate/${planId}`, { startDate: today });
    await api.post('/api/settings', { reminder_time: '07:30' });
    expect((await api.get('/api/settings')).json()).toMatchObject({ reminders: true, reminder_time: '07:30' });
    expect((await due('07:31', 'pl'))[0].title).toBe('Dziś masz trening');

    newDay();
    await api.post('/api/settings', { reminders: false });
    expect(await due()).toEqual([]);
  });

  it("stay quiet once today's workout is done", async () => {
    await api.post(`/api/plan/activate/${planId}`, { startDate: today });
    logged(today);
    expect(await due()).toEqual([]);
  });

  it('miss you after a few quiet days, and not every day after', async () => {
    await api.post(`/api/plan/deactivate/${planId}`, {});
    logged(addDays(today, -2));
    expect(await due()).toEqual([]);

    newDay();
    db.prepare('DELETE FROM workout_log').run();
    logged(addDays(today, -5));
    expect(await due()).toEqual([expect.objectContaining({ kind: 'miss', title: 'I miss you', body: expect.stringContaining('5 days') })]);
    newDay();
    expect(await due()).toEqual([]);
  });

  it('only answer the computer running the app', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/reminders/due', remoteAddress: '192.168.1.20' });
    expect(res.statusCode).toBe(403);
  });
});
