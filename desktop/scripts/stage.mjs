/**
 * Stage everything the packaged app needs into desktop/.build/, which
 * electron-builder then ships as extraResources:
 *
 *   .build/client/dist  -> the built React UI (served via the app:// protocol)
 *   .build/server       -> compiled server (dist) + package.json + PRODUCTION
 *                          node_modules
 *   .build/ffmpeg       -> a static ffmpeg binary (for thumbnail generation)
 *   .build/yt-dlp       -> standalone yt-dlp, program and libraries (for YouTube)
 *
 * Binaries (better-sqlite3, ffmpeg, yt-dlp) are for the OS this script runs on,
 * which is why Windows installers must be built on Windows (see the CI workflow).
 */
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(__dirname, '..');
const ROOT = path.resolve(DESKTOP, '..');
const BUILD = path.join(DESKTOP, '.build');
const STAGE_SERVER = path.join(BUILD, 'server');
const STAGE_CLIENT = path.join(BUILD, 'client', 'dist');
const STAGE_FFMPEG = path.join(BUILD, 'ffmpeg');
const STAGE_YTDLP = path.join(BUILD, 'yt-dlp');

const electronVersion = require(path.join(DESKTOP, 'node_modules', 'electron', 'package.json')).version;

function run(cmd, cwd) {
  console.log(`\n$ ${cmd}\n  (cwd=${cwd})`);
  execSync(cmd, { cwd, stdio: 'inherit' });
}
function ensure(p, label) {
  if (!fs.existsSync(p)) throw new Error(`${label} not found at ${p}. Run the app build first.`);
}

console.log('== Staging build resources (electron ' + electronVersion + ') ==');
fs.rmSync(BUILD, { recursive: true, force: true });
fs.mkdirSync(STAGE_SERVER, { recursive: true });
fs.mkdirSync(path.dirname(STAGE_CLIENT), { recursive: true });
fs.mkdirSync(STAGE_FFMPEG, { recursive: true });
fs.mkdirSync(STAGE_YTDLP, { recursive: true });

// 1) Built UI
ensure(path.join(ROOT, 'client', 'dist', 'index.html'), 'client build');
fs.cpSync(path.join(ROOT, 'client', 'dist'), STAGE_CLIENT, { recursive: true });
console.log('- client/dist staged');

// 2) Compiled server + its package.json (package.json provides "type":"module")
ensure(path.join(ROOT, 'server', 'dist', 'index.js'), 'server build');
fs.cpSync(path.join(ROOT, 'server', 'dist'), path.join(STAGE_SERVER, 'dist'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'server', 'package.json'), path.join(STAGE_SERVER, 'package.json'));
console.log('- server/dist + package.json staged');

// 3) Production dependencies for the server (isolated install, no workspace hoisting).
//    No install scripts: the root .npmrc says why, and doesn't reach this folder.
run('npm install --omit=dev --ignore-scripts --no-audit --no-fund --no-package-lock', STAGE_SERVER);

// 4) better-sqlite3 ships a ready-made binary per platform that works in Electron
//    as it is, so nothing is compiled. Keep this platform's, drop the rest.
const sqlite = path.join(STAGE_SERVER, 'node_modules', 'better-sqlite3');
const prebuilds = path.join(sqlite, 'prebuilds');
const ours = fs.readdirSync(prebuilds).filter(name => name.startsWith(`${process.platform}-`));
if (ours.length === 0) throw new Error(`better-sqlite3 has no binary for ${process.platform}`);
for (const name of fs.readdirSync(prebuilds)) if (!ours.includes(name)) fs.rmSync(path.join(prebuilds, name));
for (const source of ['deps', 'src']) fs.rmSync(path.join(sqlite, source), { recursive: true, force: true });
console.log(`- better-sqlite3 staged (${ours.join(', ')})`);

// 5) Bundle a static ffmpeg binary (the server shells out to `ffmpeg` for thumbnails)
const ffmpegSrc = require('ffmpeg-static');
ensure(ffmpegSrc, 'ffmpeg-static binary');
const ffmpegName = path.basename(ffmpegSrc); // 'ffmpeg' or 'ffmpeg.exe'
const ffmpegDest = path.join(STAGE_FFMPEG, ffmpegName);
fs.copyFileSync(ffmpegSrc, ffmpegDest);
if (process.platform !== 'win32') fs.chmodSync(ffmpegDest, 0o755);
console.log('- ffmpeg staged (' + ffmpegName + ')');

// 6) Bundle yt-dlp (the server shells out to `yt-dlp` to read YouTube playlists).
//
//    Downloaded straight from the project's GitHub releases rather than via an
//    npm wrapper: yt-dlp ships standalone, self-contained binaries per platform
//    (no Python needed on the user's machine) and needs updating often, so going
//    to the source keeps the shipped copy as fresh as the build.
//
//    ---------------------------------------------------------------------
//    To stop shipping yt-dlp, delete this whole block, the `.build/yt-dlp`
//    entry in electron-builder.yml, and the ytdlpDir() line in main.js. See
//    server/src/external/index.ts for the matching server-side removal.
//    ---------------------------------------------------------------------
//
//    The unpacked builds (.zip), not the single-file ones: a single file unpacks
//    itself again on every run, which on a Mac takes 12 seconds before it even
//    starts, for every search and every video added.
//
//    Set YTDLP_VERSION to pin a release (e.g. "2025.01.15") instead of latest.
const YTDLP_ASSETS = {
  darwin: 'yt-dlp_macos.zip',   // universal2
  win32: 'yt-dlp_win.zip',
  linux: 'yt-dlp_linux.zip',
};

async function fetchBuffer(url, label) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Failed to download ${label}: HTTP ${res.status} (${url})`);
  return Buffer.from(await res.arrayBuffer());
}

async function stageYtDlp() {
  const asset = YTDLP_ASSETS[process.platform];
  if (!asset) throw new Error(`No yt-dlp binary known for platform ${process.platform}`);

  const version = process.env.YTDLP_VERSION;
  const base = version
    ? `https://github.com/yt-dlp/yt-dlp/releases/download/${version}`
    : 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';

  console.log(`- downloading yt-dlp (${asset}, ${version || 'latest'})...`);
  const binary = await fetchBuffer(`${base}/${asset}`, 'yt-dlp binary');

  // This binary is shipped to end users, so verify it against the checksums
  // published alongside the release rather than trusting the transfer.
  const sums = (await fetchBuffer(`${base}/SHA2-256SUMS`, 'yt-dlp checksums')).toString('utf8');
  const expected = sums
    .split('\n')
    .map(line => line.trim().split(/\s+/))
    .find(([, name]) => name === asset)?.[0];

  if (!expected) throw new Error(`No published checksum for ${asset}; refusing to ship it`);

  const actual = createHash('sha256').update(binary).digest('hex');
  if (actual !== expected) {
    throw new Error(`yt-dlp checksum mismatch\n  expected ${expected}\n  got      ${actual}`);
  }

  const zip = path.join(BUILD, asset);
  fs.writeFileSync(zip, binary);
  if (process.platform === 'linux') run(`unzip -q "${zip}" -d "${STAGE_YTDLP}"`, BUILD);
  else {
    // Windows' own tar reads zips; a Git Bash one found first on PATH doesn't.
    const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    run(`"${tar}" -xf "${zip}" -C "${STAGE_YTDLP}"`, BUILD);
  }
  fs.rmSync(zip);

  // Under the plain name, because the server invokes `yt-dlp` on PATH.
  const destName = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  const program = fs.readdirSync(STAGE_YTDLP).find(name => /^yt-dlp[^/]*$/.test(name));
  if (!program) throw new Error(`No yt-dlp program inside ${asset}`);
  const dest = path.join(STAGE_YTDLP, destName);
  if (program !== destName) fs.renameSync(path.join(STAGE_YTDLP, program), dest);
  if (process.platform !== 'win32') fs.chmodSync(dest, 0o755);

  if (process.platform === 'darwin') relinkPython(path.join(STAGE_YTDLP, '_internal'));

  console.log(`- yt-dlp staged (${destName}, sha256 verified)`);
}

/**
 * The Mac zip holds whole copies where a framework has links: Python four times
 * over, which macOS also refuses to sign as part of an app. Put the links back.
 */
function relinkPython(internal) {
  const framework = path.join(internal, 'Python.framework');
  if (!fs.existsSync(framework)) return;
  const versions = path.join(framework, 'Versions');
  const version = fs.readdirSync(versions).find(name => name !== 'Current');
  const link = (at, target) => {
    fs.rmSync(at, { recursive: true, force: true });
    fs.symlinkSync(target, at);
  };
  link(path.join(versions, 'Current'), version);
  for (const name of ['Python', 'Resources']) link(path.join(framework, name), `Versions/Current/${name}`);
  link(path.join(internal, 'Python'), `Python.framework/Versions/${version}/Python`);
}

await stageYtDlp();

console.log('\n== Staging complete ==');
