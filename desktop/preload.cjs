const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('listPlayerHost', {
  pickFolder: (activate = true) => ipcRenderer.invoke('folder:pick', activate),
  listFolders: () => ipcRenderer.invoke('folder:list'),
  openFolder: (id) => ipcRenderer.invoke('folder:open', id),
  restoreFolder: () => ipcRenderer.invoke('folder:restore'),
  getState: () => ipcRenderer.invoke('state:read'),
  saveState: (state) => ipcRenderer.invoke('state:save', state),
});
