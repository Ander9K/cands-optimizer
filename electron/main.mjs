import { app, BrowserWindow, Menu, dialog, session, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/server.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const iconPath = path.join(here, '..', 'build', 'icon.png');

// Must match .topbar height and the window-control overlay colors in style.css.
const TITLEBAR = { color: '#101011', symbolColor: '#eaeaea', height: 52 };

let backend = null;
let win = null;
let quitting = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.on('window-all-closed', () => app.quit());

  // Release the game timer and stop the local API before exiting.
  app.on('before-quit', (event) => {
    if (quitting || !backend) return;
    event.preventDefault();
    quitting = true;
    backend.close().finally(() => app.exit(0));
  });

  app.whenReady().then(start).catch((err) => {
    dialog.showErrorBox('Cands Optimizer no pudo iniciar', String(err?.stack || err));
    app.exit(1);
  });
}

async function start() {
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));

  // Ephemeral loopback port + per-launch token; nothing else can reuse the API.
  backend = await createServer({ port: 0 });
  const origin = new URL(backend.url).origin;

  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1000,
    minHeight: 640,
    show: false,
    backgroundColor: '#1b1b1c',
    title: 'Cands Optimizer',
    icon: iconPath,
    titleBarStyle: 'hidden',
    titleBarOverlay: TITLEBAR,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      devTools: !app.isPackaged
    }
  });

  const { webContents } = win;
  webContents.setVisualZoomLevelLimits(1, 1);
  webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  await win.loadURL(backend.url);
}
