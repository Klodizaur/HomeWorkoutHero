import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import db, { DATA_DIR } from '../../src/db.js';
import { as, buildTestApp, seedVideo } from '../helpers.js';

/**
 * A plan's cover travels inside its file, so whoever imports it sees the same
 * picture: an uploaded one or a video's thumbnail alike. Something that isn't
 * really a picture is left behind, and the plan still imports.
 */

// A real 1×1 PNG, and the first bytes of a JPEG (enough to be recognised).
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF fake body')]);

let app: FastifyInstance;
let api: ReturnType<typeof as>;

beforeAll(async () => {
  app = await buildTestApp();
  api = as(app);
  seedVideo({ id: 'v1', filename: 'Any.mp4' });
});

afterAll(() => app.close());

const newPlan = async (name: string, backgroundImage: string | null) => {
  const id = (await api.post('/api/plan/create', { name, days: [{ name: 'D', videoIds: ['v1'] }] })).json().planId;
  db.prepare('UPDATE workout_plans SET background_image = ?, background_blur = 1 WHERE id = ?').run(backgroundImage, id);
  return id as string;
};
const put = (dir: string, name: string, bytes: Buffer) => {
  fs.mkdirSync(path.join(DATA_DIR, dir), { recursive: true });
  fs.writeFileSync(path.join(DATA_DIR, dir, name), bytes);
};
const exported = async (id: string) => (await api.get(`/api/plan/export?ids=${id}`)).json();
const imported = async (file: unknown) => {
  const res = await api.post('/api/plan/import', { file });
  expect(res.statusCode).toBe(200);
  return db.prepare('SELECT background_image, background_blur FROM workout_plans WHERE id = ?').get(res.json().planIds[0]) as any;
};

describe('plan covers in plan files', () => {
  it('carry an uploaded cover, which the import saves as its own picture', async () => {
    put('plan-backgrounds', 'mine.png', PNG);
    const file = await exported(await newPlan('Uploaded', '/plan-backgrounds/mine.png'));
    expect(file.plans[0].cover).toEqual({ type: 'image/png', data: PNG.toString('base64') });

    const plan = await imported(file);
    expect(plan.background_image).toMatch(/^\/plan-backgrounds\/.+\.png$/);
    expect(plan.background_image).not.toBe('/plan-backgrounds/mine.png');
    expect(plan.background_blur).toBe(1);
    expect(fs.readFileSync(path.join(DATA_DIR, plan.background_image)).equals(PNG)).toBe(true);
  });

  it("carry a video's thumbnail used as the cover, so it shows even without that video", async () => {
    put('thumbnails', 'thumb-1.jpg', JPEG);
    const file = await exported(await newPlan('Thumbnail', '/thumbnails/thumb-1.jpg'));
    expect(file.plans[0].cover.type).toBe('image/jpeg');

    const plan = await imported(file);
    expect(plan.background_image).toMatch(/^\/plan-backgrounds\/.+\.jpg$/);
    expect(fs.readFileSync(path.join(DATA_DIR, plan.background_image)).equals(JPEG)).toBe(true);
  });

  it("leave out a cover whose file is gone, and import fine without one", async () => {
    const file = await exported(await newPlan('Gone', '/plan-backgrounds/not-there.png'));
    expect(file.plans[0].cover).toBeUndefined();
    expect((await imported(file)).background_image).toBeNull();
  });

  it("refuse something that isn't really a picture, whatever it claims", async () => {
    const file = await exported(await newPlan('Fake', null));
    file.plans[0].cover = { type: 'image/png', data: Buffer.from('<script>alert(1)</script>').toString('base64') };
    expect((await imported(file)).background_image).toBeNull();
  });

  it('label the cover by what it really is, not by its file name', async () => {
    put('thumbnails', 'really-png.jpg', PNG);
    const file = await exported(await newPlan('Misnamed', '/thumbnails/really-png.jpg'));
    expect(file.plans[0].cover.type).toBe('image/png');
  });

  it("never reads a cover from outside the app's own picture folders", async () => {
    const file = await exported(await newPlan('Sneaky', '/plan-backgrounds/../../etc/passwd'));
    expect(file.plans[0].cover).toBeUndefined();
  });
});
