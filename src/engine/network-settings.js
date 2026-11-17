import { spawnSync } from 'node:child_process';

const TCP_VALUES = {
  rss: new Set(['enabled', 'disabled']),
  autotuninglevel: new Set(['disabled', 'highlyrestricted', 'restricted', 'normal', 'experimental'])
};
const GUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

// Native exit codes, not PowerShell's exit code after a failed native command.
export class WindowsNetworkSettings {
  constructor({ run = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 15000 }) } = {}) {
    this.run = run;
  }

  _command(cmd, args) {
    const result = this.run(cmd, args);
    if (result.status !== 0 || result.error) {
      throw new Error(String(result.stderr || result.error?.message || `No se pudo ejecutar ${cmd}. Abre la app como administrador.`).trim());
    }
    return String(result.stdout || '').trim();
  }

  _validateTcp(key, value) {
    if (!Object.hasOwn(TCP_VALUES, key) || (value !== undefined && !TCP_VALUES[key].has(value))) {
      throw new Error('Ajuste TCP o valor no válido.');
    }
  }

  readTcp(key) {
    this._validateTcp(key);
    const query = key === 'rss'
      ? '(Get-NetOffloadGlobalSetting -ErrorAction Stop).ReceiveSideScaling'
      : '(Get-NetTCPSetting -SettingName Internet -ErrorAction Stop).AutoTuningLevelLocal';
    const value = this._command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; ([string]${query})`]).toLowerCase();
    if (!TCP_VALUES[key].has(value)) throw new Error('No se pudo leer el valor TCP anterior. No se ha cambiado la configuración.');
    return value;
  }

  writeTcp(key, value) {
    this._validateTcp(key, value);
    this._command('netsh.exe', ['interface', 'tcp', 'set', 'global', `${key}=${value}`]);
    return true;
  }

  _scheme() {
    const output = this._command('powercfg.exe', ['/getactivescheme']);
    const scheme = output.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i)?.[0];
    if (!scheme) throw new Error('No se pudo leer el plan de energía activo.');
    return scheme.toLowerCase();
  }

  readAc(subgroup, setting) {
    if (!GUID.test(subgroup) || !GUID.test(setting)) throw new Error('Ajuste de energía no válido.');
    const scheme = this._scheme();
    const output = this._command('powercfg.exe', ['/query', scheme, subgroup, setting]);
    // Current AC and DC indexes are the last two hexadecimal values, regardless of display language.
    const indexes = [...output.matchAll(/0x([0-9a-f]{8})\s*$/gim)];
    if (indexes.length < 2) throw new Error('No se pudo leer el ahorro de energía anterior. No se ha cambiado la configuración.');
    return { scheme, value: Number.parseInt(indexes.at(-2)[1], 16) };
  }

  writeAc(subgroup, setting, value, savedScheme = null) {
    const currentScheme = this._scheme();
    const scheme = savedScheme || currentScheme;
    if (![scheme, subgroup, setting].every((g) => GUID.test(g)) || !Number.isInteger(value) || value < 0 || value > 0xffffffff) {
      throw new Error('Ajuste de energía o valor no válido.');
    }
    this._command('powercfg.exe', ['/setacvalueindex', scheme, subgroup, setting, String(value)]);
    // Restoring a saved plan must not activate it if the user has since selected a different one.
    if (scheme.toLowerCase() === currentScheme) this._command('powercfg.exe', ['/setactive', scheme]);
    return true;
  }
}
