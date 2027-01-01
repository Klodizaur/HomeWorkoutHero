import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * The server runs in the folder that holds the database (the desktop app starts it
 * there), so nothing in that folder may be reachable by address. Starts the real
 * server: index.ts is where the file routes are set up.
 */
const SERVER = path.resolve(import.meta.dirname, '../..');
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hwh-exposed-'));
const data = path.join(home, 'data');
let child: ChildProcess;
let base = '';

const freePort = () => new Promise<number>(resolve => {
  const probe = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as net.AddressInfo;
    probe.close(() => resolve(port));
  });
});

beforeAll(async () => {
  fs.mkdirSync(path.join(data, 'thumbnails'), { recursive: true });
  fs.writeFileSync(path.join(home, 'secret.txt'), 'secret');
  fs.writeFileSync(path.join(data, 'secret.txt'), 'secret');
  fs.writeFileSync(path.join(data, 'thumbnails', 'a.jpg'), 'picture');
  const client = path.join(home, 'client');
  fs.mkdirSync(client);
  fs.writeFileSync(path.join(client, 'index.html'), '<p>app</p>');

  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['--import', TSX, path.join(SERVER, 'src/index.ts')], {
    cwd: home,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', MFP_DATA_DIR: data, MYFITNESSPLAN_CLIENT_DIR: client },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(base).then(r => r.ok, () => false)) return;
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('The server did not start');
}, 30_000);

afterAll(() => {
  child?.kill();
  fs.rmSync(home, { recursive: true, force: true });
});

describe('files next to the database', () => {
  it.each([
    '/static-placeholder/secret.txt',
    '/static-placeholder/data/secret.txt',
    '/static-placeholder/data/workout-planner.db',
    '/data/workout-planner.db',
    '/secret.txt',
    '/thumbnails/..%2fsecret.txt',
    '/thumbnails/..%2fworkout-planner.db',
    '/plan-backgrounds/..%2fworkout-planner.db',
  ])('cannot be fetched at %s', async address => {
    const res = await fetch(base + address);
    const body = await res.text();
    expect(body).not.toContain('secret');
    expect(body).not.toContain('SQLite format');
  });

  it('still serves thumbnails and the app', async () => {
    expect(await (await fetch(`${base}/thumbnails/a.jpg`)).text()).toBe('picture');
    expect(await (await fetch(base)).text()).toContain('app');
  });
});
