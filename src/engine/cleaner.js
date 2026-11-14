import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

function getWindowsTargets() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const tempDir = os.tmpdir();
  const winDir = process.env.WINDIR || 'C:\\Windows';

  return [
    {
      id: 'user_temp',
      name: 'Archivos temporales de usuario',
      desc: 'Caché y temporales en %TEMP%',
      paths: [tempDir]
    },
    {
      id: 'windows_temp',
      name: 'Archivos temporales de Windows',
      desc: 'Temporales del sistema en C:\\Windows\\Temp',
      paths: [path.join(winDir, 'Temp')]
    },
    {
      id: 'dx_cache',
      name: 'Caché de sombreadores DirectX',
      desc: 'Sombreadores compilados D3D',
      paths: [path.join(localAppData, 'D3DSCache')]
    },
    {
      id: 'nvidia_cache',
      name: 'Caché de sombreadores NVIDIA',
      desc: 'DXCache, GLCache y ComputeCache',
      paths: [
        path.join(localAppData, 'NVIDIA', 'DXCache'),
        path.join(localAppData, 'NVIDIA', 'GLCache'),
        path.join(appData, 'NVIDIA', 'ComputeCache')
      ]
    },
    {
      id: 'amd_cache',
      name: 'Caché de sombreadores AMD',
      desc: 'DxCache y GLCache de AMD',
      paths: [
        path.join(localAppData, 'AMD', 'DxCache'),
        path.join(localAppData, 'AMD', 'GLCache')
      ]
    },
    {
      id: 'chrome',
      name: 'Caché de Google Chrome',
      desc: 'Archivos temporales web de Chrome',
      paths: [path.join(localAppData, 'Google', 'Chrome', 'User Data', 'Default', 'Cache')]
    },
    {
      id: 'edge',
      name: 'Caché de Microsoft Edge',
      desc: 'Archivos temporales web de Edge',
      paths: [path.join(localAppData, 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache')]
    },
    {
      id: 'brave',
      name: 'Caché de Brave Browser',
      desc: 'Archivos temporales de Brave',
      paths: [path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default', 'Cache')]
    },
    {
      id: 'discord_cache',
      name: 'Caché de Discord',
      desc: 'Caché web y de código de Discord',
      paths: [
        path.join(appData, 'discord', 'Cache'),
        path.join(appData, 'discord', 'Code Cache')
      ]
    },
    {
      id: 'steam_web',
      name: 'Caché web de Steam',
      desc: 'Caché HTML del cliente Steam',
      paths: [path.join(localAppData, 'Steam', 'htmlcache')]
    },
    {
      id: 'epic_web',
      name: 'Caché web de Epic Games Launcher',
      desc: 'Archivos webcache de Epic',
      paths: [path.join(localAppData, 'EpicGamesLauncher', 'Saved', 'webcache')]
    },
    {
      id: 'crash_dumps',
      name: 'Volcados de memoria y errores (Crash Dumps)',
      desc: 'Minidumps y volcados de errores de programas',
      paths: [
        path.join(localAppData, 'CrashDumps'),
        path.join(winDir, 'Minidump')
      ]
    }
  ];
}

export class SystemCleaner {
  constructor(options = {}) {
    this.targets = options.customTargets || getWindowsTargets();
  }

  _calculateDirSize(dirPath) {
    let totalBytes = 0;
    let fileCount = 0;

    try {
      if (!fs.existsSync(dirPath)) return { bytes: 0, files: 0 };
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });

      for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name);
        try {
          if (entry.isDirectory()) {
            const sub = this._calculateDirSize(fullPath);
            totalBytes += sub.bytes;
            fileCount += sub.files;
          } else if (entry.isFile()) {
            const stat = fs.statSync(fullPath);
            totalBytes += stat.size;
            fileCount++;
          }
        } catch {
          // Ignore files that cannot be accessed
        }
      }
    } catch {
      // Ignore directory access errors
    }

    return { bytes: totalBytes, files: fileCount };
  }

  _cleanDirContents(dirPath) {
    let freedBytes = 0;
    let deletedFiles = 0;
    let inUseFiles = 0;

    try {
      if (!fs.existsSync(dirPath)) return { freedBytes: 0, deletedFiles: 0, inUseFiles: 0 };
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });

      for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name);
        try {
          if (entry.isDirectory()) {
            const sub = this._cleanDirContents(fullPath);
            freedBytes += sub.freedBytes;
            deletedFiles += sub.deletedFiles;
            inUseFiles += sub.inUseFiles;
            // Attempt to remove empty directory
            try {
              fs.rmdirSync(fullPath);
            } catch {}
          } else if (entry.isFile()) {
            try {
              const stat = fs.statSync(fullPath);
              fs.unlinkSync(fullPath);
              freedBytes += stat.size;
              deletedFiles++;
            } catch {
              inUseFiles++;
            }
          }
        } catch {
          inUseFiles++;
        }
      }
    } catch {
      // Directory cannot be opened
    }

    return { freedBytes, deletedFiles, inUseFiles };
  }

  async scanTargets() {
    const results = [];
    for (const target of this.targets) {
      let totalBytes = 0;
      let totalFiles = 0;

      for (const p of target.paths) {
        const stats = this._calculateDirSize(p);
        totalBytes += stats.bytes;
        totalFiles += stats.files;
      }

      results.push({
        id: target.id,
        name: target.name,
        desc: target.desc,
        bytes: totalBytes,
        files: totalFiles,
        mb: (totalBytes / (1024 * 1024)).toFixed(1)
      });
    }
    return results;
  }

  getTotalScannedBytes(scanResults) {
    return scanResults.reduce((acc, cur) => acc + cur.bytes, 0);
  }

  async cleanTargets(selectedTargetIds = []) {
    const selectedSet = new Set(selectedTargetIds);
    let totalFreed = 0;
    let totalDeleted = 0;
    let totalInUse = 0;
    const items = [];

    for (const target of this.targets) {
      if (selectedSet.has(target.id)) {
        let freedForTarget = 0;
        let deletedForTarget = 0;
        let inUseForTarget = 0;

        for (const p of target.paths) {
          const res = this._cleanDirContents(p);
          freedForTarget += res.freedBytes;
          deletedForTarget += res.deletedFiles;
          inUseForTarget += res.inUseFiles;
        }

        totalFreed += freedForTarget;
        totalDeleted += deletedForTarget;
        totalInUse += inUseForTarget;

        items.push({
          id: target.id,
          name: target.name,
          freedBytes: freedForTarget,
          freedMb: (freedForTarget / (1024 * 1024)).toFixed(1),
          deletedFiles: deletedForTarget,
          inUseFiles: inUseForTarget
        });
      }
    }

    return {
      success: true,
      freedBytes: totalFreed,
      freedMb: (totalFreed / (1024 * 1024)).toFixed(1),
      deletedFiles: totalDeleted,
      inUseFiles: totalInUse,
      items
    };
  }
}
