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

  function requestFolder(method, ...args) {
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
    pickFolder: (activate = true) => requestFolder('pickFolder', Boolean(activate)),
    restoreFolder: () => requestFolder('restoreFolder'),
    listFolders: () => requestFolder('listFolders'),
    openFolder: folderId => requestFolder('openFolder', folderId),
    getState: async () => JSON.parse(AndroidBridge.getState()),
    saveState: async state => {
      if (!AndroidBridge.saveState(JSON.stringify(state))) {
        throw new Error('Pengaturan belum tersimpan. Periksa ruang kosong di perangkat.');
      }
    },
  });
})();
