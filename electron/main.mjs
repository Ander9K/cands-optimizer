import { app, BrowserWindow, Menu, dialog, ipcMain, session, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/server.js';
import electronUpdater from 'electron-updater';
import { createUpdateService } from './update-service.mjs';
import { createEd25519UpdateVerifier } from './update-signature.mjs';
import { UPDATE_PUBLIC_KEY } from './update-public-key.mjs';

const { autoUpdater } = electronUpdater;
const updateSignatureVerifier = createEd25519UpdateVerifier({ publicKey: UPDATE_PUBLIC_KEY });

const here = path.dirname(fileURLToPath(import.meta.url));
const iconPath = path.join(here, '..', 'build', 'icon.png');

// Must match .topbar height and the window-control overlay colors in style.css.
const TITLEBAR = { color: '#121015', symbolColor: '#f5f0f7', height: 52 };

let backend = null;
let win = null;
let quitting = false;
let allowedOrigin = null;
let updateService = null;
let updateCheckTimeout = null;
let updateCheckInterval = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.on('window-all-closed', () => app.quit());

  // Close the loopback API before letting Electron or the updater exit.
  app.on('before-quit', (event) => {
    if (quitting || !backend) return;
    event.preventDefault();
    quitting = true;
    clearTimeout(updateCheckTimeout);
    clearInterval(updateCheckInterval);
    const closingBackend = backend;
    backend = null;
    Promise.resolve().then(() => closingBackend.close()).catch(() => {}).finally(async () => {
      if (updateService?.getStatus().state === 'downloaded' && await updateService.install()) return;
      updateService?.dispose();
      app.exit(0);
    });
  });

  app.whenReady().then(start).catch((err) => {
    dialog.showErrorBox('Cands Optimizer no pudo iniciar', String(err?.stack || err));
    app.exit(1);
  });
}

function requireUpdateWindow(event) {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) {
    throw new Error('Acceso a la actualización no autorizado.');
  }
}

async function installDownloadedUpdate() {
  if (!updateService || updateService.getStatus().state !== 'downloaded' || !backend || !win) return false;

  const closingBackend = backend;
  try {
    await closingBackend.close();
  } catch {
    return false;
  }

  backend = null;
  quitting = true;
  if (await updateService.install()) return true;

  quitting = false;
  try {
    backend = await createServer({ port: 0 });
    allowedOrigin = new URL(backend.url).origin;
    await win.loadURL(backend.url);
  } catch (error) {
    dialog.showErrorBox('Cands Optimizer no pudo reiniciar', String(error?.stack || error));
    app.exit(1);
  }
  return false;
}

function startUpdateService() {
  updateService = createUpdateService({
    updater: autoUpdater,
    isPackaged: app.isPackaged,
    signatureVerifier: updateSignatureVerifier,
    publish: (status) => {
      if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send('cands:updates:status', status);
      }
    }
  });

  ipcMain.handle('cands:updates:status', (event) => {
    requireUpdateWindow(event);
    return updateService.getStatus();
  });
  ipcMain.handle('cands:updates:check', (event) => {
    requireUpdateWindow(event);
    return updateService.check();
  });
  ipcMain.handle('cands:updates:install', (event) => {
    requireUpdateWindow(event);
    return installDownloadedUpdate();
  });

  if (app.isPackaged) {
    updateCheckTimeout = setTimeout(() => updateService.check(), 12_000);
    updateCheckInterval = setInterval(() => updateService.check(), 6 * 60 * 60 * 1000);
    updateCheckInterval.unref?.();
  }
}

async function start() {
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));

  // Ephemeral loopback port + per-launch token; nothing else can reuse the API.
  backend = await createServer({ port: 0 });
  allowedOrigin = new URL(backend.url).origin;

  win = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 1000,
    minHeight: 640,
    show: false,
    backgroundColor: '#19171c',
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
    if (new URL(url).origin !== allowedOrigin) event.preventDefault();
  });
  webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  startUpdateService();

  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  await win.loadURL(backend.url);
}
