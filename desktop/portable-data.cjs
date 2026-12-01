const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { readLyrics, writeLyrics } = require('./lyrics.cjs');

function writeJson(file, value) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, JSON.stringify(value), { encoding: 'utf8', flag: 'wx', flush: true });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function readIfPresent(file, read) {
  try { return read(file); }
  catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

function parseJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function portablePaths(directory) {
  return {
    directory,
    preferences: path.join(directory, 'player.json'),
    catalog: path.join(directory, 'folder-catalog.json'),
    lyrics: path.join(directory, 'Lirik', 'lirik.json'),
  };
}

// Leave every migration source intact. Write each destination atomically, so
// an interrupted first launch can finish the remaining steps on the next run.
function initializePortableData(paths, legacyProfile, legacyLyricsPath) {
  fs.mkdirSync(paths.directory, { recursive: true });
  const localPreferences = readIfPresent(paths.preferences, parseJson);
  if (localPreferences === undefined) {
    const existingCatalog = readIfPresent(paths.catalog, parseJson);
    const old = readIfPresent(path.join(legacyProfile, 'player.json'), parseJson) ?? {};
    if (typeof old !== 'object' || Array.isArray(old)) throw new Error('Pengaturan lama tidak dapat dibaca.');
    const catalog = existingCatalog ?? old.folders ?? readIfPresent(path.join(legacyProfile, 'folder-catalog.json'), parseJson) ?? [];
    // An existing portable catalog records removals too. Only the initial
    // import, with no portable catalog, may append the older active folder.
    const folder = existingCatalog === undefined || (Array.isArray(existingCatalog) && existingCatalog.includes(old.folder))
      ? old.folder ?? null : null;
    const folders = [...new Set([...(Array.isArray(catalog) ? catalog : []), folder].filter(x => typeof x === 'string' && x))];
    if (existingCatalog === undefined) writeJson(paths.catalog, folders);
    writeJson(paths.preferences, { ...old, folder, folders, state: old.state ?? {} });
  } else if (Array.isArray(localPreferences?.folders)) {
    let backup;
    try { backup = readIfPresent(paths.catalog, parseJson); }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    if (JSON.stringify(backup) !== JSON.stringify(localPreferences.folders)) {
      writeJson(paths.catalog, localPreferences.folders);
    }
  }

  const retry = path.join(paths.directory, '.legacy-lyrics-pending');
  // A copied Data directory is authoritative. Only open Documents when a
  // first import is needed, or when a previous read of that file failed.
  if (fs.existsSync(paths.lyrics) && !fs.existsSync(retry)) return '';
  let oldLyrics;
  try {
    oldLyrics = readIfPresent(legacyLyricsPath(), readLyrics);
  } catch {
    writeJson(retry, true);
    return 'Lirik lama dari Dokumen belum terbaca. ListPlayer menyimpan lirik baru di folder Data.';
  }
  if (oldLyrics !== undefined) {
    const localLyrics = readIfPresent(paths.lyrics, readLyrics);
    writeLyrics(paths.lyrics, { ...oldLyrics, ...localLyrics });
  }
  fs.rmSync(retry, { force: true });
  return '';
}

module.exports = { portablePaths, initializePortableData, writeJson };
