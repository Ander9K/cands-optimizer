const { contextBridge } = require('electron');

// Only a flag: the UI talks to the local API with its per-launch token, not through IPC.
contextBridge.exposeInMainWorld('cands', Object.freeze({ desktop: true, platform: process.platform }));
