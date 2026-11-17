import { runWindowsScript } from './windows-native.js';
import { WindowsToolJournal } from './windows-tool-journal.js';

const startupTypes = new Set(['automatic', 'delayed', 'manual', 'disabled']);

function startupType(item) {
  if (item.startMode === 'Auto') return item.delayedAutoStart ? 'delayed' : 'automatic';
  if (item.startMode === 'Manual') return 'manual';
  if (item.startMode === 'Disabled') return 'disabled';
  return null;
}

function visibleItem(item, record) {
  const type = startupType(item);
  return {
    ...item,
    startupType: type || item.startupType || null,
    pending: record?.status === 'pending',
    canRestore: !!record,
    canChange: !!item.canChange && record?.status !== 'pending',
    status: record?.status === 'pending' ? 'pending' : item.status
  };
}

export class WindowsServices {
  constructor({ run = runWindowsScript, journal = new WindowsToolJournal() } = {}) {
    this.run = run;
    this.journal = journal;
    this.busy = new Set();
  }

  async inventory() {
    const result = await this.run('services', { operation: 'list' });
    if (!Array.isArray(result.items)) throw new Error('Service inventory is incomplete.');
    return result;
  }

  async list() {
    const native = await this.inventory();
    const records = new Map(this.journal.list('service').map((record) => [record.id, record]));
    const items = native.items.map((item) => {
      const record = records.get(item.name);
      records.delete(item.name);
      return visibleItem(item, record);
    });
    for (const record of records.values()) {
      items.push(visibleItem({ ...(record.item || {}), name: record.id, displayName: record.label || record.id, status: 'missing', canChange: false }, record));
      items[items.length - 1].missing = true;
      items[items.length - 1].canChange = false;
    }
    return { ...native, items };
  }

  async exactService(name) {
    if (typeof name !== 'string' || !name || name.length > 256 || /[\0\r\n]/.test(name)) throw new Error('Invalid service name.');
    const inventory = await this.inventory();
    const matches = inventory.items.filter((item) => item.name === name);
    if (matches.length !== 1) throw new Error('Service not found in the current inventory.');
    return matches[0];
  }

  async setStartupType(name, type) {
    if (!startupTypes.has(type)) throw new Error('Invalid startup type.');
    if (this.busy.has(name)) throw new Error('A service operation is already pending.');
    this.busy.add(name);
    try {
      const item = await this.exactService(name);
      if (!item.canChange) throw new Error('This service startup configuration cannot be changed.');
      const old = this.journal.get('service', name);
      if (old?.status === 'pending') throw new Error('Service recovery is pending; restore it before another change.');
      const record = old || {
        label: item.displayName || name,
        item,
        snapshot: {
          startMode: item.startMode,
          delayedAutoStart: !!item.delayedAutoStart,
          delayedAutoStartPresent: item.delayedAutoStartPresent === true,
          delayedAutoStartValue: item.delayedAutoStartValue ?? null,
          delayedAutoStartKind: item.delayedAutoStartKind ?? null
        }
      };
      this.journal.put('service', name, { ...record, status: 'pending' });
      const result = await this.run('services', { operation: 'setStartupType', name, startupType: type });
      if (!result?.success || !result.item) throw new Error('Windows did not confirm the service startup change.');
      this.journal.put('service', name, { ...record, status: 'applied', item: result.item });
      return { ...result, item: visibleItem(result.item, this.journal.get('service', name)) };
    } finally {
      this.busy.delete(name);
    }
  }

  async restore(name) {
    if (this.busy.has(name)) throw new Error('A service operation is already pending.');
    this.busy.add(name);
    try {
      const record = this.journal.get('service', name);
      if (!record) throw new Error('No service recovery record exists.');
      if (!record.snapshot) throw new Error('Saved service recovery is incomplete.');
      const item = await this.exactService(name);
      if (!item.canChange) throw new Error('This service startup configuration cannot be restored.');
      const saved = record.snapshot;
      const snapshot = {
        ...saved,
        delayedAutoStartPresent: saved.delayedAutoStartPresent ?? !!saved.delayedAutoStart,
        delayedAutoStartValue: saved.delayedAutoStartPresent === false ? null : saved.delayedAutoStartValue ?? (saved.delayedAutoStart ? 1 : null),
        delayedAutoStartKind: saved.delayedAutoStartPresent === false ? null : saved.delayedAutoStartKind ?? (saved.delayedAutoStart ? 'DWord' : null)
      };
      let type;
      if (snapshot.startMode === 'Auto') type = snapshot.delayedAutoStart ? 'delayed' : 'automatic';
      else if (snapshot.startMode === 'Manual') type = 'manual';
      else if (snapshot.startMode === 'Disabled') type = 'disabled';
      else throw new Error('Saved service startup state is not supported.');
      this.journal.put('service', name, { ...record, status: 'pending' });
      const result = await this.run('services', { operation: 'setStartupType', name, startupType: type, snapshot });
      if (
        !result?.success || !result.item || result.item.startMode !== snapshot.startMode ||
        !!result.item.delayedAutoStart !== !!snapshot.delayedAutoStart ||
        result.item.delayedAutoStartPresent !== snapshot.delayedAutoStartPresent ||
        result.item.delayedAutoStartValue !== snapshot.delayedAutoStartValue ||
        result.item.delayedAutoStartKind !== snapshot.delayedAutoStartKind
      ) throw new Error('Windows did not confirm exact service restoration.');
      this.journal.delete('service', name);
      return { ...result, item: visibleItem(result.item, null) };
    } finally {
      this.busy.delete(name);
    }
  }
}
