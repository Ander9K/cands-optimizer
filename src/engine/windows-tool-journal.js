import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';

const keyFor = (kind, id) => createHash('sha256').update(`${kind}\0${id}`).digest('hex');

// Separate from catalog snapshots: app removals and task execution are not registry undo.
export class WindowsToolJournal {
  constructor(filePath = path.join(os.homedir(), '.cands_windows_tools.json')) {
    this.filePath = filePath;
    this.records = null;
  }

  _load() {
    if (this.records) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (data.version !== 1 || !data.records || Array.isArray(data.records) || typeof data.records !== 'object') throw new Error('Formato desconocido');
      for (const record of Object.values(data.records)) {
        if (!record || typeof record.kind !== 'string' || typeof record.id !== 'string') throw new Error('Copia incompleta');
      }
      this.records = data.records;
    } catch (error) {
      if (error.code === 'ENOENT') this.records = {};
      else throw new Error(`No se puede leer la copia de herramientas de Windows. No se harán cambios: ${error.message}`);
    }
  }

  _save(records) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const pending = `${this.filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(pending, JSON.stringify({ version: 1, records }, null, 2), { flag: 'wx', mode: 0o600 });
      fs.renameSync(pending, this.filePath);
    } finally {
      if (fs.existsSync(pending)) fs.unlinkSync(pending);
    }
  }

  list(kind) {
    this._load();
    return Object.values(this.records).filter((record) => !kind || record.kind === kind).map((record) => structuredClone(record));
  }

  get(kind, id) {
    this._load();
    const record = this.records[keyFor(kind, id)];
    return record ? structuredClone(record) : null;
  }

  put(kind, id, record) {
    this._load();
    const nextRecord = { ...structuredClone(record), kind, id, updatedAt: Date.now() };
    const next = { ...this.records, [keyFor(kind, id)]: nextRecord };
    this._save(next); // Commit the disk snapshot before exposing it or touching Windows.
    this.records = next;
    return structuredClone(nextRecord);
  }

  delete(kind, id) {
    this._load();
    const next = { ...this.records };
    delete next[keyFor(kind, id)];
    this._save(next);
    this.records = next;
  }
}
