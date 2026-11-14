import { spawnSync } from 'node:child_process';
import os from 'node:os';

export const DEFAULT_GAMES = [
  'RobloxPlayerBeta.exe',
  'cs2.exe',
  'VALORANT-Win64-Shipping.exe',
  'FortniteClient-Win64-Shipping.exe',
  'League of Legends.exe',
  'Overwatch.exe',
  'Apex.exe',
  'r5apex.exe',
  'Minecraft.Windows.exe',
  'javaw.exe',
  'GTA5.exe',
  'RocketLeague.exe',
  'RainbowSix.exe',
  'RustClient.exe',
  'Dota2.exe',
  'Warframe.x64.exe',
  'Destiny2.exe',
  'ModernWarfare.exe',
  'cod.exe'
];

class WindowsProcessApi {
  getRunningProcesses() {
    try {
      const script = `Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -or $_.ProcessName -match 'Roblox|cs2|VALORANT|Fortnite|Minecraft' } | Select-Object Id, ProcessName, @{Name='Name';Expression={$_.ProcessName + '.exe'}} | ConvertTo-Json`;
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
      if (res.status === 0 && res.stdout.trim()) {
        const parsed = JSON.parse(res.stdout);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        return list.map(p => ({ pid: p.Id, name: p.Name || `${p.ProcessName}.exe` }));
      }
      return [];
    } catch {
      return [];
    }
  }

  setPriority(pid, priority) {
    try {
      const script = `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).PriorityClass = '${priority}'`;
      spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
    } catch {}
  }

  setAffinity(pid, mask) {
    try {
      const script = `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).ProcessorAffinity = ${mask}`;
      spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
    } catch {}
  }

  trimWorkingSet(pid) {
    try {
      const script = `
        $p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue
        if ($p) {
          $p.MinWorkingSet = [System.IntPtr]::Zero
          $p.MaxWorkingSet = [System.IntPtr]::Zero
        }
      `;
      spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
    } catch {}
  }

  setTimer(resolution) {
    // In Windows, high-resolution 0.5 ms timer is requested via timeBeginPeriod or NtSetTimerResolution
    try {
      const period = resolution <= 0.5 ? 1 : 0;
      const script = `
        Add-Type -TypeDefinition @"
        using System;
        using System.Runtime.InteropServices;
        public class WinMM {
            [DllImport("winmm.dll")] public static extern uint timeBeginPeriod(uint uPeriod);
            [DllImport("winmm.dll")] public static extern uint timeEndPeriod(uint uPeriod);
        }
"@
        if (${period} -eq 1) { [WinMM]::timeBeginPeriod(1) } else { [WinMM]::timeEndPeriod(1) }
      `;
      spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
    } catch {}
  }
}

export class GameBooster {
  constructor(options = {}) {
    this.processApi = options.processApi || new WindowsProcessApi();
    this.customGames = new Set(options.customGames || []);
    this.activeBoosted = new Map(); // pid -> { name, boostedAt }
    this.isTimerBoosted = false;
    this.pollInterval = null;
  }

  addGame(exeName) {
    if (exeName && exeName.toLowerCase().endsWith('.exe')) {
      this.customGames.add(exeName);
    }
  }

  removeGame(exeName) {
    this.customGames.delete(exeName);
  }

  getGameCatalog() {
    return Array.from(new Set([...DEFAULT_GAMES, ...this.customGames]));
  }

  calculateAffinityMask(logicalCores = os.cpus().length, options = { excludeCore0: true }) {
    let mask = 0;
    for (let i = 0; i < logicalCores; i++) {
      if (options.excludeCore0 && i === 0) continue;
      mask |= (1 << i);
    }
    return mask || 1;
  }

  getActiveGameCount() {
    return this.activeBoosted.size;
  }

  async scanAndOptimize() {
    const running = this.processApi.runningProcesses || (this.processApi.getRunningProcesses ? this.processApi.getRunningProcesses() : []);
    const knownGames = new Set(this.getGameCatalog().map(g => g.toLowerCase()));

    const currentGamesInSystem = [];
    const currentPids = new Set();

    for (const proc of running) {
      if (knownGames.has(proc.name.toLowerCase())) {
        currentGamesInSystem.push(proc);
        currentPids.add(proc.pid);

        // Boost if not already boosted
        if (!this.activeBoosted.has(proc.pid)) {
          this.processApi.setPriority(proc.pid, 'High');
          const mask = this.calculateAffinityMask();
          this.processApi.setAffinity(proc.pid, mask);
          this.processApi.trimWorkingSet(proc.pid);

          this.activeBoosted.set(proc.pid, {
            name: proc.name,
            pid: proc.pid,
            boostedAt: Date.now()
          });
        }
      }
    }

    // Check for exited games
    for (const [pid, info] of this.activeBoosted.entries()) {
      if (!currentPids.has(pid)) {
        this.activeBoosted.delete(pid);
      }
    }

    // Timer management: if at least 1 game is running, keep 0.5ms timer active
    if (this.activeBoosted.size > 0 && !this.isTimerBoosted) {
      this.processApi.setTimer(0.5);
      this.isTimerBoosted = true;
    } else if (this.activeBoosted.size === 0 && this.isTimerBoosted) {
      this.processApi.setTimer(1.0);
      this.isTimerBoosted = false;
    }

    return {
      activeGames: Array.from(this.activeBoosted.values()),
      timerResolution: this.isTimerBoosted ? 0.5 : 1.0
    };
  }

  start(intervalMs = 3000) {
    if (this.pollInterval) return;
    this.pollInterval = setInterval(() => {
      this.scanAndOptimize();
    }, intervalMs);
  }

  stop() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
    if (this.isTimerBoosted) {
      this.processApi.setTimer(1.0);
      this.isTimerBoosted = false;
    }
    this.activeBoosted.clear();
  }
}
