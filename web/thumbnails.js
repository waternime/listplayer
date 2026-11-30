(() => {
  'use strict';

  const cacheLimit = 48;
  let dispose = () => {};

  function refresh(queue, tracks) {
    dispose();
    dispose = () => {};
    if (!queue || !tracks.length || !window.IntersectionObserver) return;

    const decoder = document.createElement('video');
    decoder.muted = true;
    decoder.defaultMuted = true;
    decoder.playsInline = true;
    decoder.preload = 'auto';
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return;

    const near = new Set();
    const waiting = new Set();
    const images = new Map();
    const failed = new WeakSet();
    let activeRow = null;
    let cancelRead = null;
    let closed = false;

    function readFrame(url) {
      return new Promise(resolve => {
        let finished = false;
        let seeking = false;
        let capturing = false;

        function finish(blob) {
          if (finished) return;
          finished = true;
          clearTimeout(timeout);
          cancelRead = null;
          decoder.onloadedmetadata = decoder.onloadeddata = decoder.onseeked = decoder.onerror = null;
          decoder.removeAttribute('src');
          decoder.load();
          resolve(blob);
        }

        function capture() {
          if (capturing || seeking || decoder.readyState < 2) return;
          if (!decoder.videoWidth || !decoder.videoHeight) return finish(null);
          capturing = true;
          const scale = Math.min(128 / decoder.videoWidth, 80 / decoder.videoHeight, 1);
          canvas.width = Math.max(1, Math.round(decoder.videoWidth * scale));
          canvas.height = Math.max(1, Math.round(decoder.videoHeight * scale));
          try {
            context.drawImage(decoder, 0, 0, canvas.width, canvas.height);
            canvas.toBlob(finish, 'image/jpeg', 0.8);
          } catch {
            finish(null);
          }
        }

        cancelRead = () => finish(null);
        const timeout = setTimeout(cancelRead, 6000);
        decoder.onerror = cancelRead;
        decoder.onloadedmetadata = () => {
          // Skip the initial frame, which often belongs to an opening fade.
          const time = Number.isFinite(decoder.duration) ? Math.min(2, decoder.duration / 8) : 0;
          if (!time) return capture();
          seeking = true;
          try { decoder.currentTime = time; } catch { seeking = false; capture(); }
        };
        decoder.onseeked = () => { seeking = false; capture(); };
        decoder.onloadeddata = capture;
        decoder.src = url;
      });
    }

    function display(row, url) {
      const holder = row.querySelector('.track-icon');
      if (!holder || holder.querySelector('img')) return;
      const image = document.createElement('img');
      image.alt = '';
      image.decoding = 'async';
      image.onerror = () => image.remove();
      image.src = url;
      holder.append(image);
    }

    // Keep recent frames for reverse scrolling, with live images pinned until they leave view.
    function trimCache() {
      for (const [row, url] of images) {
        if (images.size <= cacheLimit) break;
        if (near.has(row)) continue;
        URL.revokeObjectURL(url);
        images.delete(row);
      }
    }

    async function drain() {
      if (activeRow) return;
      while (!closed && waiting.size) {
        const row = waiting.values().next().value;
        waiting.delete(row);
        activeRow = row;
        const blob = await readFrame(tracks[Number(row.dataset.index)].url);
        activeRow = null;
        if (closed || !near.has(row)) continue;
        if (blob) {
          const url = URL.createObjectURL(blob);
          images.set(row, url);
          display(row, url);
          trimCache();
        } else {
          failed.add(row);
        }
      }
    }

    const observer = new IntersectionObserver(entries => {
      if (closed) return;
      for (const entry of entries) {
        const row = entry.target;
        if (!entry.isIntersecting) {
          near.delete(row);
          waiting.delete(row);
          row.querySelector('.track-icon img')?.remove();
          if (row === activeRow) cancelRead?.();
          continue;
        }
        near.add(row);
        if (images.has(row)) {
          const url = images.get(row);
          images.delete(row);
          images.set(row, url);
          display(row, url);
        } else if (row !== activeRow && !failed.has(row)) {
          waiting.add(row);
        }
      }
      trimCache();
      drain();
    }, { root: queue, rootMargin: '96px 0px' });

    for (const row of queue.querySelectorAll('.track-row[data-index]')) {
      const track = tracks[Number(row.dataset.index)];
      if (track?.type === 'video' && track.url) observer.observe(row);
    }
    dispose = () => {
      closed = true;
      observer.disconnect();
      cancelRead?.();
      waiting.clear();
      for (const row of near) row.querySelector('.track-icon img')?.remove();
      near.clear();
      for (const url of images.values()) URL.revokeObjectURL(url);
      images.clear();
    };
  }

  window.WaternimeThumbnails = { refresh };
  window.addEventListener('pagehide', event => { if (!event.persisted) dispose(); });
})();
