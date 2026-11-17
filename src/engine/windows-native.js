import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptNames = new Set(['startup', 'tasks', 'apps', 'maintenance', 'services', 'power-plans']);
const sources = new Map();
export const windowsSystemDir = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const powershell = path.join(windowsSystemDir, 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// Only bundled scripts run. Requests are JSON data on stdin, never PowerShell source.
export function runWindowsScript(name, request = {}, { timeout = 20000 } = {}) {
  if (process.platform !== 'win32') return Promise.reject(new Error('Esta herramienta requiere Windows.'));
  if (!scriptNames.has(name)) return Promise.reject(new Error('Herramienta de Windows no permitida.'));
  if (!sources.has(name)) {
    const sourcePath = fileURLToPath(new URL(`./windows/${name}.ps1`, import.meta.url));
    sources.set(name, fs.readFileSync(sourcePath, 'utf8'));
  }
  const script = `$ErrorActionPreference='Stop'\n[Console]::InputEncoding=New-Object System.Text.UTF8Encoding($false)\n[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)\ntry {\n$request=ConvertFrom-Json ([Console]::In.ReadToEnd())\n$result = & {\n${sources.get(name)}\n}\nConvertTo-Json -InputObject $result -Depth 16 -Compress\n} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`;
  return new Promise((resolve, reject) => {
    const child = execFile(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, encoding: 'utf8', timeout, maxBuffer: 8 * 1024 * 1024
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(error.killed ? 'Windows no confirmó la operación a tiempo. Actualiza el inventario antes de volver a intentarlo.' : String(stderr || '').trim() || 'Windows rechazó la operación. Comprueba los permisos y vuelve a intentar.'));
        return;
      }
      try {
        const data = JSON.parse(stdout.replace(/^\uFEFF/, '').trim());
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid response');
        resolve(data);
      } catch { reject(new Error('Windows no devolvió una respuesta válida. No se ha confirmado el resultado.')); }
    });
    // A failed child may close stdin early; execFile's completion callback reports it.
    child.stdin?.on('error', () => {});
    child.stdin?.end(JSON.stringify(request));
  });
}
