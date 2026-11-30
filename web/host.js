// The installed apps provide their own folder picker and persistent access.
// Opening index.html directly also works as a single-session folder preview.
if (!window.listPlayerHost) {
  const previewKey = 'sela.preview.state';
  const folders = new Map();
  let activeId = null;
  const mediaType = name => {
    if (/\.(mp4|m4v|webm|mkv|mov|avi|3gp|ogv)$/i.test(name)) return 'video';
    if (/\.(mp3|m4a|aac|wav|flac|ogg|oga|opus|weba|aiff|alac)$/i.test(name)) return 'audio';
    return null;
  };

  window.listPlayerHost = {
    listFolders: async () => Array.from(folders.values(), ({ id, name }) => ({ id, name })),
    restoreFolder: async () => folders.get(activeId) || null,
    openFolder: async id => {
      if (!folders.has(id)) throw new Error('Pilih kembali folder ini.');
      activeId = id;
      return folders.get(id);
    },
    getState: async () => JSON.parse(localStorage.getItem(previewKey) || '{}'),
    saveState: async state => localStorage.setItem(previewKey, JSON.stringify(state)),
    pickFolder(activate = true) {
      return new Promise(resolve => {
        const input = document.createElement('input');
        input.type = 'file';
        input.webkitdirectory = true;
        input.addEventListener('cancel', () => resolve(null), { once: true });
        input.addEventListener('change', () => {
          const files = Array.from(input.files);
          if (!files.length) return resolve(null);
          const name = files[0].webkitRelativePath.split('/')[0];
          const previous = folders.get(name);
          if (previous && !activate) return resolve(previous);
          const tracks = [];
          for (const file of files) {
            const type = mediaType(file.name);
            if (!type) continue;
            const url = URL.createObjectURL(file);
            tracks.push({ id: file.webkitRelativePath, name: file.name,
              relativePath: file.webkitRelativePath.slice(name.length + 1), type, url });
          }
          const folder = { id: name, name, tracks };
          folders.set(name, folder);
          if (activate) activeId = name;
          resolve(folder);
          if (previous) setTimeout(() => previous.tracks.forEach(track => URL.revokeObjectURL(track.url)), 0);
        }, { once: true });
        input.click();
      });
    }
  };
}
