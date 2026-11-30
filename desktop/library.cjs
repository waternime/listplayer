const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');

const mediaTypes = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm',
  '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.ogv': 'video/ogg', '.avi': 'video/x-msvideo',
  '.3gp': 'video/3gpp', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4',
  '.aac': 'audio/aac', '.wav': 'audio/wav', '.flac': 'audio/flac',
  '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg',
  '.weba': 'audio/webm', '.aiff': 'audio/aiff', '.alac': 'audio/mp4',
};
const collator = new Intl.Collator('id', { numeric: true, sensitivity: 'base' });

function fingerprint(value) {
  return createHash('sha256').update(value).digest('hex');
}

function describeFolder(root) {
  return { id: fingerprint(root), name: path.basename(root) || root };
}

function isWithin(root, file) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

async function scan(folder) {
  const root = await fs.realpath(folder);
  const tracks = [];
  const entries = new Map();
  const pending = [root];
  while (pending.length) {
    const directory = pending.pop();
    let children;
    try {
      children = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (directory === root) throw error;
      continue;
    }
    for (const child of children) {
      const file = path.join(directory, child.name);
      if (child.isDirectory()) {
        pending.push(file);
        continue;
      }
      const mime = mediaTypes[path.extname(child.name).toLowerCase()];
      if (!child.isFile() || !mime) continue;
      let size;
      try {
        size = (await fs.stat(file)).size;
      } catch {
        continue; // A file can be removed or become inaccessible while scanning.
      }
      const id = fingerprint(file);
      const relativePath = path.relative(root, file).split(path.sep).join('/');
      tracks.push({
        id, name: child.name, relativePath, size,
        type: mime.startsWith('video/') ? 'video' : 'audio',
        url: 'sela://player/media/' + id,
      });
      entries.set(id, { file, mime });
    }
  }
  tracks.sort((a, b) => collator.compare(a.relativePath, b.relativePath) || a.relativePath.localeCompare(b.relativePath));
  return { root, entries, folder: { ...describeFolder(root), tracks } };
}

function byteRange(header, size) {
  if (!header) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(size - Number(match[2]), 0);
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start > end || start >= size || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return null;
  return { start, end };
}

async function resolveLyricsTracks(ids, folders, activeLibrary) {
  const remaining = new Set(ids.filter(id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)));
  const matches = [];
  for (const root of folders) {
    if (!remaining.size) break;
    let library;
    try {
      library = activeLibrary?.root === root ? activeLibrary : await scan(root);
    } catch {
      continue;
    }
    for (const track of library.folder.tracks) {
      if (!remaining.delete(track.id)) continue;
      const info = { id: track.id, name: track.name, size: track.size };
      let handle;
      try {
        const resolved = await fs.realpath(library.entries.get(track.id).file);
        if (isWithin(root, resolved)) {
          handle = await fs.open(resolved, 'r');
          const buffer = Buffer.alloc(Math.min(track.size, 65536));
          let offset = 0;
          while (offset < buffer.length) {
            const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
            if (!bytesRead) break;
            offset += bytesRead;
          }
          info.sample = createHash('sha256').update(buffer.subarray(0, offset)).digest('hex');
        }
      } catch {
        // The name and size still allow a match if the file becomes unavailable.
      } finally {
        if (handle) await handle.close();
      }
      matches.push(info);
    }
  }
  return matches;
}

async function serveMedia(request, library, id) {
  const entry = library?.entries.get(id);
  if (!entry) return new Response(null, { status: 404 });
  let handle;
  try {
    const resolved = await fs.realpath(entry.file);
    if (!isWithin(library.root, resolved)) return new Response(null, { status: 404 });
    handle = await fs.open(resolved, 'r');
    const stat = await handle.stat();
    if (!stat.isFile()) return new Response(null, { status: 404 });
    const range = request.headers.get('range');
    const bounds = byteRange(range, stat.size);
    const headers = { 'Content-Type': entry.mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
    if (!bounds) {
      headers['Content-Range'] = 'bytes */' + stat.size;
      return new Response(null, { status: 416, headers });
    }
    const { start, end } = bounds;
    headers['Content-Length'] = String(end - start + 1);
    if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + stat.size;
    let body = null;
    if (request.method !== 'HEAD' && stat.size > 0) {
      const stream = handle.createReadStream({ start, end, autoClose: true });
      handle = null; // The stream owns the open file until playback finishes or is canceled.
      body = Readable.toWeb(stream, {
        strategy: { highWaterMark: stream.readableHighWaterMark, size: chunk => chunk.byteLength },
      });
    }
    return new Response(body, { status: range ? 206 : 200, headers });
  } catch {
    return new Response(null, { status: 404 });
  } finally {
    if (handle) await handle.close();
  }
}

module.exports = { scan, serveMedia, isWithin, describeFolder, resolveLyricsTracks };
