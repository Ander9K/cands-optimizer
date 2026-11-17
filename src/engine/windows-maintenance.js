import { runWindowsScript } from './windows-native.js';

export class WindowsMaintenance {
  constructor({ run = runWindowsScript } = {}) {
    this.run = run;
  }

  info() {
    return this.run('maintenance', { operation: 'info' });
  }

  restorePoints() {
    return this.run('maintenance', { operation: 'restorePoints' });
  }

  async createRestorePoint(description) {
    if (typeof description !== 'string' || !description.trim() || description.length > 256 || /[\u0000-\u001f\u007f]/.test(description)) {
      throw new Error('Restore point description must contain 1–256 characters without control characters.');
    }
    const before = await this.restorePoints();
    const existingIds = new Set(before.items.map(item => item.id));
    const result = await this.run('maintenance', { operation: 'createRestorePoint', description }, { timeout: 120000 });
    if (result.success !== true) return result;
    // Windows can return success without creating a point (for example, throttling).
    // A native return code alone is never sufficient evidence of a checkpoint.
    const after = await this.restorePoints();
    const item = after.items.find(point => !existingIds.has(point.id) && point.description === description);
    if (!item) {
      return { success: false, error: 'Windows did not expose a new restore checkpoint. Protection may be disabled or checkpoint creation may be throttled; no protection or throttle settings were changed.' };
    }
    return { success: true, item };
  }

  recycleBin() {
    return this.run('maintenance', { operation: 'recycleBin' });
  }

  emptyRecycleBin() {
    return this.run('maintenance', { operation: 'emptyRecycleBin' }, { timeout: 120000 });
  }
}
