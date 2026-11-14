import { execSync, spawnSync } from 'node:child_process';
import { getTweakById, getCatalog } from './state.js';

class WindowsBackend {
  getRegistry(hive, pathStr, name) {
    try {
      const psPath = `${hive}:\\${pathStr}`;
      const cmd = `(Get-ItemProperty -LiteralPath '${psPath}' -Name '${name}' -ErrorAction Stop).'${name}'`;
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8' });
      if (res.status === 0 && res.stdout.trim() !== '') {
        return res.stdout.trim();
      }
      return null;
    } catch {
      return null;
    }
  }

  setRegistry(hive, pathStr, name, type, value) {
    try {
      const psPath = `${hive}:\\${pathStr}`;
      let val = value;
      let regType = type || 'DWORD';
      if (regType === 'SZ') regType = 'String';
      else if (regType === 'DWORD') regType = 'DWord';
      else if (regType === 'QWORD') regType = 'QWord';
      else if (regType === 'MULTI_SZ') regType = 'MultiString';

      const script = `
        $path = '${psPath}'
        if (-not (Test-Path -LiteralPath $path)) {
          New-Item -Path $path -Force | Out-Null
        }
        New-ItemProperty -LiteralPath $path -Name '${name}' -Value '${val}' -PropertyType '${regType}' -Force | Out-Null
      `;
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
      return res.status === 0;
    } catch {
      return false;
    }
  }

  getServiceStartup(name) {
    try {
      const cmd = `(Get-Service -Name '${name}' -ErrorAction Stop).StartType`;
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8' });
      if (res.status === 0) return res.stdout.trim();
      return null;
    } catch {
      return null;
    }
  }

  setServiceStartup(name, startup) {
    try {
      let st = startup;
      if (st.toLowerCase() === 'disabled') st = 'Disabled';
      else if (st.toLowerCase() === 'manual') st = 'Manual';
      else if (st.toLowerCase() === 'auto') st = 'Automatic';

      const cmd = `Set-Service -Name '${name}' -StartupType '${st}' -ErrorAction Stop`;
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8' });
      return res.status === 0;
    } catch {
      return false;
    }
  }

  runCommand(cmdStr) {
    try {
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmdStr], { encoding: 'utf8' });
      return { success: res.status === 0, output: res.stdout, error: res.stderr };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }
}

export class Executor {
  constructor(stateManager, options = {}) {
    this.stateManager = stateManager;
    this.backend = options.backend || new WindowsBackend();
    this.isMock = Boolean(options.backend);
  }

  _getKeyPath(hive, pathStr) {
    return `${hive}\\${pathStr}`;
  }

  async readRegistry(hive, pathStr, name) {
    if (this.isMock) {
      const full = this._getKeyPath(hive, pathStr);
      return this.backend.registry[full]?.[name] ?? null;
    }
    return this.backend.getRegistry(hive, pathStr, name);
  }

  async writeRegistry(hive, pathStr, name, type, value) {
    if (this.isMock) {
      const full = this._getKeyPath(hive, pathStr);
      if (!this.backend.registry[full]) this.backend.registry[full] = {};
      this.backend.registry[full][name] = value;
      return true;
    }
    return this.backend.setRegistry(hive, pathStr, name, type, value);
  }

  async readService(name) {
    if (this.isMock) {
      return this.backend.services[name] ?? null;
    }
    return this.backend.getServiceStartup(name);
  }

  async writeService(name, startup) {
    if (this.isMock) {
      this.backend.services[name] = startup;
      return true;
    }
    return this.backend.setServiceStartup(name, startup);
  }

  async executeAction(action) {
    const k = action.k;
    if (k === 'reg_set') {
      return this.writeRegistry(action.hive, action.path, action.name, action.type, action.value);
    } else if (k === 'svc') {
      const mode = (action.mode || action.state || '').toLowerCase();
      let st = 'Manual';
      if (mode === 'disabled' || mode === 'disable') st = 'Disabled';
      else if (mode === 'auto' || mode === 'automatic') st = 'Automatic';
      else if (mode === 'manual') st = 'Manual';
      return this.writeService(action.name, st);
    } else if (k === 'run') {
      if (this.isMock) {
        this.backend.executedCommands.push(action.cmd);
        return true;
      }
      return this.backend.runCommand(action.cmd).success;
    } else if (k === 'group') {
      for (const sub of (action.actions || [])) {
        await this.executeAction(sub);
      }
      return true;
    }
    return true;
  }

  async applyTweak(tweakId) {
    const tweak = getTweakById(tweakId);
    if (!tweak) throw new Error(`Tweak ${tweakId} not found in catalog`);

    // Capture original state before applying
    let original = null;
    const firstApply = tweak.apply?.[0];
    if (firstApply?.k === 'reg_set') {
      const curVal = await this.readRegistry(firstApply.hive, firstApply.path, firstApply.name);
      original = {
        k: 'reg_set',
        hive: firstApply.hive,
        path: firstApply.path,
        name: firstApply.name,
        type: firstApply.type,
        value: curVal
      };
    } else if (firstApply?.k === 'svc') {
      const curSvc = await this.readService(firstApply.name);
      original = {
        k: 'svc',
        name: firstApply.name,
        state: curSvc || 'Automatic'
      };
    }

    // Apply actions
    for (const act of (tweak.apply || [])) {
      await this.executeAction(act);
    }

    this.stateManager.recordTweakApplied(tweakId, { status: 'ok', restart: tweak.restart || '' }, original);
    return { success: true, tweakId, restart: tweak.restart };
  }

  async revertTweak(tweakId) {
    const tweak = getTweakById(tweakId);
    if (!tweak) throw new Error(`Tweak ${tweakId} not found in catalog`);

    // Prefer recorded original state if present
    const original = this.stateManager.getOriginal(tweakId);
    if (original && original.value !== null) {
      if (original.k === 'reg_set') {
        await this.writeRegistry(original.hive, original.path, original.name, original.type, original.value);
      } else if (original.k === 'svc') {
        await this.writeService(original.name, original.state);
      }
    } else {
      // Revert from catalog definition
      for (const act of (tweak.revert || [])) {
        await this.executeAction(act);
      }
    }

    this.stateManager.recordTweakReverted(tweakId);
    return { success: true, tweakId };
  }

  async checkTweak(tweakId) {
    const tweak = getTweakById(tweakId);
    if (!tweak) return false;

    for (const chk of (tweak.check || [])) {
      if (chk.k === 'reg_eq') {
        const val = await this.readRegistry(chk.hive, chk.path, chk.name);
        if (String(val) !== String(chk.value)) return false;
      } else if (chk.k === 'const') {
        return Boolean(chk.value);
      }
    }
    return true;
  }
}
