/**
 * Stops the build if the packed app is missing something it can't start without.
 * electron-builder skips files it decides to leave out silently, so an installer
 * can come out looking fine and never open.
 */
const fs = require('node:fs');
const path = require('node:path');

exports.default = async function checkPack({ packager, appOutDir }) {
  const resources = packager.getResourcesDir(appOutDir);
  const exe = packager.platform.name === 'windows' ? '.exe' : '';
  const needed = [
    'client/dist/index.html',
    'server/dist/index.js',
    'server/node_modules/fastify/package.json',
    'server/node_modules/better-sqlite3/prebuilds',
    `ffmpeg/ffmpeg${exe}`,
    `yt-dlp/yt-dlp${exe}`,
  ];
  const missing = needed.filter(file => !fs.existsSync(path.join(resources, file)));
  if (missing.length > 0) throw new Error(`The packed app is missing: ${missing.join(', ')}`);
};
