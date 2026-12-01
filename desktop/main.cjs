const { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { scan, serveMedia, isWithin, describeFolder, resolveLyricsTracks } = require('./library.cjs');
const { LyricsStore, validateMap, readLyrics, writeLyrics } = require('./lyrics.cjs');
const { portablePaths, initializePortableData, writeJson } = require('./portable-data.cjs');
const codecFallback = require('./codec-fallback.cjs');

app.setName('ListPlayer');
// Keep the runtime profile and single-instance lock compatible with Sela.
// Personal settings, the catalog and lyrics live beside the portable app.
const userData = app.commandLine.getSwitchValue('user-data-dir') || path.join(app.getPath('appData'), 'Sela');
fs.mkdirSync(userData, { recursive: true });
app.setPath('userData', path.resolve(userData));
app.setAppUserModelId('id.sela.player');
const page = 'sela://player/index.html';
const webRoot = path.join(__dirname, app.isPackaged ? 'web' : '../web');
const appDirectory = app.isPackaged ? path.dirname(process.execPath) : path.resolve(__dirname, '..');
const data = portablePaths(path.join(appDirectory, 'Data'));
let migrationWarning = '';
const policy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'none'";
let window;
let activeLibrary;
let preferences = { folder: null, folders: [], state: {} };
let folderOperation = Promise.resolve();

protocol.registerSchemesAsPrivileged([{
  scheme: 'sela',
  privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true },
}]);

function readLegacyCatalog() {
  // Sela rewrites player.json using only "folder" and "state" when it exits.
  try {
    const paths = JSON.parse(fs.readFileSync(data.catalog, 'utf8'));
    return Array.isArray(paths) ? paths : [];
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Tidak bisa membaca koleksi ListPlayer.', error.message);
    return [];
  }
}

function loadPreferences() {
  try {
    const saved = JSON.parse(fs.readFileSync(data.preferences, 'utf8'));
    const folder = typeof saved.folder === 'string' ? saved.folder : null;
    const hasCatalog = Array.isArray(saved.folders);
    const savedPaths = hasCatalog ? saved.folders : readLegacyCatalog();
    const folders = [...new Set(savedPaths.filter(item => typeof item === 'string'))];
    const addActive = folder && !folders.includes(folder);
    if (addActive) folders.push(folder);
    preferences = {
      ...saved, folder, folders,
      state: saved.state && typeof saved.state === 'object' && !Array.isArray(saved.state) ? saved.state : {},
    };
    if (addActive || (!hasCatalog && folders.length)) store(preferences, true);
  } catch (error) {
    throw new Error('Pengaturan pemutar tidak dapat dibaca. ' + error.message);
  }
}

function store(next, catalogChanged = false) {
  if (catalogChanged) writeJson(data.catalog, next.folders);
  try {
    writeJson(data.preferences, next);
  } catch (error) {
    if (catalogChanged) {
      // player.json is the commit point. Restore its previous catalog if the
      // commit fails. Startup also reconciles the backup after an interruption.
      try { writeJson(data.catalog, preferences.folders); }
      catch (repairError) { console.error('Cadangan daftar folder belum pulih.', repairError.message); }
    }
    throw error;
  }
  preferences = next;
}

async function handleRequest(request) {
  const url = new URL(request.url);
  if (url.host !== 'player') return new Response(null, { status: 404 });
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
  if (url.pathname.startsWith('/media/')) {
    return serveMedia(request, activeLibrary, url.pathname.slice('/media/'.length));
  }
  if (url.pathname.startsWith('/transcode/')) {
    return codecFallback.serve(request, activeLibrary, url.pathname.slice('/transcode/'.length), appDirectory);
  }
  try {
    const relative = decodeURIComponent(url.pathname).slice(1);
    const file = path.resolve(webRoot, relative);
    if (!isWithin(webRoot, file)) return new Response(null, { status: 404 });
    const result = await net.fetch(pathToFileURL(file).href, { method: request.method });
    const headers = new Headers(result.headers);
    headers.set('Content-Security-Policy', policy);
    return new Response(result.body, { status: result.status, headers });
  } catch {
    return new Response(null, { status: 404 });
  }
}

function trustedHandler(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || event.senderFrame.url !== page) {
      throw new Error('Permintaan dari halaman yang tidak dikenal.');
    }
    return handler(...args);
  });
}

function queueFolder(task) {
  const result = folderOperation.then(task);
  folderOperation = result.catch(() => {});
  return result;
}

async function loadFolder(root, activate) {
  const library = await scan(root);
  const folders = preferences.folders.includes(library.root) ? preferences.folders : [...preferences.folders, library.root];
  const folder = activate ? library.root : preferences.folder;
  if (folder !== preferences.folder || folders !== preferences.folders) {
    store({ ...preferences, folder, folders }, folders !== preferences.folders);
  }
  if (activate) {
    codecFallback.stop();
    activeLibrary = library;
  }
  return library.folder;
}

function registerChannels() {
  const lyrics = new LyricsStore(data.lyrics);
  const jsonFilter = [{ name: 'Lirik ListPlayer', extensions: ['json'] }];
  trustedHandler('folder:list', () => queueFolder(() => preferences.folders.map(root => ({
    ...describeFolder(root), location: root,
  }))));
  trustedHandler('folder:open', id => queueFolder(() => {
    const root = preferences.folders.find(folder => describeFolder(folder).id === id);
    if (!root) throw new Error('Folder belum ditambahkan ke koleksi.');
    return loadFolder(root, true);
  }));
  trustedHandler('folder:remove', id => queueFolder(() => {
    if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) throw new Error('ID folder tidak valid.');
    const root = preferences.folders.find(folder => describeFolder(folder).id === id);
    if (!root) return { removed: false, activeRemoved: false };
    const activeRemoved = preferences.folder === root;
    store({
      ...preferences,
      folder: activeRemoved ? null : preferences.folder,
      folders: preferences.folders.filter(folder => folder !== root),
    }, true);
    if (activeLibrary?.root === root) {
      codecFallback.stop();
      activeLibrary = null;
    }
    return { removed: true, activeRemoved };
  }));
  trustedHandler('folder:pick', (activate = true) => queueFolder(async () => {
    const result = await dialog.showOpenDialog(window, {
      title: 'Pilih folder musik atau video', properties: ['openDirectory'],
      defaultPath: preferences.folder || app.getPath('videos'),
    });
    if (result.canceled || !result.filePaths.length) return null;
    return loadFolder(result.filePaths[0], activate !== false);
  }));
  trustedHandler('folder:restore', () => queueFolder(async () => {
    if (!preferences.folder) return null;
    try {
      activeLibrary = await scan(preferences.folder);
      return activeLibrary.folder;
    } catch {
      throw new Error('Folder terakhir tidak dapat dibaca. Sambungkan kembali penyimpanannya atau pilih folder lain.');
    }
  }));
  trustedHandler('media:fallback', id => codecFallback.prepare(activeLibrary, id, appDirectory));
  trustedHandler('media:stop-fallback', () => codecFallback.stop());
  trustedHandler('media:open-vlc', (id, positionSeconds) => codecFallback.openInVlc(activeLibrary, id, positionSeconds));
  trustedHandler('lyrics:info', () => ({ location: lyrics.file, canReveal: true, warning: lyrics.warning || migrationWarning }));
  trustedHandler('lyrics:reveal', async () => {
    const folder = path.dirname(lyrics.file);
    fs.mkdirSync(folder, { recursive: true });
    const error = await shell.openPath(folder);
    if (error) throw new Error('Folder lirik gagal dibuka. ' + error);
  });
  trustedHandler('lyrics:export', async value => {
    validateMap(value);
    const result = await dialog.showSaveDialog(window, {
      title: 'Ekspor lirik', defaultPath: path.join(data.directory, 'ListPlayer-lirik.json'), filters: jsonFilter,
    });
    if (result.canceled || !result.filePath) return false;
    writeLyrics(result.filePath, lyrics.forExport(value));
    return true;
  });
  trustedHandler('lyrics:import', async () => {
    const result = await dialog.showOpenDialog(window, {
      title: 'Impor lirik', properties: ['openFile'], filters: jsonFilter,
    });
    if (result.canceled || !result.filePaths.length) return null;
    return readLyrics(result.filePaths[0]);
  });
  trustedHandler('lyrics:tracks', ids => {
    if (!Array.isArray(ids)) throw new Error('Daftar lagu tidak valid.');
    return resolveLyricsTracks(ids, preferences.folders, activeLibrary);
  });
  trustedHandler('state:read', () => {
    const { lyrics: legacy, ...other } = preferences.state;
    const effective = lyrics.load(legacy);
    if (Object.hasOwn(preferences.state, 'lyrics') && !lyrics.warning) {
      try {
        store({ ...preferences, state: other });
      } catch (error) {
        // The portable copy is durable. Retain the legacy copy if the profile
        // cannot be updated and retry cleanup on the next successful checkpoint.
        console.error('Pengaturan lama belum dapat diperbarui.', error.message);
      }
    }
    return { ...other, lyrics: effective };
  });
  trustedHandler('state:save', (state) => {
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('Pengaturan tidak valid.');
    const { lyrics: incoming, ...other } = state;
    const legacy = preferences.state.lyrics;
    let pendingLegacy = legacy;
    let lyricError;
    if (incoming !== undefined) {
      try {
        if (lyrics.save(incoming, legacy)) pendingLegacy = undefined;
      } catch (error) {
        lyrics.warning = error.message;
        lyricError = error;
      }
    }
    if (pendingLegacy !== undefined) other.lyrics = pendingLegacy;
    store({ ...preferences, state: other });
    if (lyricError) throw lyricError;
  });
}

function openPlayer() {
  window = new BrowserWindow({
    title: 'ListPlayer', width: 1380, height: 860, minWidth: 420, minHeight: 520,
    show: false, backgroundColor: '#101113', autoHideMenuBar: true,
    icon: path.join(__dirname, 'listplayer.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (url !== page) event.preventDefault(); });
  window.once('ready-to-show', () => window.show());
  let closing = false;
  window.on('close', (event) => {
    event.preventDefault();
    if (closing) return;
    closing = true;
    codecFallback.stop();
    const closingWindow = window;
    const flush = closingWindow.webContents.executeJavaScript(`(async () => {
      const writes = [];
      window.dispatchEvent(new CustomEvent('listplayercheckpoint', {
        detail: { waitUntil: (promise) => writes.push(Promise.resolve(promise)) }
      }));
      await Promise.allSettled(writes);
    })()`);
    const timer = setTimeout(() => { if (!closingWindow.isDestroyed()) closingWindow.destroy(); }, 2000);
    flush.catch(() => {}).finally(() => {
      clearTimeout(timer);
      if (!closingWindow.isDestroyed()) closingWindow.destroy();
    });
  });
  window.on('closed', () => { window = null; });
  window.loadURL(page);
}

const instanceFile = path.join(app.getPath('userData'), 'waternime-instance.json');
function sameVersionIsRunning() {
  try {
    const owner = JSON.parse(fs.readFileSync(instanceFile, 'utf8'));
    if (owner.version !== app.getVersion() || !Number.isInteger(owner.pid) || owner.pid < 1) return false;
    process.kill(owner.pid, 0); // Existence check only.
    return true;
  } catch {
    return false;
  }
}

if (!app.requestSingleInstanceLock()) {
  if (sameVersionIsRunning()) {
    app.quit();
  } else {
    app.whenReady().then(() => dialog.showMessageBox({
      type: 'info', title: 'ListPlayer ' + app.getVersion(), buttons: ['Mengerti'],
      message: 'Pemutar versi lain masih terbuka.',
      detail: 'Tutup pemutar yang masih terbuka, lalu buka kembali ListPlayer ' + app.getVersion() + '.',
    })).finally(() => app.quit());
  }
} else {
  try {
    writeJson(instanceFile, { version: app.getVersion(), pid: process.pid });
  } catch (error) {
    console.error('Versi pemutar yang aktif belum dapat dicatat.', error.message);
  }
  app.once('will-quit', () => {
    codecFallback.stop();
    try { fs.rmSync(instanceFile, { force: true }); } catch { /* A stale PID is ignored on the next launch. */ }
  });
  app.on('second-instance', () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });
  app.whenReady().then(() => {
    try {
      migrationWarning = initializePortableData(data, app.getPath('userData'),
        () => path.join(app.getPath('documents'), 'Waternime', 'Lirik', 'lirik.json'));
      loadPreferences();
    } catch (error) {
      dialog.showErrorBox('Folder data ListPlayer belum dapat dibuka',
        'Lokasi penyimpanan: ' + data.directory + '\n\n' +
        'Buka ListPlayer dari folder yang bisa kamu tulisi. Jika punya cadangan, periksa berkas Data sebelum menggantinya.\n\n' +
        error.message);
      app.quit();
      return;
    }
    protocol.handle('sela', handleRequest);
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
      callback(permission === 'fullscreen' && contents === window?.webContents && contents.getURL() === page);
    });
    registerChannels();
    openPlayer();
  });
  app.on('window-all-closed', () => app.quit());
}
