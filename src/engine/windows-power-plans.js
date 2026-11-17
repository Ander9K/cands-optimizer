import { runWindowsScript } from './windows-native.js';
import { WindowsToolJournal } from './windows-tool-journal.js';

const KIND = 'powerPlan';
const RECORD_ID = 'active';
const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class WindowsPowerPlans {
  constructor({ run = runWindowsScript, journal = new WindowsToolJournal() } = {}) {
    this.run = run;
    this.journal = journal;
    this.busy = false;
  }

  async inventory() {
    const result = await this.run('power-plans', { operation: 'list' });
    if (!Array.isArray(result.items) || typeof result.activeGuid !== 'string') {
      throw new Error('El inventario de planes de energía está incompleto.');
    }
    return result;
  }

  async list() {
    const native = await this.inventory();
    const record = this.journal.get(KIND, RECORD_ID);
    return {
      ...native,
      recovery: record ? { status: record.status, guid: record.snapshot?.guid ?? null } : null
    };
  }

  async exclusive(action) {
    if (this.busy) throw new Error('Ya hay una operación de planes de energía en curso.');
    this.busy = true;
    try { return await action(); }
    finally { this.busy = false; }
  }

  async activate(guid) {
    if (typeof guid !== 'string' || !GUID_PATTERN.test(guid)) throw new Error('GUID de plan de energía no válido.');
    return this.exclusive(async () => {
      const native = await this.inventory();
      const target = native.items.find((item) => item.guid.toLowerCase() === guid.toLowerCase());
      if (!target) throw new Error('El plan solicitado no está instalado o disponible.');
      const existing = this.journal.get(KIND, RECORD_ID);
      if (existing?.status === 'pending') throw new Error('Hay una restauración pendiente; restaura el plan original antes de cambiarlo.');
      if (!existing) {
        const original = native.items.find((item) => item.active) || native.items.find((item) => item.guid.toLowerCase() === native.activeGuid.toLowerCase());
        if (!original || !GUID_PATTERN.test(original.guid)) throw new Error('No se pudo determinar el plan de energía activo.');
        this.journal.put(KIND, RECORD_ID, {
          label: 'Plan de energía original', status: 'pending', snapshot: { guid: original.guid },
          item: { id: RECORD_ID, name: original.name || 'Plan de energía original' }
        });
      } else {
        this.journal.put(KIND, RECORD_ID, { ...existing, status: 'pending' });
      }
      const result = await this.run('power-plans', { operation: 'activate', guid: target.guid });
      if (result.success !== true || typeof result.activeGuid !== 'string' || result.activeGuid.toLowerCase() !== target.guid.toLowerCase()) {
        throw new Error('Windows no confirmó la activación del plan de energía.');
      }
      const verified = await this.inventory();
      if (verified.activeGuid.toLowerCase() !== target.guid.toLowerCase()) throw new Error('No se pudo verificar el plan de energía activo.');
      const record = this.journal.get(KIND, RECORD_ID);
      this.journal.put(KIND, RECORD_ID, { ...record, status: 'applied' });
      return { success: true, activeGuid: verified.activeGuid };
    });
  }

  async restore() {
    return this.exclusive(async () => {
      const record = this.journal.get(KIND, RECORD_ID);
      if (!record) return { success: false, error: 'No hay un plan de energía original guardado.' };
      const guid = record.snapshot?.guid;
      if (typeof guid !== 'string' || !GUID_PATTERN.test(guid)) throw new Error('La copia del plan de energía no es válida.');
      const native = await this.inventory();
      const original = native.items.find((item) => item.guid.toLowerCase() === guid.toLowerCase());
      if (!original) throw new Error('El plan de energía original ya no está instalado; se conserva la copia de recuperación.');
      this.journal.put(KIND, RECORD_ID, { ...record, status: 'pending' });
      const result = await this.run('power-plans', { operation: 'activate', guid: original.guid });
      if (result.success !== true || typeof result.activeGuid !== 'string' || result.activeGuid.toLowerCase() !== original.guid.toLowerCase()) {
        throw new Error('Windows no confirmó la restauración del plan de energía original.');
      }
      const verified = await this.inventory();
      if (verified.activeGuid.toLowerCase() !== original.guid.toLowerCase()) throw new Error('No se pudo verificar la restauración del plan de energía original.');
      this.journal.delete(KIND, RECORD_ID);
      return { success: true, activeGuid: verified.activeGuid };
    });
  }
}
