import { afterAll, beforeAll, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, twoProfiles } from '../helpers.js';

/** The glass look and its moving background: off to begin with, and each profile's own. */

let app: FastifyInstance;
let users: Awaited<ReturnType<typeof twoProfiles>>;

beforeAll(async () => { app = await buildTestApp(); users = await twoProfiles(app); });
afterAll(() => app.close());

it('starts off, and one profile switching it on leaves the other alone', async () => {
  const { alice, bob } = users;
  expect((await alice.get('/api/settings')).json()).toMatchObject({ glass: false, glass_motion: false });

  await alice.post('/api/settings', { glass: true, glass_motion: true });
  expect((await alice.get('/api/settings')).json()).toMatchObject({ glass: true, glass_motion: true });
  expect((await bob.get('/api/settings')).json()).toMatchObject({ glass: false, glass_motion: false });
});

it('keeps the moving background choice when only the glass is switched off', async () => {
  const { alice } = users;
  await alice.post('/api/settings', { glass: true, glass_motion: true });
  await alice.post('/api/settings', { glass: false });
  expect((await alice.get('/api/settings')).json()).toMatchObject({ glass: false, glass_motion: true });
});
