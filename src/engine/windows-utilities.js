import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { windowsSystemDir } from './windows-native.js';

const windowsRootDir = path.dirname(windowsSystemDir);
const explorer = path.join(windowsRootDir, 'explorer.exe');
const systemExecutable = (name) => path.join(windowsSystemDir, name);
const utilities = {
  settings: [explorer, ['ms-settings:']],
  startupSettings: [explorer, ['ms-settings:startupapps']],
  taskScheduler: [systemExecutable('mmc.exe'), [path.join(windowsSystemDir, 'taskschd.msc')]],
  taskManager: [systemExecutable('Taskmgr.exe'), []],
  controlPanel: [systemExecutable('control.exe'), []],
  diskCleanup: [systemExecutable('cleanmgr.exe'), []],
  storageSettings: [explorer, ['ms-settings:storagesense']],
  restoreUi: [systemExecutable('rstrui.exe'), []]
};

export function startWindowsProcess(executable, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { shell: false, detached: true, windowsHide: false, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve({ success: true }); });
  });
}

export async function launchWindowsUtility(id, { start = startWindowsProcess } = {}) {
  if (!Object.hasOwn(utilities, id)) throw new Error('Utilidad de Windows no permitida.');
  const [executable, args] = utilities[id];
  await start(executable, args);
  return { success: true };
}

// Deliberately never execute a startup command or accept UNC/protocol targets.
export async function revealWindowsFile(target, { start = startWindowsProcess, stat = fs.statSync } = {}) {
  if (typeof target !== 'string' || !/^[A-Za-z]:[\\/]/.test(target) || /[\0\r\n]/.test(target)) throw new Error('La ubicación local del archivo no está disponible.');
  if (!stat(target).isFile()) throw new Error('El archivo ya no existe. Actualiza la lista.');
  await start(explorer, ['/select,', target]);
  return { success: true };
}

export async function openStorePackage(familyName, { start = startWindowsProcess } = {}) {
  if (typeof familyName !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9.-]*_[A-Za-z0-9]+$/.test(familyName)) throw new Error('Identidad de paquete no válida.');
  await start(explorer, [`ms-windows-store://pdp/?PFN=${encodeURIComponent(familyName)}`]);
  return { success: true };
}

export async function openWindowsVolume(root, { start = startWindowsProcess, stat = fs.statSync } = {}) {
  if (typeof root !== 'string' || !/^[A-Za-z]:\\$/.test(root) || !stat(root).isDirectory()) throw new Error('La unidad ya no está disponible.');
  await start(explorer, [root]);
  return { success: true };
}
