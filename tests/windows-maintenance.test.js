import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WindowsMaintenance } from '../src/engine/windows-maintenance.js';

function restoreFixture({ refusal, creates = true } = {}) {
  const items = [{ id: '40', description: 'Existing', createdAt: '2026-01-01T10:00:00Z', type: 12 }];
  return new WindowsMaintenance({ run: async (script, request) => {
    assert.equal(script, 'maintenance');
    if (request.operation === 'restorePoints') return { items: structuredClone(items) };
    if (request.operation === 'createRestorePoint') {
      if (refusal) return { success: false, error: refusal };
      if (creates) items.push({ id: '41', description: request.description, createdAt: '2026-01-02T10:00:00Z', type: 12 });
      return { success: true };
    }
    throw new Error(`Unexpected operation: ${request.operation}`);
  } });
}

test('restore point creation returns the newly observed checkpoint, not an older point', async () => {
  const maintenance = restoreFixture();
  const result = await maintenance.createRestorePoint('Before cleanup');
  assert.deepEqual(result, { success: true, item: {
    id: '41', description: 'Before cleanup', createdAt: '2026-01-02T10:00:00Z', type: 12
  } });
});

test('restore point throttle cannot become success when no new checkpoint exists', async () => {
  const result = await restoreFixture({ creates: false }).createRestorePoint('Before cleanup');
  assert.equal(result.success, false);
  assert.match(result.error, /verif|new|checkpoint/i);
  assert.equal(result.item, undefined);
});

test('disabled protection or native refusal is preserved without claiming a checkpoint', async () => {
  const result = await restoreFixture({ refusal: 'System protection is disabled (1058).' }).createRestorePoint('Before cleanup');
  assert.deepEqual(result, { success: false, error: 'System protection is disabled (1058).' });
});

test('existing checkpoint with the requested description does not count as a newly created point', async () => {
  const result = await restoreFixture({ creates: false }).createRestorePoint('Existing');
  assert.equal(result.success, false);
});

test('invalid checkpoint descriptions cannot invoke native code', async () => {
  const maintenance = new WindowsMaintenance({ run: async () => { throw new Error('Native code must not run'); } });
  for (const description of ['', '   ', null, 'a'.repeat(257), 'text\u0000rest']) {
    await assert.rejects(() => maintenance.createRestorePoint(description), /description/i);
  }
});

test('failure to verify checkpoint inventory remains visible', async () => {
  let reads = 0;
  const maintenance = new WindowsMaintenance({ run: async (_, request) => {
    if (request.operation === 'restorePoints') {
      if (reads++) throw new Error('SystemRestore query denied');
      return { items: [] };
    }
    return { success: true };
  } });
  await assert.rejects(() => maintenance.createRestorePoint('Before cleanup'), /query denied/);
});

test('Shell query and empty errors are not converted into empty bins or success', async () => {
  const maintenance = new WindowsMaintenance({ run: async () => { throw new Error('Shell HRESULT 0x80070005'); } });
  await assert.rejects(() => maintenance.recycleBin(), /80070005/);
  await assert.rejects(() => maintenance.emptyRecycleBin(), /80070005/);
});

test('unavailable system data stays null rather than invented zero values', async () => {
  const maintenance = new WindowsMaintenance({ run: async (_, request) => {
    if (request.operation !== 'info') throw new Error('Wrong operation');
    return {
      system: { caption: null, version: null, build: null, architecture: null, installedAt: null, lastBootAt: null, uptimeSeconds: null },
      powerPlan: null,
      volumes: [{ id: 'C:', root: 'C:\\', label: null, fileSystem: null, totalBytes: null, freeBytes: null }],
      warnings: ['Operating system inventory unavailable']
    };
  } });
  const result = await maintenance.info();
  assert.equal(result.system.uptimeSeconds, null);
  assert.equal(result.powerPlan, null);
  assert.equal(result.volumes[0].freeBytes, null);
  assert.deepEqual(result.warnings, ['Operating system inventory unavailable']);
});
