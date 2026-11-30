const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function validateMap(value) {
  if (!value || Array.isArray(value) || typeof value !== 'object' ||
      Object.values(value).some(text => typeof text !== 'string')) {
    throw new Error('Daftar lirik harus berisi teks untuk setiap lagu.');
  }
  return Object.assign(Object.create(null), value);
}

function readLyrics(file) {
  const bytes = fs.readFileSync(file);
  let data;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Error('File lirik harus berupa JSON UTF-8 yang valid.');
  }
  if (data?.format !== 'waternime-lyrics' || data.version !== 1) {
    throw new Error('Format file lirik tidak dikenali. Gunakan file ekspor lirik dari ListPlayer atau Waternime.');
  }
  return validateMap(data.lyrics);
}

function readOptional(file) {
  try {
    return readLyrics(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function writeLyrics(file, lyrics) {
  const data = { format: 'waternime-lyrics', version: 1, lyrics: validateMap(lyrics) };
  const temp = path.join(path.dirname(file), '.listplayer-' + randomUUID() + '.tmp');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', flag: 'wx', flush: true });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function identical(a, b) {
  return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => a[key] === b[key]);
}

class LyricsStore {
  constructor(file) {
    this.file = file;
    this.clientMap = Object.create(null);
    this.warning = '';
  }

  load(legacy) {
    const entries = validateMap(legacy || {});
    try {
      const disk = readOptional(this.file);
      const merged = Object.assign(Object.create(null), entries, disk);
      if (!disk || !identical(merged, disk)) writeLyrics(this.file, merged);
      this.clientMap = merged;
      this.warning = '';
      return merged;
    } catch (error) {
      this.clientMap = Object.assign(Object.create(null), entries, this.clientMap);
      this.warning = error.message;
      return this.clientMap;
    }
  }

  mergeEdits(next, disk) {
    const merged = Object.assign(Object.create(null), disk);
    for (const key of Object.keys(this.clientMap)) {
      if (!Object.hasOwn(next, key)) delete merged[key];
    }
    for (const [key, value] of Object.entries(next)) {
      if (value !== this.clientMap[key]) merged[key] = value;
    }
    return merged;
  }

  save(value, legacy) {
    const next = validateMap(value);
    if (identical(next, this.clientMap)) return !this.warning;
    const disk = readOptional(this.file) || Object.create(null);
    // Apply only actual edits from the renderer. A copied backup can independently
    // replace, add, or delete lyrics while playback is open.
    const merged = this.mergeEdits(next, Object.assign(Object.create(null), legacy, disk));
    if (!identical(merged, disk)) writeLyrics(this.file, merged);
    this.clientMap = next;
    this.warning = '';
    return true;
  }

  forExport(value) {
    const next = validateMap(value);
    return this.mergeEdits(next, readOptional(this.file) || Object.create(null));
  }
}

module.exports = { LyricsStore, validateMap, readLyrics, writeLyrics };
