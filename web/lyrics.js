// Native hosts compute the same digest for lyrics from older releases. Only
// the opening 64 KiB are needed, even when the selected video is very large.
window.WaternimeLyrics = (() => {
  'use strict';

  const prefix = 'waternime:v1:';
  const sampleSize = 65536;
  const pending = new WeakMap();

  function keyFor(track) {
    if (!/^[0-9a-f]{64}$/.test(track.sample || '')) return null;
    const size = Number.isSafeInteger(track.size) && track.size >= 0 ? track.size : '?';
    return prefix + size + ':' + track.sample + '/' + track.name.normalize('NFC');
  }

  function existingKey(lyrics, key) {
    if (!key || Object.hasOwn(lyrics, key)) return key;
    const identity = key.slice(0, key.indexOf('/') + 1);
    return Object.keys(lyrics).find(stored => stored.startsWith(identity)) || key;
  }

  function find(lyrics, track) {
    if (!track) return '';
    const key = existingKey(lyrics, keyFor(track));
    return lyrics[track.id] || (key && lyrics[key]) || '';
  }

  async function sampleTrack(track) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const response = await fetch(track.url, { headers: { Range: 'bytes=0-65535' }, signal: controller.signal });
      if (!response.ok || !response.body || !window.crypto?.subtle) return;
      const length = response.status === 206 ? response.headers.get('Content-Range')?.match(/\/(\d+)$/)?.[1]
        : response.headers.get('Content-Length');
      if (length && Number.isSafeInteger(Number(length))) track.size = Number(length);
      const reader = response.body.getReader();
      const data = new Uint8Array(sampleSize);
      let bytes = 0;
      try {
        while (bytes < sampleSize) {
          const chunk = await reader.read();
          if (chunk.done) break;
          const part = chunk.value.subarray(0, sampleSize - bytes);
          data.set(part, bytes);
          bytes += part.byteLength;
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      if (!bytes) return;
      const digest = await crypto.subtle.digest('SHA-256', data.subarray(0, bytes));
      track.sample = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    } catch {
      // A disconnected file can still keep a legacy lyric until it is readable.
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  async function identify(track) {
    if (!track || keyFor(track)) return;
    if (!pending.has(track)) pending.set(track, sampleTrack(track).finally(() => pending.delete(track)));
    await pending.get(track);
  }

  function promote(lyrics, tracks) {
    let changed = false;
    for (const track of tracks) {
      const text = lyrics[track.id];
      const key = existingKey(lyrics, keyFor(track));
      if (!text || !key || (lyrics[key] && lyrics[key] !== text)) continue;
      lyrics[key] = text;
      delete lyrics[track.id];
      changed = true;
    }
    return changed;
  }

  function set(lyrics, track, text) {
    const key = existingKey(lyrics, keyFor(track)) || track.id;
    if (key !== track.id) delete lyrics[track.id];
    if (text) lyrics[key] = text;
    else delete lyrics[key];
  }

  function merge(lyrics, incoming) {
    let added = 0;
    let conflicts = 0;
    for (const [key, text] of Object.entries(incoming)) {
      if (typeof text !== 'string' || !text.trim()) continue;
      const target = key.startsWith(prefix) && key.includes('/') ? existingKey(lyrics, key) : key;
      if (Object.hasOwn(lyrics, target)) {
        if (lyrics[target] !== text) conflicts++;
      } else {
        lyrics[target] = text;
        added++;
      }
    }
    return { added, conflicts };
  }

  return Object.freeze({ prefix, identify, find, promote, set, merge, keyFor });
})();
