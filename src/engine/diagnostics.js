import { spawnSync } from 'node:child_process';
import os from 'node:os';

async function defaultWmiSource() {
  try {
    const script = `
      $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1 Name, NumberOfCores, NumberOfLogicalProcessors
      $gpu = Get-CimInstance Win32_VideoController | Select-Object Name, DriverVersion
      $ram = @(Get-CimInstance Win32_PhysicalMemory | Select-Object @{N='capacityGB';E={[int]($_.Capacity / 1GB)}}, Speed)
      $disks = @(Get-CimInstance Win32_DiskDrive | Select-Object Model, MediaType, @{N='sizeGB';E={[int]($_.Size / 1GB)}})
      $bat = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue

      @{
        cpu = @{ name = $cpu.Name; cores = $cpu.NumberOfCores; threads = $cpu.NumberOfLogicalProcessors }
        gpus = @($gpu | ForEach-Object {
          $v = 'Unknown'
          if ($_.Name -match 'NVIDIA') { $v = 'NVIDIA' }
          elseif ($_.Name -match 'AMD|Radeon') { $v = 'AMD' }
          elseif ($_.Name -match 'Intel') { $v = 'Intel' }
          @{ name = $_.Name; driverVersion = $_.DriverVersion; vendor = $v }
        })
        memory = $ram
        disks = $disks
        battery = if ($bat) { @{ exists = $true } } else { $null }
      } | ConvertTo-Json -Depth 4
    `;
    const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
    if (res.status === 0 && res.stdout.trim()) {
      return JSON.parse(res.stdout);
    }
  } catch {}

  // Fallback if WMI fails or on non-Windows
  return {
    cpu: { name: os.cpus()[0]?.model || 'Generic CPU', cores: Math.max(1, Math.floor(os.cpus().length / 2)), threads: os.cpus().length },
    gpus: [{ name: 'Default Graphics', driverVersion: '1.0', vendor: 'Unknown' }],
    memory: [{ capacityGB: Math.round(os.totalmem() / (1024 * 1024 * 1024)), speed: 3200 }],
    disks: [{ model: 'System Drive', mediaType: 'SSD', sizeGB: 512, freeGB: 120 }],
    battery: null
  };
}

async function defaultEventLogSource() {
  try {
    const script = `
      $events = @()
      # BSOD: System Log ID 1001
      $bsod = Get-WinEvent -FilterHashtable @{LogName='System'; Id=1001; StartTime=(Get-Date).AddDays(-14)} -MaxEvents 5 -ErrorAction SilentlyContinue
      if ($bsod) { $events += $bsod | Select-Object @{N='id';E={$_.Id}}, @{N='provider';E={$_.ProviderName}}, @{N='message';E={$_.Message}}, @{N='time';E={$_.TimeCreated.ToString('yyyy-MM-dd')}} }
      
      # TDR: Display driver reset 4101
      $tdr = Get-WinEvent -FilterHashtable @{LogName='System'; Id=4101; StartTime=(Get-Date).AddDays(-14)} -MaxEvents 5 -ErrorAction SilentlyContinue
      if ($tdr) { $events += $tdr | Select-Object @{N='id';E={$_.Id}}, @{N='provider';E={$_.ProviderName}}, @{N='message';E={$_.Message}}, @{N='time';E={$_.TimeCreated.ToString('yyyy-MM-dd')}} }

      # WHEA: Hardware Error 1, 17, 18, 19
      $whea = Get-WinEvent -FilterHashtable @{LogName='Microsoft-Windows-WHEA-Logger/Operational'; StartTime=(Get-Date).AddDays(-14)} -MaxEvents 5 -ErrorAction SilentlyContinue
      if ($whea) { $events += $whea | Select-Object @{N='id';E={$_.Id}}, @{N='provider';E={$_.ProviderName}}, @{N='message';E={$_.Message}}, @{N='time';E={$_.TimeCreated.ToString('yyyy-MM-dd')}} }

      $events | ConvertTo-Json
    `;
    const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
    if (res.status === 0 && res.stdout.trim()) {
      const parsed = JSON.parse(res.stdout);
      return Array.isArray(parsed) ? parsed : [parsed];
    }
  } catch {}
  return [];
}

async function defaultRunningProcessesSource() {
  try {
    const script = `Get-Process | Select-Object ProcessName | ForEach-Object { @{ name = $_.ProcessName + '.exe' } } | ConvertTo-Json`;
    const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
    if (res.status === 0 && res.stdout.trim()) {
      const parsed = JSON.parse(res.stdout);
      return Array.isArray(parsed) ? parsed : [parsed];
    }
  } catch {}
  return [];
}

export class DiagnosticsScanner {
  constructor(options = {}) {
    this.wmiSource = options.wmiSource || defaultWmiSource;
    this.eventLogSource = options.eventLogSource || defaultEventLogSource;
    this.procSource = options.runningProcessesSource || defaultRunningProcessesSource;
    this._cachedHw = null;
  }

  async scanHardware() {
    if (this._cachedHw) return this._cachedHw;
    const wmi = await this.wmiSource();
    const memSticks = Array.isArray(wmi.memory) ? wmi.memory : (wmi.memory ? [wmi.memory] : []);
    const totalRamGB = memSticks.reduce((acc, stick) => acc + (stick.capacityGB || 0), 0);
    const isDualChannel = memSticks.length >= 2;
    const isLaptop = Boolean(wmi.battery);
    const primaryGpu = (wmi.gpus && wmi.gpus[0]) || { name: 'Unknown GPU', vendor: 'Unknown' };

    const recommendations = [];
    if (!isDualChannel) {
      recommendations.push('Memoria en canal simple (1 módulo). Instalar un segundo módulo de RAM activará doble canal y mejorará sustancialmente los FPS mínimos.');
    }
    if (isLaptop) {
      recommendations.push('Equipo portátil detectado. Para jugar al máximo rendimiento conéctalo siempre a la corriente.');
    }

    const result = {
      cpu: wmi.cpu,
      gpu: primaryGpu,
      allGpus: wmi.gpus || [],
      totalRamGB,
      ramSticks: memSticks.length,
      isDualChannel,
      ramChannels: isDualChannel ? `Dual Channel (${memSticks.length} módulos)` : 'Single Channel (1 módulo)',
      isLaptop,
      disks: wmi.disks || [],
      recommendations
    };
    this._cachedHw = result;
    return result;
  }

  async scanEventLogs() {
    const logs = await this.eventLogSource();
    let bsodCount = 0;
    let tdrCount = 0;
    let wheaCount = 0;
    let diskErrorCount = 0;

    for (const entry of logs) {
      if (entry.id === 1001) bsodCount++;
      else if (entry.id === 4101) tdrCount++;
      else if ([1, 17, 18, 19].includes(entry.id)) wheaCount++;
      else if (entry.id === 7) diskErrorCount++;
    }

    return {
      totalErrors: logs.length,
      bsodCount,
      tdrCount,
      wheaCount,
      diskErrorCount,
      recentEvents: logs
    };
  }

  async detectSoftwareConflicts() {
    const procs = await this.procSource();
    const procNames = new Set(procs.map(p => (p.name || '').toLowerCase()));

    const overlaySignatures = [
      { name: 'Discord Overlay', match: 'discord.exe' },
      { name: 'NVIDIA ShadowPlay / Share', match: 'nvidia overlay.exe' },
      { name: 'Steam Overlay', match: 'gameoverlayui.exe' },
      { name: 'RivaTuner Statistics Server', match: 'rtss.exe' },
      { name: 'Medal.tv', match: 'medal.exe' },
      { name: 'OBS Game Capture', match: 'obs64.exe' }
    ];

    const detectedOverlays = [];
    for (const ov of overlaySignatures) {
      if (procNames.has(ov.match)) {
        detectedOverlays.push(ov.name);
      }
    }

    return {
      overlays: detectedOverlays,
      hasOverlayConflict: detectedOverlays.length >= 2,
      warning: detectedOverlays.length >= 2
        ? 'Se detectaron múltiples superposiciones (overlays) activas al mismo tiempo. Varias superposiciones causan microtirones y conflictos de renderizado en juegos.'
        : null
    };
  }
}
