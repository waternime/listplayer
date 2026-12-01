(() => {
  'use strict';

  const byId = id => document.getElementById(id);
  const host = window.listPlayerHost;
  const lyricStore = window.WaternimeLyrics;
  const mediaElement = byId('media');
  const native = { active: false, trackId: null, currentTime: 0, duration: NaN,
    paused: true, ended: false, videoWidth: 0, videoHeight: 0, readyState: 0, error: null };
  const media = new Proxy(mediaElement, {
    get(target, property) {
      if (native.active) {
        if (property === 'play') return () => host.codecPlayer.command('play');
        if (property === 'pause') return () => { host.codecPlayer.command('pause').catch(() => {}); };
        if (property === 'load') return () => {};
        if (property === 'currentSrc') return target.src;
        if (property in native) return native[property];
      }
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
    set(target, property, value) {
      if (native.active) {
        if (property === 'currentTime') {
          native.currentTime = value;
          host.codecPlayer.command('seek', value).catch(() => {});
          return true;
        }
        if (property === 'volume' || property === 'muted') {
          Reflect.set(target, property, value, target);
          host.codecPlayer.command('volume', target.muted ? 0 : target.volume).catch(() => {});
          return true;
        }
      }
      return Reflect.set(target, property, value, target);
    },
  });
  const pickerButtons = document.querySelectorAll('[data-action="folder"]');
  const stage = byId('stage');
  const controls = byId('video-controls');
  const welcomeTitle = byId('empty-title').textContent;
  const welcomeHint = byId('empty-hint').textContent;
  const collator = new Intl.Collator('id', { numeric: true, sensitivity: 'base' });
  let state = { volume: 1, muted: false, sessions: {}, lyrics: {} };
  let folder = null;
  let catalog = [];
  let restoreUnavailable = false;
  let tracks = [];
  let index = -1;
  let pendingPosition = null;
  let intendPlay = false;
  let playbackGeneration = 0;
  let lastCheckpoint = 0;
  let ready = false;
  let picking = false;
  let editingId = null;
  let migratingLyrics = null;
  let transferringLyrics = false;
  let statusTimeout;
  let controlsTimeout;
  let touchingControl = false;
  let touchOnSurface = false;
  let tapStart = null;
  let lastTap = null;
  let seekFeedbackTimeout;
  let saveQueue = Promise.resolve();
  let compatibilityPending = false;
  let compatibilityFailedTrack = null;
  let stream = null;
  const drafts = new Map();

  const current = () => tracks[index];
  const folderKey = () => String(folder.id || folder.name);
  const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
  const objectMap = value => Object.assign(Object.create(null),
    value && typeof value === 'object' && !Array.isArray(value) ? value : {});

  const playbackTime = () => stream ? stream.offset + (Number.isFinite(media.currentTime) ? media.currentTime : 0) : media.currentTime;
  const playbackDuration = () => stream ? stream.duration : media.duration;

  function syncNativeBounds() {
    if (!native.active || !host.codecPlayer) return;
    const rect = stage.getBoundingClientRect();
    const bar = controls.getBoundingClientRect();
    const visible = !byId('player-view').hidden;
    host.codecPlayer.setBounds(visible ? {
      x: rect.left, y: rect.top, width: rect.width, height: Math.max(0, bar.top - rect.top),
    } : { x: 0, y: 0, width: 0, height: 0 }).catch(() => {});
  }

  function closeCompatibility() {
    const hadStream = Boolean(stream);
    compatibilityPending = false;
    stream = null;
    if (native.active) {
      native.active = false;
      native.trackId = null;
      host.codecPlayer.command('close').catch(() => {});
    }
    mediaElement.style.visibility = '';
    if (hadStream) host.stopFallback?.().catch(() => {});
  }

  function seekTo(position) {
    const duration = playbackDuration();
    if (!Number.isFinite(duration) || duration <= 0) return;
    const target = clamp(position, 0, Math.max(0, duration - 0.05));
    pendingPosition = null;
    if (stream) {
      const shouldPlay = intendPlay && !media.paused;
      stream.offset = target;
      mediaElement.pause();
      mediaElement.src = stream.url + '?start=' + target;
      mediaElement.load();
      if (shouldPlay) play();
    } else media.currentTime = target;
    updateTime();
  }

  async function startCompatibility() {
    const track = current();
    if (!track || track.type !== 'video' || compatibilityPending || compatibilityFailedTrack === track.id || stream || native.active ||
        (!host.prepareFallback && !host.codecPlayer)) return false;
    const generation = playbackGeneration;
    const at = pendingPosition ?? (Number.isFinite(mediaElement.currentTime) ? mediaElement.currentTime : 0);
    const shouldPlay = intendPlay;
    compatibilityPending = true;
    const notice = byId('media-notice');
    notice.hidden = false;
    notice.textContent = 'Menyiapkan pemutar untuk video ini…';
    byId('vlc-fallback').hidden = true;
    try {
      mediaElement.pause();
      if (host.codecPlayer) {
        if (generation !== playbackGeneration) return true;
        native.active = true;
        native.trackId = track.id;
        native.currentTime = at;
        native.paused = !shouldPlay;
        native.readyState = 0;
        native.error = null;
        pendingPosition = null;
        mediaElement.style.visibility = 'hidden';
        syncNativeBounds();
        await host.codecPlayer.open(track.id, at, shouldPlay);
        if (generation !== playbackGeneration) return true;
        host.codecPlayer.command('volume', state.muted ? 0 : state.volume).catch(() => {});
        intendPlay = shouldPlay;
      } else {
        const prepared = await host.prepareFallback(track.id);
        if (generation !== playbackGeneration) return true;
        if (!prepared?.url || !Number.isFinite(prepared.duration)) throw new Error('Aliran video tidak tersedia.');
        stream = { url: prepared.url, duration: prepared.duration, offset: at };
        pendingPosition = null;
        mediaElement.pause();
        mediaElement.src = prepared.url + '?start=' + at;
        mediaElement.load();
        intendPlay = shouldPlay;
        if (shouldPlay) play();
      }
      notice.hidden = true;
      notice.textContent = '';
      updateTransport();
      return true;
    } catch {
      if (generation === playbackGeneration) {
        closeCompatibility();
        compatibilityFailedTrack = track.id;
        notice.textContent = 'Video ini belum bisa dibaca. Periksa pemutar codec tambahan atau buka berkas dengan VLC.';
        notice.hidden = false;
        byId('vlc-fallback').hidden = !host.openInVlc;
      }
      return false;
    } finally { compatibilityPending = false; }
  }

  function notify(message) {
    clearTimeout(statusTimeout);
    const status = byId('status');
    status.hidden = false;
    status.textContent = message;
    statusTimeout = setTimeout(() => { status.textContent = ''; }, 5500);
  }

  function displayTime(seconds) {
    const value = Math.max(0, Math.floor(seconds || 0));
    const hours = Math.floor(value / 3600);
    const minutes = Math.floor(value / 60) % 60;
    const tail = String(value % 60).padStart(2, '0');
    return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + tail : minutes + ':' + tail;
  }

  function details(track) {
    const filename = track.name.replace(/\.[^.]+$/, '') || track.name;
    const divider = filename.indexOf(' - ');
    const title = divider > 0 ? filename.slice(divider + 3).trim() || filename : filename;
    const artist = divider > 0 ? filename.slice(0, divider).trim() : '';
    const parent = track.relativePath?.split(/[\\/]/).slice(0, -1).join(' / ');
    const extension = track.name.match(/\.([^.]+)$/)?.[1]?.toUpperCase();
    return { title, artist: artist || parent || folder.name, format: extension || track.type };
  }

  function rememberPosition() {
    if (!current() || !folder) return;
    const position = pendingPosition ?? (Number.isFinite(playbackTime()) ? playbackTime() : 0);
    state.sessions[folderKey()] = { trackId: current().id, position, playing: intendPlay };
  }

  function save() {
    if (!ready) return Promise.resolve();
    rememberPosition();
    lastCheckpoint = Date.now();
    const snapshot = JSON.parse(JSON.stringify(state));
    const operation = saveQueue.then(() => host.saveState(snapshot));
    saveQueue = operation.catch(() => notify('Perubahan belum tersimpan. Periksa ruang penyimpanan perangkat.'));
    return operation;
  }

  function checkpoint() { return save().catch(() => {}); }
  window.listPlayerCheckpoint = checkpoint;
  window.addEventListener('listplayercheckpoint', event => {
    const saving = checkpoint();
    event.detail?.waitUntil?.(saving);
  });
  window.addEventListener('pagehide', checkpoint);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) checkpoint();
  });

  function setRange(id, value, max) {
    const input = byId(id);
    input.max = String(max || 1);
    input.value = String(value);
    input.style.setProperty('--progress', (max ? clamp(value / max, 0, 1) * 100 : 0) + '%');
  }

  function updateTime() {
    const duration = Number.isFinite(playbackDuration()) && current() ? playbackDuration() : 0;
    const position = current() ? (pendingPosition ?? playbackTime()) || 0 : 0;
    byId('current-time').textContent = displayTime(position);
    byId('duration').textContent = displayTime(duration);
    setRange('seek', position, duration);
    byId('seek').disabled = !duration;
    byId('seek').setAttribute('aria-valuetext', displayTime(position) + ' dari ' + displayTime(duration));
    byId('prev').disabled = !current() || (index === 0 && position < 0.25);
  }

  function updateVolume() {
    media.volume = state.volume;
    media.muted = state.muted;
    setRange('volume', state.muted ? 0 : state.volume, 1);
    const silent = state.muted || state.volume === 0;
    byId('mute').setAttribute('aria-pressed', String(silent));
    byId('mute').setAttribute('aria-label', silent ? 'Aktifkan suara' : 'Bisukan suara');
    byId('mute').title = byId('mute').getAttribute('aria-label');
    byId('volume').setAttribute('aria-valuetext', Math.round((state.muted ? 0 : state.volume) * 100) + '%');
  }

  function updateTransport() {
    const track = current();
    const playing = Boolean(track && !media.paused && !media.ended);
    byId('play').disabled = !track;
    byId('play').setAttribute('aria-pressed', String(playing));
    byId('play').setAttribute('aria-label', playing ? 'Jeda' : 'Putar');
    byId('play').title = playing ? 'Jeda' : 'Putar';
    byId('next').disabled = index < 0 || index >= tracks.length - 1;
    byId('stage-expand').disabled = !track || track.type !== 'video';
    if (!playing) stage.classList.remove('controls-hidden');
    updateTime();
  }

  function revealControls() {
    stage.classList.remove('controls-hidden');
    clearTimeout(controlsTimeout);
    if (media.paused || current()?.type !== 'video') return;
    controlsTimeout = setTimeout(() => {
      if (!touchingControl && !media.paused && !media.ended && !controls.querySelector(':focus-visible')) {
        stage.classList.add('controls-hidden');
      }
    }, 2600);
  }

  function fitControlsToPicture() {
    // object-fit: contain can leave black bars on either axis. Anchor the
    // timeline to the displayed frame even in a tall window or fullscreen.
    let side = 0;
    let bottom = 0;
    if (current()?.type === 'video' && media.videoWidth && media.videoHeight) {
      const scale = Math.min(stage.clientWidth / media.videoWidth, stage.clientHeight / media.videoHeight);
      side = Math.max(0, (stage.clientWidth - scale * media.videoWidth) / 2);
      bottom = Math.max(0, (stage.clientHeight - scale * media.videoHeight) / 2);
    }
    stage.style.setProperty('--picture-side', side + 'px');
    stage.style.setProperty('--picture-bottom', bottom + 'px');
  }

  function icon(symbol) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(svg.namespaceURI, 'use');
    use.setAttribute('href', '#i-' + symbol);
    svg.append(use);
    return svg;
  }

  function span(className, content = '') {
    const element = document.createElement('span');
    element.className = className;
    element.textContent = content;
    return element;
  }

  function makeRow(track, rowIndex) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'track-row';
    row.dataset.index = String(rowIndex);
    row.title = track.relativePath || track.name;
    const model = details(track);
    const number = span('track-number', String(rowIndex + 1).padStart(2, '0'));
    const thumbnail = span('track-icon');
    thumbnail.append(icon(track.type === 'video' ? 'video' : 'note'));
    const copy = span('track-copy', '');
    copy.append(span('track-name', model.title), span('track-meta', model.artist));
    row.append(number, thumbnail, copy, span('track-length', model.format));
    return row;
  }

  function renderCollection() {
    const cards = catalog.map(item => {
      const entry = document.createElement('div');
      entry.className = 'folder-entry';
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'folder-card';
      card.dataset.id = item.id;
      const active = item.id === folder?.id;
      if (active) {
        card.setAttribute('aria-current', 'true');
        entry.classList.add('is-active');
      }
      const thumbnail = span('collection-icon');
      thumbnail.append(icon('folder'));
      const copy = span('folder-card-body');
      copy.append(span('folder-title', item.name));
      if (active || item.location) copy.append(span('folder-meta', [active ? 'Sedang dibuka' : '', item.location].filter(Boolean).join(' · ')));
      const arrow = span('folder-arrow');
      arrow.append(icon('arrow'));
      card.append(thumbnail, copy, arrow);
      card.title = item.location || item.name;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'folder-remove';
      remove.dataset.id = item.id;
      remove.title = 'Keluarkan ' + item.name + ' dari Koleksi';
      remove.setAttribute('aria-label', remove.title);
      remove.append(icon('remove-folder'));
      entry.append(card, remove);
      return entry;
    });
    byId('collection-list').replaceChildren(...cards);
    byId('collection-list').hidden = !cards.length;
    byId('library-count').textContent = cards.length + ' folder';
    byId('library-empty').hidden = Boolean(cards.length);
  }

  function renderLists() {
    const queueItems = document.createDocumentFragment();
    tracks.forEach((track, rowIndex) => queueItems.append(makeRow(track, rowIndex)));
    byId('queue-list').replaceChildren(queueItems);
    byId('queue-list').hidden = !tracks.length;
    byId('queue-count').textContent = tracks.length + ' media';
    byId('active-folder-name').textContent = folder?.name || 'Urutan putar';
    byId('queue-empty').hidden = tracks.length > 0;
    renderCollection();
    window.WaternimeThumbnails?.refresh(byId('queue-list'), tracks);
  }

  function renderLyrics() {
    const track = current();
    const text = lyricStore.find(state.lyrics, track);
    byId('lyrics-editor').hidden = !editingId;
    byId('lyrics-text').hidden = Boolean(editingId) || !text;
    byId('lyrics-text').textContent = text;
    byId('lyrics-empty').hidden = Boolean(editingId || text);
    byId('lyrics-edit').hidden = Boolean(editingId);
    byId('lyrics-edit').disabled = !track;
    const editButton = byId('lyrics-edit');
    const editLabel = editButton.querySelector('[data-label]') || editButton.querySelector('span');
    if (editLabel) editLabel.textContent = text ? 'Edit lirik' : 'Tambah lirik';
    editButton.setAttribute('aria-label', text ? 'Edit lirik' : 'Tambah lirik');
    if (byId('lyrics-hint')) byId('lyrics-hint').textContent = track
      ? 'Lirik yang kamu simpan akan muncul di sini.' : 'Pilih media untuk menambahkan lirik.';
  }

  function renderCurrent() {
    const track = current();
    const model = track && details(track);
    byId('now-heading').hidden = !track;
    byId('now-title').textContent = model?.title || '';
    byId('now-title').title = track?.name || '';
    const isVideo = track?.type === 'video';
    const isAudio = track?.type === 'audio';
    byId('audio-info').hidden = !isAudio;
    byId('audio-format').textContent = isAudio ? 'Audio · ' + model.format.toUpperCase() : '';
    byId('audio-title').textContent = isAudio ? model.title : '';
    byId('media-notice').hidden = true;
    byId('media-notice').textContent = '';
    byId('vlc-fallback').hidden = true;
    media.hidden = !isVideo;
    byId('stage-cover').hidden = Boolean(isVideo);
    byId('empty-prompt').hidden = Boolean(track);
    controls.hidden = !track;
    const missingTrack = !track && folder && Boolean(state.sessions[folderKey()]?.trackId);
    let title = welcomeTitle;
    let hint = welcomeHint;
    if (restoreUnavailable) {
      title = 'Folder terakhir belum tersedia';
      hint = 'Sambungkan penyimpanannya kembali, lalu buka folder dari Koleksi.';
    } else if (missingTrack) {
      title = 'Media terakhir belum tersedia';
      hint = 'Kembalikan file ke lokasi semula atau pilih media lain dari antrean.';
    } else if (folder && !tracks.length) {
      title = 'Folder ini belum berisi media';
      hint = 'Tambahkan video atau musik ke folder ini, lalu buka lagi dari Koleksi.';
    }
    byId('empty-title').textContent = title;
    byId('empty-hint').textContent = hint;
    byId('empty-library').hidden = !catalog.length;
    byId('empty-prompt').querySelector('[data-action="folder"]').hidden = Boolean(catalog.length);
    byId('stage').classList.toggle('is-audio', track?.type === 'audio');
    byId('stage').classList.toggle('has-track', Boolean(track));
    const queue = byId('queue-list');
    queue.querySelector('[aria-current]')?.removeAttribute('aria-current');
    const row = track && queue.children[index];
    if (row) {
      row.setAttribute('aria-current', 'true');
      const bounds = row.getBoundingClientRect();
      const frame = queue.getBoundingClientRect();
      if (bounds.top < frame.top) queue.scrollTop += bounds.top - frame.top;
      else if (bounds.bottom > frame.bottom) queue.scrollTop += bounds.bottom - frame.bottom;
    }
    if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
      navigator.mediaSession.metadata = model ? new MediaMetadata({ title: model.title, artist: model.artist }) : null;
    }
    updateTransport();
    fitControlsToPicture();
    revealControls();
    renderLyrics();
    if (track && Object.keys(state.lyrics).length) {
      lyricStore.identify(track).then(() => {
        if (current() !== track) return;
        if (lyricStore.promote(state.lyrics, [track])) checkpoint();
        renderLyrics();
      });
    }
  }

  function leaveEditor() {
    if (editingId) drafts.set(editingId, byId('lyrics-input').value);
    editingId = null;
  }

  function play() {
    if (!current()) return;
    const generation = playbackGeneration;
    intendPlay = true;
    if (media.ended) media.currentTime = 0;
    media.play().catch(error => {
      if (generation !== playbackGeneration || error.name === 'AbortError') return;
      intendPlay = false;
      updateTransport();
      checkpoint();
      if (error.name === 'NotAllowedError') notify('Tekan Putar untuk melanjutkan.');
    });
  }

  function selectTrack(newIndex, position, playing, savePrevious = true) {
    if (savePrevious) rememberPosition();
    clearGesture();
    leaveEditor();
    playbackGeneration++;
    closeCompatibility();
    compatibilityFailedTrack = null;
    media.pause();
    index = newIndex;
    pendingPosition = current() && position > 0 ? position : null;
    intendPlay = Boolean(current() && playing);
    if (current()) media.src = current().url;
    else media.removeAttribute('src');
    media.load();
    renderCurrent();
    if (intendPlay) play();
    checkpoint();
  }

  function openFolder(result, fromPicker) {
    rememberPosition();
    restoreUnavailable = false;
    folder = result;
    tracks = result.tracks.map(track => ({ ...track })).sort((a, b) => {
      if (a.type !== b.type) return a.type === 'video' ? -1 : 1;
      return collator.compare(a.relativePath || a.name, b.relativePath || b.name);
    });
    const session = state.sessions[folderKey()];
    const restored = session ? tracks.findIndex(track => track.id === session.trackId) : -1;
    renderLists();
    // A removable drive or a moved file can reappear days later. Keep its
    // checkpoint until the listener explicitly chooses another track.
    const target = session?.trackId ? restored : tracks.length ? 0 : -1;
    selectTrack(target,
      restored >= 0 && Number.isFinite(session.position) ? session.position : 0,
      restored >= 0 ? session.playing : fromPicker, false);
    if (!tracks.length) notify('Folder ini kosong atau belum berisi format media yang dikenali.');
  }

  function pickerDisabled(disabled) {
    for (const button of pickerButtons) button.disabled = disabled;
    for (const button of byId('collection-list').querySelectorAll('button')) button.disabled = disabled;
    byId('collection-list').setAttribute('aria-busy', String(disabled));
  }

  async function removeFolder(id) {
    if (!ready || picking) return;
    const itemIndex = catalog.findIndex(item => item.id === id);
    if (itemIndex < 0) return;
    const name = catalog[itemIndex].name;
    const focusInCollection = byId('collection-list').contains(document.activeElement);
    picking = true;
    pickerDisabled(true);
    try {
      if (folder?.id === id) await checkpoint();
      const result = await host.removeFolder(id);
      catalog = catalog.filter(item => item.id !== id);
      if (result.activeRemoved || folder?.id === id) {
        folder = null;
        tracks = [];
        restoreUnavailable = false;
        renderLists();
        selectTrack(-1, 0, false, false);
      } else {
        renderCollection();
      }
      notify(result.removed ? name + ' dikeluarkan dari Koleksi. File tetap di perangkat.' : 'Folder ini sudah tidak ada di Koleksi.');
    } catch {
      notify('Folder belum bisa dikeluarkan dari Koleksi. Coba lagi.');
    } finally {
      picking = false;
      pickerDisabled(false);
      if (focusInCollection && !byId('library-view').hidden && document.activeElement === document.body) {
        const cards = byId('collection-list').querySelectorAll('.folder-card');
        const target = cards[Math.min(itemIndex, cards.length - 1)] || byId('library-view').querySelector('[data-action="folder"]');
        target.focus();
      }
    }
  }

  async function chooseFolder(id) {
    if (!ready || picking) return;
    if (id && id === folder?.id && current()) {
      showView('player');
      return;
    }
    picking = true;
    pickerDisabled(true);
    try {
      const activate = Boolean(id) || !catalog.length;
      const result = id ? await host.openFolder(id) : await host.pickFolder(activate);
      if (!result) return;
      const existing = catalog.some(item => item.id === result.id);
      if (!existing) catalog.push({ id: result.id, name: result.name });
      if (activate) {
        openFolder(result, true);
        showView('player');
      }
      catalog = await host.listFolders();
      renderCollection();
      migrateLyrics().catch(() => {});
      if (!activate) notify(existing ? 'Folder ini sudah ada di Koleksi.' : 'Folder ditambahkan ke Koleksi.');
    } catch (error) {
      if (error.name !== 'AbortError') notify('Folder belum bisa dibuka. Periksa akses folder dan sambungkan penyimpanannya.');
    } finally {
      picking = false;
      pickerDisabled(false);
    }
  }

  function showView(view) {
    clearGesture();
    for (const item of ['player', 'library']) {
      byId(item + '-view').hidden = item !== view;
      const nav = byId('nav-' + item);
      if (view === item) nav.setAttribute('aria-current', 'page');
      else nav.removeAttribute('aria-current');
    }
    if (view === 'player') revealControls();
    syncNativeBounds();
  }

  function showTab(tab) {
    for (const name of ['queue', 'lyrics']) {
      const selected = name === tab;
      byId('tab-' + name).setAttribute('aria-selected', String(selected));
      byId('tab-' + name).tabIndex = selected ? 0 : -1;
      byId('panel-' + name).hidden = !selected;
    }
  }

  function togglePlay() {
    if (!current()) return;
    if (media.paused) play();
    else { intendPlay = false; media.pause(); }
  }

  function clearGesture() {
    tapStart = null;
    lastTap = null;
    clearTimeout(seekFeedbackTimeout);
    byId('seek-feedback').hidden = true;
  }

  function skipSeconds(direction) {
    if (!current() || !Number.isFinite(playbackDuration()) || playbackDuration() <= 0) return;
    seekTo(playbackTime() + 10 * direction);
    revealControls();
    const feedback = byId('seek-feedback');
    feedback.dataset.side = direction < 0 ? 'left' : 'right';
    feedback.textContent = direction < 0 ? '−10 dtk' : '+10 dtk';
    feedback.hidden = false;
    clearTimeout(seekFeedbackTimeout);
    seekFeedbackTimeout = setTimeout(() => { feedback.hidden = true; }, 750);
    checkpoint();
  }

  function tapSide(x, y) {
    const bounds = stage.getBoundingClientRect();
    let width = bounds.width;
    let height = bounds.height;
    if (current()?.type === 'video' && media.videoWidth && media.videoHeight) {
      const scale = Math.min(width / media.videoWidth, height / media.videoHeight);
      width = media.videoWidth * scale;
      height = media.videoHeight * scale;
    }
    const centerX = bounds.left + bounds.width / 2;
    const centerY = bounds.top + bounds.height / 2;
    if (Math.abs(x - centerX) > width / 2 || Math.abs(y - centerY) > height / 2) return 0;
    return x < centerX ? -1 : 1;
  }

  function previous() {
    if (index > 0) selectTrack(index - 1, 0, true);
    else if (current()) { seekTo(0); checkpoint(); }
  }

  function next() {
    if (index >= 0 && index + 1 < tracks.length) selectTrack(index + 1, 0, true);
  }

  async function fullscreen() {
    if (current()?.type !== 'video') return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await byId('stage').requestFullscreen();
    } catch { notify('Layar penuh belum tersedia di perangkat ini.'); }
  }

  for (const button of pickerButtons) button.addEventListener('click', () => chooseFolder());
  byId('empty-library').addEventListener('click', () => showView('library'));
  for (const name of ['player', 'library']) byId('nav-' + name).addEventListener('click', () => showView(name));
  for (const name of ['queue', 'lyrics']) {
    const tab = byId('tab-' + name);
    tab.addEventListener('click', () => showTab(name));
    tab.addEventListener('keydown', e => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      const other = e.key === 'Home' ? 'queue' : e.key === 'End' ? 'lyrics' : name === 'queue' ? 'lyrics' : 'queue';
      e.preventDefault(); showTab(other); byId('tab-' + other).focus();
    });
  }
  byId('collection-list').addEventListener('click', event => {
    const remove = event.target.closest('.folder-remove');
    if (remove) { removeFolder(remove.dataset.id); return; }
    const card = event.target.closest('.folder-card');
    if (card) chooseFolder(card.dataset.id);
  });
  byId('queue-list').addEventListener('click', event => {
    const row = event.target.closest('.track-row');
    if (!row) return;
    const target = Number(row.dataset.index);
    if (target !== index) selectTrack(target, 0, true);
    else play();
  });
  byId('prev').addEventListener('click', previous);
  byId('next').addEventListener('click', next);
  byId('play').addEventListener('click', togglePlay);
  stage.addEventListener('pointermove', event => {
    if (event.pointerType !== 'touch') revealControls();
    if (tapStart?.id === event.pointerId && Math.hypot(event.clientX - tapStart.x, event.clientY - tapStart.y) > 14) {
      tapStart = null;
      lastTap = null;
    }
  });
  stage.addEventListener('pointerdown', event => {
    const surface = event.target === mediaElement || event.target === byId('stage-cover');
    touchOnSurface = event.pointerType === 'touch' && surface;
    if (current() && touchOnSurface && event.isPrimary) {
      tapStart = { id: event.pointerId, time: event.timeStamp, x: event.clientX, y: event.clientY };
    } else {
      tapStart = lastTap = null;
    }
    touchingControl = controls.contains(event.target);
    revealControls();
  });
  function releaseControl() {
    if (!touchingControl) return;
    touchingControl = false;
    revealControls();
  }
  window.addEventListener('pointerup', event => {
    releaseControl();
    if (tapStart?.id !== event.pointerId) return;
    const start = tapStart;
    tapStart = null;
    const side = tapSide(event.clientX, event.clientY);
    if (!side || side !== tapSide(start.x, start.y) || event.timeStamp - start.time > 360 || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 14) {
      lastTap = null;
      return;
    }
    if (lastTap?.side === side && event.timeStamp - lastTap.time < 380 && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 44) {
      lastTap = null;
      skipSeconds(side);
    } else {
      lastTap = { side, time: event.timeStamp, x: event.clientX, y: event.clientY };
    }
  });
  window.addEventListener('pointercancel', () => { tapStart = lastTap = null; releaseControl(); });
  controls.addEventListener('focusin', revealControls);
  controls.addEventListener('focusout', revealControls);
  stage.addEventListener('click', event => {
    if (event.target !== mediaElement && event.target !== byId('stage-cover')) return;
    if (!touchOnSurface && event.pointerType !== 'touch' && !event.sourceCapabilities?.firesTouchEvents) togglePlay();
    revealControls();
  });
  byId('stage-expand').addEventListener('click', fullscreen);
  byId('vlc-fallback').addEventListener('click', async () => {
    if (!current() || !host.openInVlc) return;
    try {
      await checkpoint();
      media.pause();
      await host.openInVlc(current().id, Math.max(0, playbackTime() || 0));
      notify('Video dibuka di VLC.');
    } catch { notify('VLC belum dapat membuka video ini.'); }
  });
  document.addEventListener('fullscreenchange', () => {
    const label = document.fullscreenElement ? 'Keluar dari layar penuh' : 'Layar penuh';
    byId('stage-expand').setAttribute('aria-label', label);
    byId('stage-expand').title = label;
    revealControls();
    syncNativeBounds();
  });
  byId('seek').addEventListener('input', event => {
    if (stream) {
      pendingPosition = Number(event.target.value);
      updateTime();
    } else seekTo(Number(event.target.value));
  });
  byId('seek').addEventListener('change', () => {
    if (stream && pendingPosition !== null) seekTo(pendingPosition);
    checkpoint();
  });
  byId('volume').addEventListener('input', event => {
    state.volume = clamp(Number(event.target.value), 0, 1);
    state.muted = false;
    updateVolume();
  });
  byId('volume').addEventListener('change', checkpoint);
  byId('mute').addEventListener('click', () => {
    if (state.volume === 0) { state.volume = 0.6; state.muted = false; }
    else state.muted = !state.muted;
    updateVolume();
    checkpoint();
  });

  byId('lyrics-edit').addEventListener('click', async () => {
    const track = current();
    if (!track) return;
    await lyricStore.identify(track);
    if (current() !== track) return;
    editingId = track.id;
    byId('lyrics-input').value = drafts.get(editingId) ?? lyricStore.find(state.lyrics, track);
    renderLyrics(); byId('lyrics-input').focus();
  });
  byId('lyrics-cancel').addEventListener('click', () => {
    drafts.delete(editingId); editingId = null; renderLyrics(); byId('lyrics-edit').focus();
  });
  byId('lyrics-save').addEventListener('click', async () => {
    if (!editingId) return;
    const id = editingId;
    const value = byId('lyrics-input').value.trim();
    const track = current();
    if (track?.id !== id) return;
    await lyricStore.identify(track);
    if (editingId !== id || current() !== track) return;
    lyricStore.set(state.lyrics, track, value);
    try { await save(); } catch { return; }
    drafts.delete(id);
    if (editingId === id) {
      editingId = null; renderLyrics(); byId('lyrics-edit').focus();
    }
    notify(value ? 'Lirik tersimpan di perangkat ini.' : 'Lirik dihapus.');
  });

  function migrateLyrics() {
    if (migratingLyrics) return migratingLyrics;
    const oldIds = Object.keys(state.lyrics).filter(id => !id.startsWith(lyricStore.prefix));
    if (!oldIds.length || !host.resolveLyricsTracks) return Promise.resolve();
    migratingLyrics = host.resolveLyricsTracks(oldIds).then(async entries => {
      if (lyricStore.promote(state.lyrics, entries)) {
        renderLyrics();
        await save();
      }
    }).finally(() => { migratingLyrics = null; });
    return migratingLyrics;
  }

  async function setupLyricsTools() {
    try {
      const info = await host.getLyricsInfo();
      byId('lyrics-location').textContent = info.location;
      byId('lyrics-open-folder').hidden = !info.canReveal;
      if (info.warning) notify(info.warning);
    } catch { byId('lyrics-location').textContent = 'Lokasi penyimpanan belum tersedia.'; }
  }
  byId('lyrics-open-folder').addEventListener('click', async () => {
    try { await host.openLyricsFolder(); }
    catch { notify('Folder lirik belum bisa dibuka.'); }
  });

  async function transferLyrics(importing) {
    if (!ready || transferringLyrics) return;
    transferringLyrics = true;
    byId('lyrics-export').disabled = true;
    byId('lyrics-import').disabled = true;
    try {
      // Preserve lyrics for disconnected media even if some old IDs cannot
      // be resolved. Every export contains the full local collection.
      await migrateLyrics().catch(() => {});
      if (importing) {
        const incoming = await host.importLyrics();
        if (!incoming) return;
        const result = lyricStore.merge(state.lyrics, incoming);
        await save();
        await migrateLyrics().catch(() => {});
        const track = current();
        if (track) await lyricStore.identify(track);
        renderLyrics();
        let message = result.added + ' lirik ditambahkan.';
        if (result.conflicts) message += ' ' + result.conflicts + ' lirik lokal dipertahankan.';
        else if (!result.added) message = 'Semua lirik dalam cadangan sudah ada di perangkat ini.';
        notify(message);
      } else {
        if (await host.exportLyrics(JSON.parse(JSON.stringify(state.lyrics)))) notify('Cadangan lirik berhasil disimpan.');
      }
    } catch { notify(importing ? 'Impor gagal. Pilih berkas cadangan lirik ListPlayer yang valid.' : 'Cadangan belum tersimpan. Periksa lokasi penyimpanan.'); }
    finally {
      transferringLyrics = false;
      byId('lyrics-export').disabled = false;
      byId('lyrics-import').disabled = false;
    }
  }
  byId('lyrics-export').addEventListener('click', () => transferLyrics(false));
  byId('lyrics-import').addEventListener('click', () => transferLyrics(true));

  window.listPlayerCodecEvent = event => {
    if (!native.active || event?.trackId !== native.trackId || current()?.id !== native.trackId) return;
    if (event.type === 'seek') { skipSeconds(event.direction < 0 ? -1 : 1); return; }
    if (event.type === 'reveal') { revealControls(); return; }
    if (event.type === 'error') {
      native.error = { code: 3 };
      mediaElement.dispatchEvent(new Event('error'));
      return;
    }
    if (event.type === 'ended') {
      native.ended = true;
      native.paused = true;
      mediaElement.dispatchEvent(new Event('ended'));
      return;
    }
    if (event.type !== 'state') return;
    const wasReady = native.readyState >= 2;
    const wasPaused = native.paused;
    native.currentTime = Math.max(0, Number(event.currentTime) || 0);
    native.duration = Number(event.duration) > 0 ? Number(event.duration) : native.duration;
    native.paused = event.paused === true;
    native.ended = false;
    native.videoWidth = Number(event.videoWidth) || 0;
    native.videoHeight = Number(event.videoHeight) || 0;
    native.readyState = native.videoWidth > 0 && native.videoHeight > 0 ? 2 : 0;
    if (!wasReady && native.readyState >= 2) {
      mediaElement.dispatchEvent(new Event('loadedmetadata'));
      mediaElement.dispatchEvent(new Event('loadeddata'));
      mediaElement.dispatchEvent(new Event('resize'));
    }
    if (wasPaused !== native.paused) mediaElement.dispatchEvent(new Event(native.paused ? 'pause' : 'play'));
    mediaElement.dispatchEvent(new Event('timeupdate'));
  };
  window.listPlayerExternalResult = event => {
    if (event?.trackId !== current()?.id || !Number.isFinite(event.currentTime) || event.currentTime < 0) return;
    intendPlay = false;
    pendingPosition = event.currentTime;
    updateTransport();
    checkpoint();
  };

  media.addEventListener('loadedmetadata', () => {
    if (!current() || media.currentSrc !== media.src) return;
    if (pendingPosition !== null && !stream) {
      const duration = playbackDuration();
      media.currentTime = Number.isFinite(duration) ? clamp(pendingPosition, 0, Math.max(0, duration - 0.1)) : pendingPosition;
      pendingPosition = null;
    }
    fitControlsToPicture();
    updateTransport();
  });
  function checkVideoPicture() {
    if (current()?.type !== 'video' || compatibilityPending || compatibilityFailedTrack === current().id || native.active ||
        media.currentSrc !== media.src || media.readyState < 2 || media.error) return;
    const notice = byId('media-notice');
    notice.hidden = media.videoWidth > 0 && media.videoHeight > 0;
    notice.textContent = notice.hidden ? '' : stream
      ? 'Aliran video tambahan belum dapat menampilkan gambar. Coba buka dengan VLC.'
      : 'Gambar video belum terbaca. Menyiapkan pemutar tambahan…';
    if (!notice.hidden && !stream) startCompatibility();
  }
  media.addEventListener('loadeddata', checkVideoPicture);
  media.addEventListener('resize', () => { fitControlsToPicture(); checkVideoPicture(); });
  if (window.ResizeObserver) new ResizeObserver(() => { fitControlsToPicture(); syncNativeBounds(); }).observe(stage);
  else window.addEventListener('resize', () => { fitControlsToPicture(); syncNativeBounds(); });
  media.addEventListener('durationchange', updateTime);
  media.addEventListener('timeupdate', () => {
    updateTime();
    if (current() && !media.paused && Date.now() - lastCheckpoint >= 2000) checkpoint();
  });
  media.addEventListener('play', () => {
    if (!media.paused) intendPlay = true;
    updateTransport(); revealControls(); checkpoint();
  });
  media.addEventListener('pause', () => {
    if (media.paused && media.readyState >= 1 && !media.ended) intendPlay = false;
    updateTransport(); checkpoint();
  });
  media.addEventListener('ended', () => {
    if (!media.ended) return;
    if (index + 1 < tracks.length) next();
    else { intendPlay = false; media.currentTime = 0; updateTransport(); checkpoint(); }
  });
  media.addEventListener('error', () => {
    if (!current() || !media.error) return;
    if (!native.active && !stream && !compatibilityPending && (media.error.code === 3 || media.error.code === 4) &&
        current().type === 'video' && (host.codecPlayer || host.prepareFallback)) {
      startCompatibility();
      return;
    }
    intendPlay = false;
    const notice = byId('media-notice');
    const decodeFailure = media.error.code === 3 || media.error.code === 4;
    notice.textContent = native.active
      ? 'Decoder tambahan belum dapat memutar video ini. Coba buka dengan VLC.'
      : stream
        ? 'Aliran video tambahan terhenti. Coba buka dengan VLC.'
        : current().type === 'video' && decodeFailure
          ? 'Video belum dapat dibaca. Coba buka dengan VLC.'
          : 'Media gagal diputar. Periksa file atau pilih media lain dari antrean.';
    notice.hidden = false;
    byId('vlc-fallback').hidden = current().type !== 'video' || !host.openInVlc;
    updateTransport(); checkpoint();
  });

  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || byId('player-view').hidden || event.target.isContentEditable || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.target.closest('textarea, input, select, [role="tab"]')) return;
    if (current() && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      skipSeconds(event.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (event.target.closest('button')) return;
    if (event.code === 'Space' && current()) { event.preventDefault(); togglePlay(); revealControls(); }
  });
  if ('mediaSession' in navigator) {
    for (const [action, fn] of Object.entries({ play, pause: () => media.pause(), previoustrack: previous, nexttrack: next })) {
      try { navigator.mediaSession.setActionHandler(action, fn); } catch { /* Optional OS controls. */ }
    }
  }

  async function start() {
    pickerDisabled(true);
    try {
      const stored = await host.getState() || {};
      state = { volume: Number.isFinite(stored.volume) ? clamp(stored.volume, 0, 1) : 0.8,
        muted: stored.muted === true, sessions: objectMap(stored.sessions), lyrics: objectMap(stored.lyrics) };
      updateVolume();
      catalog = await host.listFolders();
      const savedFolder = await host.restoreFolder();
      ready = true;
      if (savedFolder) openFolder(savedFolder, false);
      else { renderLists(); renderCurrent(); }
    } catch {
      restoreUnavailable = catalog.length > 0;
      ready = true; renderLists(); renderCurrent(); updateVolume();
      notify('Folder terakhir belum bisa dibuka. Buka Koleksi untuk memilih folder.');
    } finally {
      pickerDisabled(false);
      setupLyricsTools();
      migrateLyrics().catch(() => {});
    }
  }
  start();
})();
