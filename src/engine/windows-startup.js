import { runWindowsScript } from './windows-native.js';
import { WindowsToolJournal } from './windows-tool-journal.js';
import { ScheduledTaskManager } from './windows-tasks.js';
import { revealWindowsFile } from './windows-utilities.js';

function validateId(id) {
  if (typeof id !== 'string' || !id || id.length > 32768) throw new Error('Identificador de inicio no válido.');
}

function publicItem(item, record) {
  const { snapshot, ...visible } = item;
  return { ...visible, canToggle: !!visible.canToggle && record?.status !== 'pending', canRestore: !!record, pending: record?.status === 'pending' };
}

export class StartupManager {
  constructor({ run = runWindowsScript, journal = new WindowsToolJournal(), tasks = new ScheduledTaskManager({ run, journal }), reveal = revealWindowsFile } = {}) {
    this.run = run;
    this.journal = journal;
    this.tasks = tasks;
    this.revealFile = reveal;
    this.busy = false;
  }

  async inventory() {
    const result = await this.run('startup', { operation: 'list' });
    if (!Array.isArray(result.items)) throw new Error('Inventario de inicio incompleto.');
    return result;
  }

  async list() {
    const native = await this.inventory();
    const warnings = [...(native.warnings || [])];
    const saved = new Map(this.journal.list('startup').map((record) => [record.id, record]));
    const items = native.items.map((item) => {
      const record = saved.get(item.id);
      saved.delete(item.id);
      return publicItem(item, record);
    });
    for (const record of saved.values()) {
      items.push({ ...publicItem(record.item || { id: record.id, name: record.label || record.id, kind: record.snapshot?.target?.kind, source: 'Copia de recuperación' }, record), missing: true, enabled: null, status: 'missing', canToggle: false, canReveal: false });
    }
    try {
      const tasks = await this.tasks.list();
      warnings.push(...(tasks.warnings || []));
      for (const task of tasks.items.filter((item) => item.startup === true)) {
        items.push({ ...task, id: `task:${task.id}`, taskId: task.id, kind: 'task', source: 'Programador de tareas', status: task.state || (task.enabled ? 'enabled' : 'disabled'), publisher: task.author || null, command: (task.actions || []).map((action) => typeof action === 'string' ? action : JSON.stringify(action)).join('; '), canReveal: false });
      }
    } catch (error) {
      warnings.push(`Programador de tareas: ${error.message}`);
    }
    return { items, warnings };
  }

  async taskId(id) {
    const taskId = id.slice(5);
    const result = await this.tasks.list();
    if (!result.items.some((item) => item.id === taskId && item.startup === true)) throw new Error('No se encontró la tarea de inicio.');
    return taskId;
  }

  async exclusive(action) {
    if (this.busy) throw new Error('Ya hay una operación de inicio en curso.');
    this.busy = true;
    try { return await action(); } finally { this.busy = false; }
  }

  async setEnabled(id, enabled) {
    validateId(id);
    if (typeof enabled !== 'boolean') throw new Error('Estado de inicio no válido.');
    if (id.startsWith('task:')) return this.tasks.setEnabled(await this.taskId(id), enabled);
    return this.exclusive(async () => {
      const item = (await this.inventory()).items.find((entry) => entry.id === id);
      if (!item) throw new Error('No se encontró la entrada de inicio.');
      if (!item.canToggle || typeof item.enabled !== 'boolean' || !item.snapshot) throw new Error('Entrada de solo lectura: estado desconocido, política o formato no compatible.');
      const saved = this.journal.get('startup', id);
      if (saved?.status === 'pending') throw new Error('Restaura la operación pendiente antes de volver a cambiar esta entrada.');
      if (item.enabled === enabled) return { success: true, unchanged: true };
      const record = { ...(saved || { snapshot: item.snapshot, item: publicItem(item), label: item.name }), status: 'pending' };
      this.journal.put('startup', id, record);
      try {
        const result = await this.run('startup', { operation: 'setEnabled', id, enabled, expected: item.snapshot });
        if (result.success !== true) throw new Error(result.error || 'Windows no confirmó el cambio.');
        this.journal.put('startup', id, { ...record, status: 'applied' });
        return result;
      } catch (error) { return { success: false, error: error.message, restoreRequired: true }; }
    });
  }

  async restore(id) {
    validateId(id);
    if (id.startsWith('task:')) return this.tasks.restore(await this.taskId(id));
    return this.exclusive(async () => {
      const record = this.journal.get('startup', id);
      if (!record?.snapshot) throw new Error('No existe una copia original para restaurar.');
      this.journal.put('startup', id, { ...record, status: 'pending' });
      try {
        const result = await this.run('startup', { operation: 'restore', id, snapshot: record.snapshot });
        if (result.success !== true) throw new Error(result.error || 'Windows no confirmó la restauración.');
        this.journal.delete('startup', id);
        return result;
      } catch (error) { return { success: false, error: error.message, restoreRequired: true }; }
    });
  }

  async reveal(id) {
    validateId(id);
    const item = (await this.inventory()).items.find((entry) => entry.id === id);
    if (!item) throw new Error('No se encontró la entrada de inicio.');
    if (!item.canReveal || !item.path) throw new Error('Esta entrada no tiene un archivo local que se pueda mostrar.');
    return this.revealFile(item.path);
  }
}
