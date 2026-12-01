const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('listPlayerHost', {
  pickFolder: (activate = true) => ipcRenderer.invoke('folder:pick', activate),
  listFolders: () => ipcRenderer.invoke('folder:list'),
  openFolder: (id) => ipcRenderer.invoke('folder:open', id),
  removeFolder: (id) => ipcRenderer.invoke('folder:remove', id),
  restoreFolder: () => ipcRenderer.invoke('folder:restore'),
  getState: () => ipcRenderer.invoke('state:read'),
  saveState: (state) => ipcRenderer.invoke('state:save', state),
  getLyricsInfo: () => ipcRenderer.invoke('lyrics:info'),
  openLyricsFolder: () => ipcRenderer.invoke('lyrics:reveal'),
  exportLyrics: lyrics => ipcRenderer.invoke('lyrics:export', lyrics),
  importLyrics: () => ipcRenderer.invoke('lyrics:import'),
  resolveLyricsTracks: ids => ipcRenderer.invoke('lyrics:tracks', ids),
  prepareFallback: id => ipcRenderer.invoke('media:fallback', id),
  stopFallback: () => ipcRenderer.invoke('media:stop-fallback'),
  openInVlc: (id, positionSeconds) => ipcRenderer.invoke('media:open-vlc', id, positionSeconds),
});
