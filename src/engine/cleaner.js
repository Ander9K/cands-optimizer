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
    },
    {
      id: 'prefetch',
      name: 'Caché Prefetch (opcional)',
      desc: 'Solo archivos .pf en la raíz de Prefetch',
      paths: [path.join(winDir, 'Prefetch')],
      rootOnly: true,
      fileFilter: 'prefetch',
      recommended: false,
      warnings: ['Windows reconstruirá Prefetch; borrarlo puede ralentizar el inicio de aplicaciones y requiere permisos.']
    },
    {
      id: 'thumbnail_cache',
      name: 'Caché de miniaturas (opcional)',
      desc: 'Solo archivos thumbcache_*.db en la raíz de Explorer',
      paths: [path.join(localAppData, 'Microsoft', 'Windows', 'Explorer')],
      rootOnly: true,
      fileFilter: 'thumbnails',
      recommended: false,
      warnings: ['Explorer reconstruirá las miniaturas; algunos archivos pueden estar en uso y se omitirán.']
    }
  ];
}

export class SystemCleaner {
  constructor(options = {}) {
    this.targets = options.customTargets || getWindowsTargets();
    this.fs = options.fs || fs;
  }

  _matchesFile(target, name) {
    if (target.fileFilter === 'prefetch') return /\.pf$/i.test(name);
    if (target.fileFilter === 'thumbnails') return /^thumbcache_.*\.db$/i.test(name);
    return !target.fileFilter;
  }

  _failure(warnings, filePath, error) {
    warnings.push(`${filePath}: ${error.code || error.message || 'Access failed'}`);
  }

  _calculateDirSize(dirPath, target = {}) {
    const result = { bytes: 0, files: 0, skippedFiles: 0, warnings: [] };
    try {
      // lstat avoids following directory junctions or symbolic links.
      const root = this.fs.lstatSync(dirPath);
      if (root.isSymbolicLink() || !root.isDirectory()) {
        result.skippedFiles++;
        result.warnings.push(`${dirPath}: skipped non-directory or linked cache root`);
        return result;
      }
      const entries = this.fs.readdirSync(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name);
        try {
          if (entry.isDirectory() && !target.rootOnly) {
            const sub = this._calculateDirSize(fullPath, target);
            result.bytes += sub.bytes;
            result.files += sub.files;
            result.skippedFiles += sub.skippedFiles;
            result.warnings.push(...sub.warnings);
          } else if (entry.isFile() && this._matchesFile(target, entry.name)) {
            const stat = this.fs.lstatSync(fullPath);
            if (!stat.isFile() || stat.isSymbolicLink()) {
              result.skippedFiles++;
              result.warnings.push(`${fullPath}: skipped changed or linked cache file`);
              continue;
            }
            result.bytes += stat.size;
            result.files++;
          } else if (entry.isSymbolicLink()) {
            result.skippedFiles++;
            result.warnings.push(`${fullPath}: skipped symbolic link`);
          }
        } catch (error) {
          result.skippedFiles++;
          this._failure(result.warnings, fullPath, error);
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        result.skippedFiles++;
        this._failure(result.warnings, dirPath, error);
      }
    }
    return result;
  }

  _cleanDirContents(dirPath, target = {}) {
    const result = { freedBytes: 0, deletedFiles: 0, inUseFiles: 0, skippedFiles: 0, warnings: [] };
    try {
      const root = this.fs.lstatSync(dirPath);
      if (root.isSymbolicLink() || !root.isDirectory()) {
        result.skippedFiles++;
        result.warnings.push(`${dirPath}: skipped non-directory or linked cache root`);
        return result;
      }
      const entries = this.fs.readdirSync(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name);
        try {
          if (entry.isDirectory() && !target.rootOnly) {
            const sub = this._cleanDirContents(fullPath, target);
            result.freedBytes += sub.freedBytes;
            result.deletedFiles += sub.deletedFiles;
            result.inUseFiles += sub.inUseFiles;
            result.skippedFiles += sub.skippedFiles;
            result.warnings.push(...sub.warnings);
            // Keep directories containing skipped or locked files.
            if (!sub.skippedFiles) {
              try {
                this.fs.rmdirSync(fullPath);
              } catch (error) {
                result.skippedFiles++;
                this._failure(result.warnings, fullPath, error);
              }
            }
          } else if (entry.isFile() && this._matchesFile(target, entry.name)) {
            const stat = this.fs.lstatSync(fullPath);
            if (!stat.isFile() || stat.isSymbolicLink()) {
              result.skippedFiles++;
              result.warnings.push(`${fullPath}: skipped changed or linked cache file`);
              continue;
            }
            this.fs.unlinkSync(fullPath);
            result.freedBytes += stat.size;
            result.deletedFiles++;
          } else if (entry.isSymbolicLink()) {
            result.skippedFiles++;
            result.warnings.push(`${fullPath}: skipped symbolic link`);
          }
        } catch (error) {
          result.inUseFiles++;
          result.skippedFiles++;
          this._failure(result.warnings, fullPath, error);
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        result.skippedFiles++;
        this._failure(result.warnings, dirPath, error);
      }
    }
    return result;
  }

  async scanTargets() {
    const results = [];
    for (const target of this.targets) {
      let totalBytes = 0;
      let totalFiles = 0;
      let skippedFiles = 0;
      const warnings = [...(target.warnings || [])];

      for (const p of target.paths) {
        const stats = this._calculateDirSize(p, target);
        totalBytes += stats.bytes;
        totalFiles += stats.files;
        skippedFiles += stats.skippedFiles;
        warnings.push(...stats.warnings);
      }

      results.push({
        id: target.id,
        name: target.name,
        desc: target.desc,
        bytes: totalBytes,
        files: totalFiles,
        recommended: target.recommended !== false,
        skippedFiles,
        warnings,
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
    let totalSkipped = 0;
    const warnings = [];
    const items = [];

    for (const target of this.targets) {
      if (selectedSet.has(target.id)) {
        let freedForTarget = 0;
        let deletedForTarget = 0;
        let inUseForTarget = 0;
        let skippedForTarget = 0;
        const targetWarnings = [...(target.warnings || [])];

        for (const p of target.paths) {
          const res = this._cleanDirContents(p, target);
          freedForTarget += res.freedBytes;
          deletedForTarget += res.deletedFiles;
          inUseForTarget += res.inUseFiles;
          skippedForTarget += res.skippedFiles;
          targetWarnings.push(...res.warnings);
        }

        totalFreed += freedForTarget;
        totalDeleted += deletedForTarget;
        totalInUse += inUseForTarget;
        totalSkipped += skippedForTarget;
        warnings.push(...targetWarnings);

        items.push({
          id: target.id,
          name: target.name,
          freedBytes: freedForTarget,
          freedMb: (freedForTarget / (1024 * 1024)).toFixed(1),
          deletedFiles: deletedForTarget,
          inUseFiles: inUseForTarget,
          skippedFiles: skippedForTarget,
          warnings: targetWarnings
        });
      }
    }

    return {
      success: totalSkipped === 0,
      partial: totalSkipped > 0,
      skippedFiles: totalSkipped,
      warnings,
      freedBytes: totalFreed,
      freedMb: (totalFreed / (1024 * 1024)).toFixed(1),
      deletedFiles: totalDeleted,
      inUseFiles: totalInUse,
      items
    };
  }
}
