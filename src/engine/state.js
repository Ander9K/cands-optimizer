import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const catalogPath = path.join(__dirname, 'catalog.json');
let cachedCatalog = null;

export function getCatalog() {
  if (!cachedCatalog) {
    const raw = fs.readFileSync(catalogPath, 'utf8');
    cachedCatalog = JSON.parse(raw);
  }
  return cachedCatalog;
}

export function getTweakById(id) {
  return getCatalog().find(t => t.id === id) || null;
}

export class StateManager {
  constructor(customPath = null) {
    this.filePath = customPath || path.join(os.homedir(), '.nova_optimizer_state.json');
    this.state = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const data = fs.readFileSync(this.filePath, 'utf8');
        return JSON.parse(data);
      }
    } catch (e) {
      // Fallback on read error
    }
    return {
      applied: {},
      originals: {},
      mode: null,
      lastHealth: null,
      history: []
    };
  }

  _save() {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const pendingPath = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(pendingPath, JSON.stringify(this.state, null, 2), 'utf8');
      fs.renameSync(pendingPath, this.filePath);
    } catch (e) {
      throw new Error(`No se pudo guardar el estado de Cands Optimizer: ${e.message}`);
    }
  }

  isTweakApplied(id) {
    return Boolean(this.state.applied && this.state.applied[id]);
  }

  getAppliedTweaks() {
    return { ...this.state.applied };
  }

  // Network and graphics changes journal original values before the first native write.
  recordTweakPending(id, originalState, restart = '') {
    const previousApplied = this.state.applied;
    const previousOriginals = this.state.originals;
    this.state.applied = { ...previousApplied, [id]: { status: 'pending', action: 'apply', when: Date.now(), restart } };
    this.state.originals = { ...previousOriginals, [id]: originalState };
    try {
      this._save();
    } catch (error) {
      this.state.applied = previousApplied;
      this.state.originals = previousOriginals;
      throw error;
    }
  }

  recordTweakApplied(id, result, originalState = null) {
    if (!this.state.applied) this.state.applied = {};
    if (!this.state.originals) this.state.originals = {};
    const previousApplied = this.state.applied[id];
    const previousOriginal = this.state.originals[id];

    this.state.applied[id] = {
      status: result?.status || 'ok',
      action: 'apply',
      when: Date.now(),
      restart: result?.restart || ''
    };

    if (originalState !== null && originalState !== undefined) {
      this.state.originals[id] = originalState;
    }

    if (!Array.isArray(this.state.history)) this.state.history = [];
    const previousHistoryLength = this.state.history.length;
    this.state.history.push({
      action: 'apply',
      id,
      when: Date.now()
    });

    try {
      this._save();
    } catch (error) {
      if (previousApplied) this.state.applied[id] = previousApplied;
      else delete this.state.applied[id];
      if (previousOriginal) this.state.originals[id] = previousOriginal;
      else delete this.state.originals[id];
      this.state.history.length = previousHistoryLength;
      throw error;
    }
  }

  recordTweakReverted(id) {
    if (this.state.applied && this.state.applied[id]) {
      delete this.state.applied[id];
    }
    if (this.state.originals && this.state.originals[id]) {
      delete this.state.originals[id];
    }

    if (!Array.isArray(this.state.history)) this.state.history = [];
    this.state.history.push({
      action: 'revert',
      id,
      when: Date.now()
    });

    this._save();
  }

  getOriginal(id) {
    return this.state.originals?.[id] || null;
  }

  setCurrentMode(modeId, appliedTweaks = []) {
    this.state.mode = {
      id: modeId,
      when: Date.now(),
      tweaks: appliedTweaks
    };
    this._save();
  }

  getCurrentMode() {
    return this.state.mode || null;
  }

  getHistory() {
    return this.state.history || [];
  }

  getSettings() {
    return { autoDetect: true, autoOptimizeKnown: true, timerBoost: true, ...(this.state.settings || {}) };
  }

  updateSettings(patch) {
    this.state.settings = { ...this.getSettings(), ...patch };
    this._save();
    return this.getSettings();
  }

  getCustomGames() {
    return Array.isArray(this.state.customGames) ? [...this.state.customGames] : [];
  }

  addCustomGame(name) {
    const list = this.getCustomGames();
    if (list.some((g) => g.toLowerCase() === name.toLowerCase())) return false;
    this.state.customGames = [...list, name];
    this._save();
    return true;
  }

  removeCustomGame(name) {
    const list = this.getCustomGames();
    const next = list.filter((g) => g.toLowerCase() !== name.toLowerCase());
    if (next.length === list.length) return false;
    this.state.customGames = next;
    this._save();
    return true;
  }
}
