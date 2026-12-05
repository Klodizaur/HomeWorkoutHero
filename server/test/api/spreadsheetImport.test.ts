import { beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import db, { FIRST_PROFILE_ID } from '../../src/db.js';
import { as, buildTestApp } from '../helpers.js';

/**
 * Importing a CSV/TSV plan adds it not started, like a plan you build or a
 * plan file: the plan you're on keeps running until you start the new one.
 */

let app: FastifyInstance;
let cookie: string;

const upload = (filename: string, content: string) => {
  const boundary = '----hwhtest';
  const body =
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: text/csv\r\n\r\n${content}\r\n--${boundary}--\r\n`;
  return app.inject({
    method: 'POST', url: '/api/plan/upload', payload: body,
    headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
  });
};

const slotOf = (id: string) =>
  (db.prepare('SELECT is_active FROM workout_plans WHERE id = ?').get(id) as { is_active: number }).is_active;

beforeAll(async () => {
  app = await buildTestApp();
  const res = await as(app).post(`/api/profiles/${FIRST_PROFILE_ID}/select`);
  const header = res.headers['set-cookie'];
  cookie = String(Array.isArray(header) ? header[0] : header).split(';')[0];
});

describe('spreadsheet import', () => {
  it('adds the plan not started and leaves the running plan alone', async () => {
    const running = await upload('Running.csv', 'Day,Video\nDay 1,Warm up\nDay 2,Cardio');
    expect(running.statusCode).toBe(200);
    const runningId = running.json().planId as string;
    // Start it as the Main plan the way the app does.
    const started = await as(app, cookie).post(`/api/plan/activate/${runningId}`, { slot: 'main' });
    expect(started.json().success).toBe(true);
    expect(slotOf(runningId)).toBe(1);

    const imported = await upload('New plan.csv', 'Day,Video\nDay 1,Yoga\nDay 2,Pilates');
    expect(imported.statusCode).toBe(200);
    expect(slotOf(imported.json().planId)).toBe(0);
    expect(slotOf(runningId)).toBe(1);
  });
});
