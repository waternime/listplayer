const { app, BrowserWindow, dialog, ipcMain, net, protocol, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { scan, serveMedia, isWithin, describeFolder } = require('./library.cjs');

app.setName('Waternime');
// Reuse Sela's profile, including Chromium's single-instance lock.
const userData = app.commandLine.getSwitchValue('user-data-dir') || path.join(app.getPath('appData'), 'Sela');
fs.mkdirSync(userData, { recursive: true });
app.setPath('userData', path.resolve(userData));
app.setAppUserModelId('id.sela.player');
const page = 'sela://player/index.html';
const webRoot = path.join(__dirname, app.isPackaged ? 'web' : '../web');
const preferencesFile = path.join(app.getPath('userData'), 'player.json');
const catalogFile = path.join(app.getPath('userData'), 'folder-catalog.json');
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
    const paths = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
    return Array.isArray(paths) ? paths : [];
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Tidak bisa membaca koleksi Waternime.', error.message);
    return [];
  }
}

function loadPreferences() {
  try {
    const data = JSON.parse(fs.readFileSync(preferencesFile, 'utf8'));
    const folder = typeof data.folder === 'string' ? data.folder : null;
    const hasCatalog = Array.isArray(data.folders);
    const savedPaths = hasCatalog ? data.folders : readLegacyCatalog();
    const folders = [...new Set(savedPaths.filter(item => typeof item === 'string'))];
    const addActive = folder && !folders.includes(folder);
    if (addActive) folders.push(folder);
    preferences = {
      ...data, folder, folders,
      state: data.state && typeof data.state === 'object' && !Array.isArray(data.state) ? data.state : {},
    };
    if (addActive || (!hasCatalog && folders.length)) store(preferences, true);
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Tidak bisa membaca pengaturan Waternime.', error.message);
  }
}

function writeJson(file, value) {
  const temp = file + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(value), { encoding: 'utf8', flush: true });
  fs.renameSync(temp, file);
}

function store(next, catalogChanged = false) {
  if (catalogChanged) writeJson(catalogFile, next.folders);
  writeJson(preferencesFile, next);
  preferences = next;
}

async function handleRequest(request) {
  const url = new URL(request.url);
  if (url.host !== 'player') return new Response(null, { status: 404 });
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
  if (url.pathname.startsWith('/media/')) {
    return serveMedia(request, activeLibrary, url.pathname.slice('/media/'.length));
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
  if (activate) activeLibrary = library;
  return library.folder;
}

function registerChannels() {
  trustedHandler('folder:list', () => queueFolder(() => preferences.folders.map(root => ({
    ...describeFolder(root), location: root,
  }))));
  trustedHandler('folder:open', id => queueFolder(() => {
    const root = preferences.folders.find(folder => describeFolder(folder).id === id);
    if (!root) throw new Error('Folder belum ditambahkan ke koleksi.');
    return loadFolder(root, true);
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
  trustedHandler('state:read', () => preferences.state);
  trustedHandler('state:save', (state) => {
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('Pengaturan tidak valid.');
    store({ ...preferences, state });
  });
}

function openPlayer() {
  window = new BrowserWindow({
    title: 'Waternime', width: 1380, height: 860, minWidth: 420, minHeight: 520,
    show: false, backgroundColor: '#101113', autoHideMenuBar: true,
    icon: path.join(__dirname, 'waternime.ico'),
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

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });
  app.whenReady().then(() => {
    loadPreferences();
    protocol.handle('sela', handleRequest);
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
      callback(permission === 'fullscreen' && contents === window?.webContents && contents.getURL() === page);
    });
    registerChannels();
    openPlayer();
  });
  app.on('window-all-closed', () => app.quit());
}
