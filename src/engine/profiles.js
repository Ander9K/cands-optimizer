import { getCatalog } from './state.js';

export const PROFILES = {
  gaming: {
    id: 'gaming',
    name: 'Gaming',
    description: 'Alto rendimiento, prioridad para tus juegos y menos procesos de fondo.',
    powerScheme: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c', // High Performance
    tweaks: [
      'sys_menu_delay',
      'sys_no_net_throttle',
      'perf_gamemode',
      'perf_hags',
      'perf_no_xbox',
      'perf_no_throttle',
      'cpu_high_perf',
      'lat_win32prio',
      'lat_system_responsiveness',
      'svc_DiagTrack',
      'svc_SysMain'
    ]
  },
  competitive: {
    id: 'competitive',
    name: 'Competitivo',
    description: 'Máxima respuesta: baja latencia de red, input lag mínimo y optimizaciones para juegos.',
    powerScheme: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c',
    tweaks: [
      'sys_menu_delay',
      'sys_no_net_throttle',
      'perf_gamemode',
      'perf_hags',
      'perf_no_xbox',
      'perf_no_throttle',
      'cpu_high_perf',
      'lat_win32prio',
      'lat_system_responsiveness',
      'svc_DiagTrack',
      'svc_SysMain',
      'lat_tcp_autotune',
      'lat_tcp_rss',
      'perf_fse',
      'perf_mpo',
      'in_mouse_queue',
      'in_kbd_queue',
      'in_csrss_priority'
    ]
  },
  ultimate: {
    id: 'ultimate',
    name: 'Ultimate',
    description: 'Avanzado: BCD, kernel, temporizadores, trimming de almacenamiento y servicios.',
    powerScheme: 'e9a42b02-d5df-448d-aa00-03f14749eb61', // Ultimate Performance
    tweaks: [
      'sys_menu_delay',
      'sys_no_net_throttle',
      'perf_gamemode',
      'perf_hags',
      'perf_no_xbox',
      'perf_no_throttle',
      'cpu_high_perf',
      'lat_win32prio',
      'lat_system_responsiveness',
      'svc_DiagTrack',
      'svc_SysMain',
      'lat_tcp_autotune',
      'lat_tcp_rss',
      'perf_fse',
      'perf_mpo',
      'in_mouse_queue',
      'in_kbd_queue',
      'in_csrss_priority',
      'k_platform_clock_off',
      'st_trim_on',
      'st_no_large_cache',
      'perf_fth_off',
      'perf_hung_apps'
    ]
  },
  work: {
    id: 'work',
    name: 'Trabajo / Oficina',
    description: 'Windows más ágil sin tocar nada de lo que usas para trabajar.',
    powerScheme: '381b4222-f694-41f0-9685-ff5bb260df2e', // Balanced
    tweaks: [
      'sys_menu_delay',
      'sys_no_wer',
      'priv_telemetry',
      'priv_ads',
      'priv_cortana'
    ]
  },
  battery: {
    id: 'battery',
    name: 'Batería y Silencio',
    description: 'Para portátiles desconectados: reduce el consumo y la temperatura.',
    powerScheme: 'a1841308-3541-4fab-bc81-f71556f20b4a', // Power Saver
    tweaks: [
      'sys_menu_delay',
      'priv_telemetry'
    ]
  }
};

export class ProfileManager {
  constructor(executor, stateManager) {
    this.executor = executor;
    this.stateManager = stateManager;
  }

  getProfilesList() {
    return Object.values(PROFILES).map(p => ({
      id: p.id,
      name: p.name,
      description: p.description,
      tweakCount: p.tweaks.length
    }));
  }

  async applyProfile(profileId) {
    const profile = PROFILES[profileId];
    if (!profile) throw new Error(`Profile ${profileId} not found`);

    // 1. Identify previous mode tweaks to revert
    const currentMode = this.stateManager.getCurrentMode();
    const previousTweaks = currentMode?.tweaks || [];
    const newTweaksSet = new Set(profile.tweaks);

    // Revert tweaks that were applied by previous profile but aren't in new profile
    for (const oldTweak of previousTweaks) {
      if (!newTweaksSet.has(oldTweak) && this.stateManager.isTweakApplied(oldTweak)) {
        const result = await this.executor.revertTweak(oldTweak);
        if (!result.success) return { success: false, error: `No se pudo deshacer ${oldTweak}: ${result.error || 'error desconocido'}` };
      }
    }

    // 2. Set power plan if not in mock mode
    if (!this.executor.isMock && profile.powerScheme) {
      this.executor.executeAction({ k: 'run', cmd: `powercfg /setactive ${profile.powerScheme}` });
    }

    // 3. Apply profile tweaks
    const appliedSuccessfully = [];
    const failed = [];
    for (const tweakId of profile.tweaks) {
      try {
        const result = await this.executor.applyTweak(tweakId);
        if (result.success) appliedSuccessfully.push(tweakId);
        else failed.push({ tweakId, error: result.error });
      } catch (err) {
        failed.push({ tweakId, error: err.message });
      }
    }

    this.stateManager.setCurrentMode(profile.id, appliedSuccessfully);

    return {
      success: true,
      profileId: profile.id,
      name: profile.name,
      appliedCount: appliedSuccessfully.length,
      failed
    };
  }

  async restoreFactoryDefaults() {
    const applied = this.stateManager.getAppliedTweaks();
    const tweakIds = Object.keys(applied);

    let revertedCount = 0;
    const failed = [];
    for (const tweakId of tweakIds) {
      try {
        const result = await this.executor.revertTweak(tweakId);
        if (result.success) revertedCount++;
        else failed.push({ tweakId, error: result.error });
      } catch (err) {
        failed.push({ tweakId, error: err.message });
      }
    }
    if (failed.length) {
      return { success: false, revertedCount, failed, error: `${revertedCount} ajustes deshechos; ${failed.length} no se pudieron restaurar. ${failed[0].error || ''}` };
    }

    if (!this.executor.isMock) {
      const result = await this.executor.executeAction({ k: 'run', cmd: 'powercfg /setactive 381b4222-f694-41f0-9685-ff5bb260df2e' });
      if (!result) return { success: false, revertedCount, failed: [], error: 'Los ajustes se restauraron, pero no se pudo activar el plan equilibrado.' };
    }
    this.stateManager.state.mode = null;
    this.stateManager._save();
    return { success: true, revertedCount, failed: [] };
  }
}
