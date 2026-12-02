import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { beforeAll, describe, expect, it } from 'vitest';
import { DATA_DIR } from '../src/db.js';
import { restoreThumbnail } from '../src/thumbnailRepair.js';
import { seedVideo, tempFolder } from './helpers.js';

/**
 * A video's picture that went missing from disk is rebuilt when asked for, so
 * the app never shows a broken image. (YouTube re-downloads are skipped in
 * tests, which never go online.)
 */
const thumbs = path.join(DATA_DIR, 'thumbnails');
let hasFfmpeg = true;
try { execSync('ffmpeg -version', { stdio: 'ignore' }); } catch { hasFfmpeg = false; }

beforeAll(() => {
  fs.mkdirSync(thumbs, { recursive: true });
});

describe('restoreThumbnail', () => {
  it.skipIf(!hasFfmpeg)("rebuilds a local video's picture from the file", async () => {
    const folder = tempFolder('thumb-repair');
    const file = path.join(folder, 'clip.mp4');
    execSync(`ffmpeg -f lavfi -i color=c=red:s=320x180:d=40 -pix_fmt yuv420p "${file}" -y`, { stdio: 'ignore' });
    seedVideo({ id: 'lost-thumb', filename: 'clip.mp4', relativePath: 'clip.mp4' });
    const db = (await import('../src/db.js')).default;
    db.prepare('UPDATE videos SET filepath = ?, thumbnail_path = ? WHERE id = ?').run(file, 'lost-thumb.jpg', 'lost-thumb');
    fs.rmSync(path.join(thumbs, 'lost-thumb.jpg'), { force: true });

    expect(await restoreThumbnail('lost-thumb.jpg')).toBe(true);
    expect(fs.statSync(path.join(thumbs, 'lost-thumb.jpg')).size).toBeGreaterThan(0);
  });

  it("gives up quietly when there's nothing to rebuild from", async () => {
    seedVideo({ id: 'no-file', filename: 'gone.mp4' });
    expect(await restoreThumbnail('no-file.jpg')).toBe(false);
    expect(await restoreThumbnail('nobody.jpg')).toBe(false);
  });

  it('never touches a name that is not a thumbnail', async () => {
    expect(await restoreThumbnail('../workout-planner.db')).toBe(false);
    expect(await restoreThumbnail('x.png')).toBe(false);
  });
});
