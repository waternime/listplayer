(() => {
  'use strict';

  const pending = new Map();
  let nextId = 1;

  window.selaFolderResult = (id, result, error) => {
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    if (error) request.reject(new Error(error));
    else request.resolve(result);
  };

  function requestNative(method, ...args) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      try {
        AndroidBridge[method](id, ...args);
      } catch (error) {
        pending.delete(id);
        reject(error);
      }
    });
  }

  window.listPlayerHost = Object.freeze({
    pickFolder: (activate = true) => requestNative('pickFolder', Boolean(activate)),
    restoreFolder: () => requestNative('restoreFolder'),
    listFolders: () => requestNative('listFolders'),
    openFolder: folderId => requestNative('openFolder', folderId),
    removeFolder: folderId => requestNative('removeFolder', folderId),
    getLyricsInfo: async () => ({ location: 'Penyimpanan pribadi ListPlayer / Lirik / lirik.json', canReveal: false }),
    exportLyrics: lyrics => requestNative('exportLyrics', JSON.stringify(lyrics)),
    importLyrics: () => requestNative('importLyrics'),
    resolveLyricsTracks: ids => requestNative('resolveLyricsTracks', JSON.stringify(ids)),
    getState: async () => {
      const raw = AndroidBridge.getState();
      if (!raw) throw new Error('Pengaturan atau file lirik tidak dapat dibaca.');
      return JSON.parse(raw);
    },
    saveState: async state => {
      if (!AndroidBridge.saveState(JSON.stringify(state))) {
        throw new Error('Pengaturan belum tersimpan. Periksa ruang kosong di perangkat.');
      }
    },
  });
})();
