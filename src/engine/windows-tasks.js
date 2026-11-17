import { runWindowsScript } from './windows-native.js';
import { WindowsToolJournal } from './windows-tool-journal.js';

const kind = 'task';
function validateId(id) {
  if (typeof id !== 'string' || !/^\\[^\\]+(?:\\[^\\]+)*$/.test(id) || /[\x00-\x1f/*?]/.test(id) || id.split('\\').some((part) => part === '.' || part === '..')) {
    throw new Error('Se requiere la ruta completa y literal de la tarea.');
  }
  return id;
}
const credentialMessage = 'El XML no contiene contraseñas. Esta tarea requiere credenciales y no se puede restaurar automáticamente; impórtala con las credenciales originales en el Programador de tareas.';
const requiresCredentials = (snapshot) => Boolean(snapshot?.needsCredentials || [1, 6].includes(Number(snapshot?.principal?.logonType)));

export class ScheduledTaskManager {
  constructor({ run = runWindowsScript, journal = new WindowsToolJournal() } = {}) {
    this.native = run;
    this.journal = journal;
    this.queue = Promise.resolve();
  }

  _exclusive(action) {
    const result = this.queue.then(action);
    this.queue = result.catch(() => {});
    return result;
  }

  _item(item, record, missing = false) {
    const needsCredentials = Boolean(requiresCredentials(record?.snapshot) || item.needsCredentials);
    return {
      ...item, missing, pending: record?.status === 'pending', needsCredentials,
      canToggle: !missing, canRun: !missing, canStop: !missing && item.state === 'Running', canDelete: !missing,
      canRestore: Boolean(record && (!missing || !needsCredentials)),
      ...(missing ? { state: record?.status === 'pending' ? 'Pending recovery' : 'Deleted', enabled: null } : {}),
      ...(missing && needsCredentials ? { recoveryError: credentialMessage } : {})
    };
  }

  async list() {
    const result = await this.native('tasks', { operation: 'list' });
    if (!Array.isArray(result.items)) throw new Error('El Programador de tareas no devolvió un inventario válido.');
    const records = new Map(this.journal.list(kind).map((record) => [record.id, record]));
    const items = result.items.map((item) => {
      validateId(item.id);
      const record = records.get(item.id);
      records.delete(item.id);
      return this._item(item, record);
    });
    for (const record of records.values()) {
      validateId(record.id);
      items.push(this._item({ ...record.item, id: record.id }, record, true));
    }
    return { items, warnings: result.warnings || [] };
  }

  async _get(id, allowMissing = false) {
    validateId(id);
    const result = await this.native('tasks', { operation: 'get', id });
    if (!result.item) {
      if (allowMissing) return result;
      throw new Error('La tarea exacta ya no existe. Actualiza el inventario.');
    }
    if (result.item.id !== id) throw new Error('Windows devolvió otra tarea; no se harán cambios.');
    return result;
  }

  async details(id) {
    const result = await this._get(id, true);
    const record = this.journal.get(kind, id);
    if (!result.item && !record) throw new Error('No se encuentra la tarea.');
    return { item: this._item(result.item || { ...record.item, id }, record, !result.item), principal: result.snapshot?.principal || record?.snapshot?.principal || null, securityDescriptor: result.snapshot?.securityDescriptor || record?.snapshot?.securityDescriptor || null };
  }

  async exportTask(id) {
    const result = await this._get(id, true);
    const snapshot = result.snapshot || this.journal.get(kind, id)?.snapshot;
    if (typeof snapshot?.xml !== 'string' || !snapshot.xml) throw new Error('No hay XML exportable para esta tarea.');
    return { xml: snapshot.xml, fileName: `${id.split('\\').at(-1).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')}.xml`, needsCredentials: requiresCredentials(snapshot) };
  }

  _snapshot(result, id) {
    const snapshot = result.snapshot;
    if (!snapshot || snapshot.id !== id || typeof snapshot.enabled !== 'boolean' || typeof snapshot.xml !== 'string' || !snapshot.xml || !snapshot.principal || typeof snapshot.securityDescriptor !== 'string' || !snapshot.securityDescriptor) {
      throw new Error('No se pudo guardar una copia completa de la tarea; no se harán cambios.');
    }
    return { ...snapshot, needsCredentials: requiresCredentials(snapshot) };
  }

  async _confirmed(request) {
    const result = await this.native('tasks', request);
    if (result.success !== true) throw new Error(result.error || 'Windows no confirmó la operación.');
    return result;
  }

  setEnabled(id, enabled) {
    return this._exclusive(async () => {
      if (typeof enabled !== 'boolean') throw new Error('El estado debe ser booleano.');
      const result = await this._get(id);
      const previous = this.journal.get(kind, id);
      if (previous?.status === 'pending' || previous?.operation === 'delete') throw new Error('Restaura la copia pendiente antes de realizar más cambios.');
      const snapshot = previous?.snapshot || this._snapshot(result, id);
      const record = { label: result.item.name, item: result.item, snapshot, operation: 'setEnabled', status: 'pending' };
      this.journal.put(kind, id, record);
      try {
        await this._confirmed({ operation: 'setEnabled', id, enabled });
        this.journal.put(kind, id, { ...record, status: 'applied' });
        return { success: true, canRestore: true };
      } catch (error) {
        return { success: false, error: error.message, restoreRequired: true };
      }
    });
  }

  deleteTask(id) {
    return this._exclusive(async () => {
      const result = await this._get(id);
      const previous = this.journal.get(kind, id);
      if (previous?.status === 'pending' || previous?.operation === 'delete') throw new Error('Restaura la copia pendiente antes de eliminar la tarea.');
      const snapshot = { ...this._snapshot(result, id) };
      if (previous) snapshot.enabled = previous.snapshot.enabled;
      const record = { label: result.item.name, item: result.item, snapshot, operation: 'delete', status: 'pending' };
      this.journal.put(kind, id, record);
      try {
        await this._confirmed({ operation: 'delete', id });
        this.journal.put(kind, id, { ...record, status: 'deleted' });
        return { success: true, needsCredentials: Boolean(snapshot.needsCredentials), canRestore: !snapshot.needsCredentials, ...(snapshot.needsCredentials ? { warning: credentialMessage } : {}) };
      } catch (error) {
        return { success: false, error: error.message, restoreRequired: true, needsCredentials: Boolean(snapshot.needsCredentials) };
      }
    });
  }

  restore(id) {
    return this._exclusive(async () => {
      validateId(id);
      const record = this.journal.get(kind, id);
      if (!record) throw new Error('No hay copia original para restaurar.');
      const snapshot = this._snapshot({ snapshot: record.snapshot }, id);
      const current = await this._get(id, true);
      if (!current.item && snapshot.needsCredentials) return { success: false, error: credentialMessage, needsCredentials: true, restoreRequired: true };
      if (current.item && (record.recoveryMode === 'recreate' || (record.operation === 'delete' && record.status === 'deleted'))) {
        return { success: false, error: 'Ya existe una tarea en esa ruta. No se sobrescribirá con la copia eliminada.', restoreRequired: true };
      }
      this.journal.put(kind, id, { ...record, status: 'pending', recoveryMode: current.item ? 'enabled' : 'recreate' });
      try {
        await this._confirmed(current.item ? { operation: 'setEnabled', id, enabled: snapshot.enabled } : { operation: 'restore', id, snapshot });
        this.journal.delete(kind, id);
        return { success: true };
      } catch (error) {
        return { success: false, error: error.message, restoreRequired: true };
      }
    });
  }

  async _control(operation, id) {
    await this._get(id);
    try { await this._confirmed({ operation, id }); return { success: true }; }
    catch (error) { return { success: false, error: error.message }; }
  }

  runTask(id) { return this._exclusive(() => this._control('run', id)); }
  stopTask(id) { return this._exclusive(() => this._control('stop', id)); }
}
