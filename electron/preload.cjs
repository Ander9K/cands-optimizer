const { contextBridge, ipcRenderer } = require('electron');

// Expose only update controls; system actions remain on the token-protected local API.
contextBridge.exposeInMainWorld('cands', Object.freeze({
  desktop: true,
  platform: process.platform,
  updates: Object.freeze({
    getStatus: () => ipcRenderer.invoke('cands:updates:status'),
    check: () => ipcRenderer.invoke('cands:updates:check'),
    install: () => ipcRenderer.invoke('cands:updates:install'),
    onStatus(callback) {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, status) => callback(status);
      ipcRenderer.on('cands:updates:status', listener);
      return () => ipcRenderer.removeListener('cands:updates:status', listener);
    }
  })
}));
