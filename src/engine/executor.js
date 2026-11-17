import { spawnSync } from 'node:child_process';
import { getTweakById, getCatalog } from './state.js';
import { WindowsNetworkSettings } from './network-settings.js';

class WindowsBackend {
  _runPs(script) {
    try {
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '-'], {
        input: script,
        encoding: 'utf8'
      });
      return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
    } catch (e) {
      return { status: 1, stdout: '', stderr: e.message };
    }
  }

  getRegistry(hive, pathStr, name) {
    const script = `(Get-ItemProperty -LiteralPath '${hive}:\\${pathStr}' -Name '${name}' -ErrorAction Stop).'${name}'`;
    const res = this._runPs(script);
    if (res.status === 0 && res.stdout.trim() !== '') {
      return res.stdout.trim();
    }
    return null;
  }

  setRegistry(hive, pathStr, name, type, value) {
    let regType = type || 'DWORD';
    if (regType === 'SZ') regType = 'String';
    else if (regType === 'DWORD') regType = 'DWord';
    else if (regType === 'QWORD') regType = 'QWord';
    else if (regType === 'MULTI_SZ') regType = 'MultiString';

    const script = `
      $path = '${hive}:\\${pathStr}'
      if (-not (Test-Path -LiteralPath $path)) {
        New-Item -Path $path -Force | Out-Null
      }
      New-ItemProperty -LiteralPath $path -Name '${name}' -Value '${value}' -PropertyType '${regType}' -Force -ErrorAction Stop | Out-Null
    `;
    const res = this._runPs(script);
    return res.status === 0;
  }

  deleteRegistry(hive, pathStr, name) {
    const script = `
      $path = '${hive}:\\${pathStr}'
      if (Test-Path -LiteralPath $path) {
        Remove-ItemProperty -LiteralPath $path -Name '${name}' -Force -ErrorAction SilentlyContinue | Out-Null
      }
    `;
    const res = this._runPs(script);
    return res.status === 0;
  }

  setRegistryInterfaces(name, type, value) {
    let regType = type === 'SZ' ? 'String' : 'DWord';
    const script = `
      Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces' -ErrorAction SilentlyContinue | ForEach-Object {
        New-ItemProperty -LiteralPath $_.PSPath -Name '${name}' -Value '${value}' -PropertyType '${regType}' -Force -ErrorAction SilentlyContinue | Out-Null
      }
    `;
    const res = this._runPs(script);
    return res.status === 0;
  }

  deleteRegistryInterfaces(name) {
    const script = `
      Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces' -ErrorAction SilentlyContinue | ForEach-Object {
        Remove-ItemProperty -LiteralPath $_.PSPath -Name '${name}' -Force -ErrorAction SilentlyContinue | Out-Null
      }
    `;
    const res = this._runPs(script);
    return res.status === 0;
  }

  getServiceStartup(name) {
    const script = `(Get-Service -Name '${name}' -ErrorAction Stop).StartType`;
    const res = this._runPs(script);
    if (res.status === 0) return res.stdout.trim();
    return null;
  }

  setServiceStartup(name, startup) {
    let st = startup;
    if (st.toLowerCase() === 'disabled') st = 'Disabled';
    else if (st.toLowerCase() === 'manual') st = 'Manual';
    else if (st.toLowerCase() === 'auto' || st.toLowerCase() === 'automatic') st = 'Automatic';

    const script = `Set-Service -Name '${name}' -StartupType '${st}' -ErrorAction Stop`;
    const res = this._runPs(script);
    return res.status === 0;
  }

  setBcd(key, value) {
    const script = value !== undefined ? `bcdedit /set ${key} ${value}` : `bcdedit /deletevalue ${key}`;
    const res = this._runPs(script);
    return res.status === 0;
  }

  checkBcd(key, expected) {
    const script = `(bcdedit /enum {current}) -match '${key}\\s+${expected}'`;
    const res = this._runPs(script);
    return res.status === 0 && res.stdout.trim() === 'True';
  }

  setScheduledTask(taskPath, enable) {
    const script = enable
      ? `Enable-ScheduledTask -TaskName '${taskPath}' -ErrorAction SilentlyContinue`
      : `Disable-ScheduledTask -TaskName '${taskPath}' -ErrorAction SilentlyContinue`;
    const res = this._runPs(script);
    return res.status === 0;
  }

  runCommand(cmdStr) {
    const res = this._runPs(cmdStr);
    return { success: res.status === 0, output: res.stdout, error: res.stderr };
  }
}

export class Executor {
  constructor(stateManager, options = {}) {
    this.stateManager = stateManager;
    this.backend = options.backend || new WindowsBackend();
    this.isMock = Boolean(options.backend);
    this.networkSettings = options.networkSettings || (this.isMock ? null : new WindowsNetworkSettings());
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

  readTcpSetting(setting) {
    if (this.networkSettings) return this.networkSettings.readTcp(setting);
    this.backend.tcpSettings ||= { rss: 'enabled', autotuninglevel: 'normal' };
    return this.backend.tcpSettings[setting];
  }

  writeTcpSetting(setting, value) {
    if (this.networkSettings) return this.networkSettings.writeTcp(setting, value);
    this.backend.tcpSettings ||= {};
    this.backend.tcpSettings[setting] = value;
    return true;
  }

  async executeAction(action) {
    const k = action.k;

    if (k === 'tcp_global') {
      return this.writeTcpSetting(action.setting, action.value);
    }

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
      return this.networkSettings.writeAc(action.subgroup, action.setting, action.value, action.scheme);
    }

    if (k === 'ac_setting_revert') {
      if (this.isMock) {
        if (this.backend.acSettings) delete this.backend.acSettings[`${action.subgroup}_${action.setting}`];
        return true;
      }
      if (action.value !== null && action.value !== undefined) {
        return this.networkSettings.writeAc(action.subgroup, action.setting, action.value);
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
    if (k === 'tcp_global') {
      const value = this.readTcpSetting(action.setting);
      if (!value) throw new Error('No se pudo leer el valor TCP anterior.');
      return { type: 'tcp_global', setting: action.setting, value };
    }
    if (k === 'ac_setting_apply') {
      const key = `${action.subgroup}_${action.setting}`;
      const saved = this.isMock
        ? { scheme: null, value: this.backend.acSettings?.[key] ?? null }
        : this.networkSettings.readAc(action.subgroup, action.setting);
      return { type: 'ac_setting', subgroup: action.subgroup, setting: action.setting, ...saved };
    }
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
    const appliedTweaks = this.stateManager.getAppliedTweaks();
    const alreadyApplied = appliedTweaks[tweakId];
    if (alreadyApplied?.status === 'pending') {
      return { success: false, restoreRequired: true, error: 'Hay un cambio pendiente de restauración. Usa Deshacer antes de volver a aplicar.' };
    }
    if (tweak.choiceGroup) {
      const conflicts = getCatalog().filter((item) => item.choiceGroup === tweak.choiceGroup && item.id !== tweakId && appliedTweaks[item.id]);
      if (alreadyApplied && conflicts.length) {
        return { success: false, restoreRequired: true, error: 'Hay varias opciones activas en este grupo. Restaura las opciones en conflicto antes de continuar.' };
      }
      for (const conflict of conflicts) {
        if (appliedTweaks[conflict.id].status === 'pending') {
          return { success: false, restoreRequired: true, error: 'Otra opción del grupo tiene una restauración pendiente. Usa Deshacer antes de cambiarla.' };
        }
        const reverted = await this.revertTweak(conflict.id);
        if (!reverted.success) {
          return { success: false, restoreRequired: true, error: reverted.error || 'No se pudo restaurar la opción activa del grupo.' };
        }
      }
    }
    if (alreadyApplied) return { success: true, tweakId, restart: tweak.restart, alreadyApplied: true };

    const allApplyActions = this._flattenActions(tweak.apply || []);
    const priorStates = [];
    let journaled = false;
    try {
      for (const act of allApplyActions) {
        const prior = await this._capturePriorState(act);
        if (prior) priorStates.push(prior);
      }
      if (tweak.network || tweak.graphics) {
        this.stateManager.recordTweakPending(tweakId, priorStates, tweak.restart || '');
        journaled = true;
      }
      for (const act of allApplyActions) {
        const powerSnapshot = act.k === 'ac_setting_apply'
          ? priorStates.find((p) => p.type === 'ac_setting' && p.subgroup === act.subgroup && p.setting === act.setting)
          : null;
        const action = powerSnapshot ? { ...act, scheme: powerSnapshot.scheme } : act;
        if (!await this.executeAction(action)) throw new Error(`Failed to execute action ${act.k}`);
      }
      this.stateManager.recordTweakApplied(tweakId, { status: 'ok', restart: tweak.restart || '' }, priorStates);
    } catch (err) {
      if (journaled) {
        let restored = false;
        try { restored = (await this.revertTweak(tweakId)).success; } catch { /* The durable snapshot remains for recovery. */ }
        if (!restored) {
          return { success: false, restoreRequired: true, error: `${err.message} No se pudo deshacer el intento. La copia anterior se conserva; vuelve a intentar Deshacer como administrador.` };
        }
      }
      return { success: false, error: err.message };
    }
    return { success: true, tweakId, restart: tweak.restart };
  }

  async revertTweak(tweakId) {
    const tweak = getTweakById(tweakId);
    if (!tweak) throw new Error(`Tweak ${tweakId} not found in catalog`);

    const original = this.stateManager.getOriginal(tweakId);
    const actions = this._flattenActions(tweak.apply || []);
    if (actions.some((a) => a.k === 'tcp_global' || a.k === 'ac_setting_apply') &&
        (!Array.isArray(original) || !original.length)) {
      return { success: false, error: 'No hay copia del valor anterior: este ajuste se aplicó con una versión antigua. No se restaurará un valor inventado.' };
    }

    try {
      if (Array.isArray(original) && original.length > 0) {
        for (const prior of original) {
          let ok = true;
          if (prior.type === 'registry') {
            ok = prior.exists && prior.value !== null
              ? await this.writeRegistry(prior.hive, prior.path, prior.name, prior.regType, prior.value)
              : await this.deleteRegistry(prior.hive, prior.path, prior.name);
          } else if (prior.type === 'service') {
            ok = await this.writeService(prior.name, prior.startup);
          } else if (prior.type === 'bcd') {
            ok = await this.executeAction({ k: 'bcd_revert', key: prior.key });
          } else if (prior.type === 'reg_iface') {
            ok = await this.executeAction({ k: 'reg_del_iface', name: prior.name });
          } else if (prior.type === 'dx_token') {
            ok = await this.writeRegistry('HKCU', 'Software\\Microsoft\\DirectX\\UserGpuPreference', 'DirectXUserGlobalSettings', 'SZ', prior.prevVal);
          } else if (prior.type === 'tcp_global') {
            ok = this.writeTcpSetting(prior.setting, prior.value);
          } else if (prior.type === 'ac_setting') {
            if (this.isMock) {
              const key = `${prior.subgroup}_${prior.setting}`;
              if (prior.value === null) delete this.backend.acSettings?.[key];
              else this.backend.acSettings[key] = prior.value;
            } else {
              ok = this.networkSettings.writeAc(prior.subgroup, prior.setting, prior.value, prior.scheme);
            }
          }
          if (!ok) return { success: false, error: 'Windows no permitió restaurar el ajuste. La copia anterior se conserva para volver a intentarlo.' };
        }
      } else {
        for (const act of this._flattenActions(tweak.revert || [])) {
          if (!await this.executeAction(act)) return { success: false, error: 'No se pudo restaurar el ajuste.' };
        }
      }
    } catch (err) {
      return { success: false, error: err.message };
    }

    this.stateManager.recordTweakReverted(tweakId);
    return { success: true, tweakId };
  }

  async checkTweak(tweakId) {
    const tweak = getTweakById(tweakId);
    if (!tweak) return false;

    for (const chk of (tweak.check || [])) {
      if (chk.k === 'tcp_global_eq') {
        if (this.readTcpSetting(chk.setting) !== chk.value) return false;
      }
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
