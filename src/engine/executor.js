import { spawnSync } from 'node:child_process';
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
        New-ItemProperty -LiteralPath $path -Name '${name}' -Value '${val}' -PropertyType '${regType}' -Force -ErrorAction Stop | Out-Null
      `;
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
      return res.status === 0;
    } catch {
      return false;
    }
  }

  deleteRegistry(hive, pathStr, name) {
    try {
      const psPath = `${hive}:\\${pathStr}`;
      const script = `
        $path = '${psPath}'
        if (Test-Path -LiteralPath $path) {
          Remove-ItemProperty -LiteralPath $path -Name '${name}' -Force -ErrorAction SilentlyContinue | Out-Null
        }
      `;
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
      return res.status === 0;
    } catch {
      return false;
    }
  }

  setRegistryInterfaces(name, type, value) {
    try {
      let regType = type === 'SZ' ? 'String' : 'DWord';
      const script = `
        Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces' -ErrorAction SilentlyContinue | ForEach-Object {
          New-ItemProperty -LiteralPath $_.PSPath -Name '${name}' -Value '${value}' -PropertyType '${regType}' -Force -ErrorAction SilentlyContinue | Out-Null
        }
      `;
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
      return res.status === 0;
    } catch {
      return false;
    }
  }

  deleteRegistryInterfaces(name) {
    try {
      const script = `
        Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces' -ErrorAction SilentlyContinue | ForEach-Object {
          Remove-ItemProperty -LiteralPath $_.PSPath -Name '${name}' -Force -ErrorAction SilentlyContinue | Out-Null
        }
      `;
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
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
      else if (st.toLowerCase() === 'auto' || st.toLowerCase() === 'automatic') st = 'Automatic';

      const cmd = `Set-Service -Name '${name}' -StartupType '${st}' -ErrorAction Stop`;
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8' });
      return res.status === 0;
    } catch {
      return false;
    }
  }

  setBcd(key, value) {
    try {
      const cmd = value !== undefined ? `bcdedit /set ${key} ${value}` : `bcdedit /deletevalue ${key}`;
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd]);
      return res.status === 0;
    } catch {
      return false;
    }
  }

  checkBcd(key, expected) {
    try {
      const cmd = `(bcdedit /enum {current}) -match '${key}\\s+${expected}'`;
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8' });
      return res.status === 0 && res.stdout.trim() === 'True';
    } catch {
      return false;
    }
  }

  setScheduledTask(taskPath, enable) {
    try {
      const cmd = enable
        ? `Enable-ScheduledTask -TaskName '${taskPath}' -ErrorAction SilentlyContinue`
        : `Disable-ScheduledTask -TaskName '${taskPath}' -ErrorAction SilentlyContinue`;
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd]);
      return res.status === 0;
    } catch {
      return false;
    }
  }

  setAcSetting(subgroup, setting, value) {
    try {
      const cmd = `powercfg /setacvalueindex SCHEME_CURRENT ${subgroup} ${setting} ${value}; powercfg /setactive SCHEME_CURRENT`;
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd]);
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
    if (this.isMock && this.backend.setRegistry) {
      const res = this.backend.setRegistry(hive, pathStr, name, type, value);
      if (res === false) return false;
    }
    if (this.isMock) {
      const full = this._getKeyPath(hive, pathStr);
      if (!this.backend.registry[full]) this.backend.registry[full] = {};
      this.backend.registry[full][name] = value;
      return true;
    }
    return this.backend.setRegistry(hive, pathStr, name, type, value);
  }

  async deleteRegistry(hive, pathStr, name) {
    if (this.isMock) {
      const full = this._getKeyPath(hive, pathStr);
      if (this.backend.registry[full]) {
        delete this.backend.registry[full][name];
      }
      return true;
    }
    return this.backend.deleteRegistry(hive, pathStr, name);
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
    }

    if (k === 'reg_del') {
      return this.deleteRegistry(action.hive, action.path, action.name);
    }

    if (k === 'saved_dword_apply') {
      return this.writeRegistry(action.hive, action.path, action.name, 'DWORD', action.value);
    }

    if (k === 'saved_dword_revert') {
      if (action.value === null || action.value === undefined) {
        return this.deleteRegistry(action.hive, action.path, action.name);
      }
      return this.writeRegistry(action.hive, action.path, action.name, 'DWORD', action.value);
    }

    if (k === 'reg_set_iface') {
      if (this.isMock) {
        if (!this.backend.ifaceSettings) this.backend.ifaceSettings = {};
        this.backend.ifaceSettings[action.name] = action.value;
        return true;
      }
      return this.backend.setRegistryInterfaces(action.name, action.type, action.value);
    }

    if (k === 'reg_del_iface') {
      if (this.isMock) {
        if (this.backend.ifaceSettings) delete this.backend.ifaceSettings[action.name];
        return true;
      }
      return this.backend.deleteRegistryInterfaces(action.name);
    }

    if (k === 'dx_token_apply' || k === 'dx_token_revert') {
      const hive = 'HKCU';
      const pathStr = 'Software\\Microsoft\\DirectX\\UserGpuPreference';
      const name = 'DirectXUserGlobalSettings';
      const cur = (await this.readRegistry(hive, pathStr, name)) || '';
      let updated = cur;

      if (k === 'dx_token_apply') {
        const regex = new RegExp(`${action.key}=[^;]+;?`, 'g');
        updated = updated.replace(regex, '');
        if (!updated.endsWith(';') && updated.length > 0) updated += ';';
        updated += action.token;
      } else {
        const regex = new RegExp(`${action.key}=[^;]+;?`, 'g');
        updated = updated.replace(regex, '');
      }

      return this.writeRegistry(hive, pathStr, name, 'SZ', updated);
    }

    if (k === 'svc' || k === 'svc_saved_apply') {
      const mode = (action.mode || action.state || '').toLowerCase();
      let st = 'Manual';
      if (mode === 'disabled' || mode === 'disable') st = 'Disabled';
      else if (mode === 'auto' || mode === 'automatic') st = 'Automatic';
      else if (mode === 'manual') st = 'Manual';
      return this.writeService(action.name, st);
    }

    if (k === 'svc_saved_revert') {
      const st = action.state || 'Automatic';
      return this.writeService(action.name, st);
    }

    if (k === 'bcd_apply') {
      if (this.isMock) {
        if (!this.backend.bcd) this.backend.bcd = {};
        this.backend.bcd[action.key] = action.value;
        return true;
      }
      return this.backend.setBcd(action.key, action.value);
    }

    if (k === 'bcd_revert') {
      if (this.isMock) {
        if (this.backend.bcd) delete this.backend.bcd[action.key];
        return true;
      }
      return this.backend.setBcd(action.key);
    }

    if (k === 'task_disable' || k === 'task_enable') {
      if (this.isMock) {
        if (!this.backend.tasks) this.backend.tasks = {};
        this.backend.tasks[action.task] = (k === 'task_enable');
        return true;
      }
      return this.backend.setScheduledTask(action.task, k === 'task_enable');
    }

    if (k === 'ac_setting_apply') {
      if (this.isMock) {
        if (!this.backend.acSettings) this.backend.acSettings = {};
        this.backend.acSettings[`${action.subgroup}_${action.setting}`] = action.value;
        return true;
      }
      return this.backend.setAcSetting(action.subgroup, action.setting, action.value);
    }

    if (k === 'ac_setting_revert') {
      if (this.isMock) {
        if (this.backend.acSettings) delete this.backend.acSettings[`${action.subgroup}_${action.setting}`];
        return true;
      }
      if (action.value !== null && action.value !== undefined) {
        return this.backend.setAcSetting(action.subgroup, action.setting, action.value);
      }
      return true;
    }

    if (k === 'run') {
      if (this.isMock) {
        this.backend.executedCommands.push(action.cmd);
        return true;
      }
      return this.backend.runCommand(action.cmd).success;
    }

    if (k === 'group') {
      const list = action.ops || action.actions || [];
      for (const sub of list) {
        const ok = await this.executeAction(sub);
        if (!ok) return false;
      }
      return true;
    }

    return true;
  }

  _flattenActions(actions = []) {
    const flattened = [];
    for (const act of actions) {
      if (act.k === 'group') {
        const sub = act.ops || act.actions || [];
        flattened.push(...this._flattenActions(sub));
      } else {
        flattened.push(act);
      }
    }
    return flattened;
  }

  async _capturePriorState(action) {
    const k = action.k;
    if (k === 'reg_set' || k === 'saved_dword_apply') {
      const curVal = await this.readRegistry(action.hive, action.path, action.name);
      return {
        type: 'registry',
        hive: action.hive,
        path: action.path,
        name: action.name,
        regType: action.type || 'DWORD',
        exists: curVal !== null,
        value: curVal
      };
    }

    if (k === 'svc' || k === 'svc_saved_apply') {
      const curSvc = await this.readService(action.name);
      return {
        type: 'service',
        name: action.name,
        exists: curSvc !== null,
        startup: curSvc || 'Automatic'
      };
    }

    if (k === 'bcd_apply') {
      return {
        type: 'bcd',
        key: action.key,
        exists: false // BCD optional flags were not present by default
      };
    }

    if (k === 'reg_set_iface') {
      return {
        type: 'reg_iface',
        name: action.name
      };
    }

    if (k === 'dx_token_apply') {
      const cur = (await this.readRegistry('HKCU', 'Software\\Microsoft\\DirectX\\UserGpuPreference', 'DirectXUserGlobalSettings')) || '';
      return {
        type: 'dx_token',
        token: action.token,
        key: action.key,
        prevVal: cur
      };
    }

    return null;
  }

  async applyTweak(tweakId) {
    const tweak = getTweakById(tweakId);
    if (!tweak) throw new Error(`Tweak ${tweakId} not found in catalog`);

    const allApplyActions = this._flattenActions(tweak.apply || []);
    const priorStates = [];

    // Capture prior states for every sub-action
    for (const act of allApplyActions) {
      const prior = await this._capturePriorState(act);
      if (prior) priorStates.push(prior);
    }

    // Execute every action and ensure success
    for (const act of allApplyActions) {
      const success = await this.executeAction(act);
      if (!success) {
        return { success: false, error: `Failed to execute action ${act.k}` };
      }
    }

    this.stateManager.recordTweakApplied(tweakId, { status: 'ok', restart: tweak.restart || '' }, priorStates);
    return { success: true, tweakId, restart: tweak.restart };
  }

  async revertTweak(tweakId) {
    const tweak = getTweakById(tweakId);
    if (!tweak) throw new Error(`Tweak ${tweakId} not found in catalog`);

    // Prior states backed up during apply
    const original = this.stateManager.getOriginal(tweakId);

    if (Array.isArray(original) && original.length > 0) {
      for (const prior of original) {
        if (prior.type === 'registry') {
          if (prior.exists && prior.value !== null) {
            await this.writeRegistry(prior.hive, prior.path, prior.name, prior.regType, prior.value);
          } else {
            // Delete newly created key that did not exist before!
            await this.deleteRegistry(prior.hive, prior.path, prior.name);
          }
        } else if (prior.type === 'service') {
          await this.writeService(prior.name, prior.startup);
        } else if (prior.type === 'bcd') {
          await this.executeAction({ k: 'bcd_revert', key: prior.key });
        } else if (prior.type === 'reg_iface') {
          await this.executeAction({ k: 'reg_del_iface', name: prior.name });
        } else if (prior.type === 'dx_token') {
          await this.writeRegistry('HKCU', 'Software\\Microsoft\\DirectX\\UserGpuPreference', 'DirectXUserGlobalSettings', 'SZ', prior.prevVal);
        }
      }
    } else {
      // Revert from catalog revert actions
      const allRevertActions = this._flattenActions(tweak.revert || []);
      for (const act of allRevertActions) {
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
      } else if (chk.k === 'bcd_check') {
        if (this.isMock) {
          return this.backend.bcd?.[chk.key] === chk.value;
        }
        return this.backend.checkBcd(chk.key, chk.value);
      } else if (chk.k === 'dx_token_check') {
        const cur = (await this.readRegistry('HKCU', 'Software\\Microsoft\\DirectX\\UserGpuPreference', 'DirectXUserGlobalSettings')) || '';
        if (!cur.includes(chk.token)) return false;
      }
    }
    return true;
  }
}
