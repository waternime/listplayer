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
    getLyricsInfo: async () => ({ location: 'Penyimpanan browser. Gunakan Ekspor untuk menyimpan salinan JSON.', canReveal: false }),
    exportLyrics: async lyrics => {
      const json = JSON.stringify({ format: 'waternime-lyrics', version: 1, lyrics }, null, 2);
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'ListPlayer-lirik.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      return true;
    },
    importLyrics: () => new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.oncancel = () => resolve(null);
      input.onchange = async () => {
        if (!input.files.length) return resolve(null);
        try {
          const data = JSON.parse((await input.files[0].text()).replace(/^\uFEFF/, ''));
          if (data.format !== 'waternime-lyrics' || data.version !== 1 || !data.lyrics ||
              typeof data.lyrics !== 'object' || Array.isArray(data.lyrics) ||
              !Object.values(data.lyrics).every(text => typeof text === 'string')) throw new Error('Berkas tidak valid');
          resolve(data.lyrics);
        } catch (error) { reject(error); }
      };
      input.click();
    }),
    resolveLyricsTracks: async ids => {
      const pending = new Set(ids);
      const found = [];
      for (const folder of folders.values()) {
        for (const track of folder.tracks) {
          if (!pending.delete(track.id)) continue;
          await window.WaternimeLyrics.identify(track);
          found.push(track);
        }
      }
      return found;
    },
    listFolders: async () => Array.from(folders.values(), ({ id, name }) => ({ id, name })),
    removeFolder: async id => {
      const folder = folders.get(id);
      if (!folder) return { removed: false, activeRemoved: false };
      const activeRemoved = id === activeId;
      if (activeRemoved) activeId = null;
      folders.delete(id);
      for (const track of folder.tracks) URL.revokeObjectURL(track.url);
      return { removed: true, activeRemoved };
    },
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
            tracks.push({ id: file.webkitRelativePath, name: file.name, size: file.size,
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
