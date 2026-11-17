import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';

const runCommand = promisify(execFile);
const graphicsOrder = ['perf_hags', 'perf_gamemode', 'perf_gamedvr', 'priv_nvidia_telemetry'];

function isNvidia(gpu) {
  return Boolean(gpu && /nvidia/i.test(`${gpu.vendor || ''} ${gpu.name || ''}`));
}

// These flags describe Cands' recorded changes, not a live Windows settings check.
export function graphicsOverview(catalog, state, hardware = {}) {
  const gpu = (hardware.allGpus || []).find(isNvidia) || hardware.gpu || null;
  const canOpenPanel = isNvidia(gpu);
  const applied = state.getAppliedTweaks();
  const tweaks = catalog
    .filter((tweak) => tweak.graphics && (tweak.graphics !== 'nvidia' || canOpenPanel || Boolean(applied[tweak.id])))
    .sort((a, b) => graphicsOrder.indexOf(a.id) - graphicsOrder.indexOf(b.id))
    .map(({ id, title, desc, tip, breaks, restart, profile }) => ({
      id, title, desc, tip, breaks, restart, profile,
      isApplied: state.isTweakApplied(id),
      status: applied[id]?.status === 'pending' ? 'pending' : applied[id]?.status === 'ok' ? 'ok' : null
    }));
  return { gpu, canOpenPanel, tweaks };
}

function startDetached(executable, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, options);
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

const storePanelScript = `
$ErrorActionPreference = 'Stop'
$package = Get-AppxPackage -Name NVIDIACorp.NVIDIAControlPanel | Select-Object -First 1
if (-not $package -or -not $package.PackageFamilyName) { throw 'No se encontró el panel de NVIDIA instalado.' }
$manifest = Get-AppxPackageManifest -Package $package.PackageFullName
$application = $manifest.Package.Applications.Application | Where-Object { $_.Id } | Select-Object -First 1
if (-not $application) { throw 'El panel de NVIDIA no tiene una aplicación registrada.' }
$target = 'shell:AppsFolder\\' + $package.PackageFamilyName + '!' + $application.Id
Start-Process -FilePath explorer.exe -ArgumentList $target -ErrorAction Stop
`;

// Dependencies are injectable for tests; callers cannot supply commands or launch arguments.
export async function openNvidiaPanel({
  programFiles = process.env.ProgramFiles || 'C:\\Program Files',
  exists = fs.existsSync,
  start = startDetached,
  run = runCommand
} = {}) {
  const executable = path.join(programFiles, 'NVIDIA Corporation', 'Control Panel Client', 'nvcplui.exe');
  if (exists(executable)) {
    await start(executable, [], { shell: false, stdio: 'ignore', detached: true, windowsHide: true });
  } else {
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', storePanelScript], {
      timeout: 15000,
      windowsHide: true
    });
  }
  return { success: true };
}
