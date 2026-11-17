import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppxManager } from '../src/engine/windows-apps.js';
import { WindowsToolJournal } from '../src/engine/windows-tool-journal.js';

const id = 'Example.Reader_1.0.0.0_x64__abc123';
const otherId = 'Example.Reader_2.0.0.0_x64__abc123';
const item = (overrides = {}) => ({ id, name: 'Example.Reader', displayName: 'Reader', familyName: 'Example.Reader_abc123', publisher: 'CN=Example', version: '1.0.0.0', location: 'C:\\Apps\\Reader', isFramework: false, nonRemovable: false, canRemove: true, risk: 'review', ...overrides });

function fixture(t, options = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'windows-apps-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const journal = new WindowsToolJournal(path.join(directory, 'journal.json'));
  const model = { installed: [item()], provisioned: [], elevated: true, failProvisioned: false, ...options };
  const run = async (script, request) => {
    assert.equal(script, 'apps');
    if (model.inventoryError) throw new Error('Inventory unavailable');
    if (request.operation === 'list') return { items: structuredClone(model.installed), warnings: [] };
    if (request.operation === 'verify') {
      if (model.verifyError) throw new Error('Verification unavailable');
      return {
        currentUser: { id: request.id, present: model.installed.some((entry) => entry.id === request.id) },
        provisioned: request.provisionedIds.map((packageName) => ({ packageName, present: model.provisioned.includes(packageName) })),
        familyPackages: model.installed.filter((entry) => entry.familyName === request.familyName).map((entry) => ({ id: entry.id, version: entry.version }))
      };
    }
    const current = model.installed.find((entry) => entry.id === request.id);
    if (!current) throw new Error('Package not installed');
    if (request.operation === 'preflight') {
      if (request.removeProvisioned && !model.elevated) throw new Error('Administrator permission required');
      return { item: structuredClone(current), provisioned: request.removeProvisioned ? [...model.provisioned] : [] };
    }
    assert.equal(request.operation, 'remove');
    // Read from disk, not the manager's memory: a mutation without a durable intent is unsafe.
    const saved = new WindowsToolJournal(journal.filePath).get('apps', request.id);
    assert.equal(saved.status, 'pending');
    assert.equal(saved.snapshot.id, request.id);
    assert.deepEqual(saved.provisioned, request.provisionedIds);
    if (model.nativeError) throw new Error('Native response lost');
    model.installed = model.installed.filter((entry) => entry.id !== request.id);
    const provisioned = request.provisionedIds.map((packageName) => {
      if (model.failProvisioned) return { packageName, status: 'failed', error: 'Provisioning access denied' };
      model.provisioned = model.provisioned.filter((name) => name !== packageName);
      return { packageName, status: 'removed' };
    });
    return { success: !model.failProvisioned || !request.removeProvisioned, currentUser: { status: 'removed' }, provisioned };
  };
  const opened = [];
  const manager = new AppxManager({ run, journal, openStore: async (family) => { opened.push(family); return { success: true }; } });
  return { manager, model, journal, opened, run };
}

for (const protectedItem of [
  { isFramework: true }, { nonRemovable: true },
  { name: 'Microsoft.WindowsStore' }, { name: 'Microsoft.DesktopAppInstaller' },
  { name: 'Microsoft.SecHealthUI' }, { name: 'Microsoft.Windows.ShellExperienceHost' },
  { canRemove: false, protectedReason: 'Enterprise policy' }
]) {
  test(`protected package is rejected before removal: ${JSON.stringify(protectedItem)}`, async (t) => {
    const { manager, model, journal } = fixture(t, { installed: [item(protectedItem)] });
    const listed = (await manager.list()).items[0];
    assert.equal(listed.canRemove, false);
    assert.equal(listed.risk, 'protected');
    assert.ok(listed.protectedReason);
    await assert.rejects(manager.remove(id), /proteg|policy|Enterprise/i);
    assert.equal(model.installed[0].id, id);
    assert.equal(journal.get('apps', id), null);
  });
}

test('removal uses exact refreshed full-name identity and persists intent before native writes', async (t) => {
  const { manager, model, journal } = fixture(t, { installed: [item(), item({ id: otherId, version: '2.0.0.0' })] });
  assert.equal((await manager.remove(id)).success, true);
  assert.deepEqual(model.installed.map((entry) => entry.id), [otherId]);
  const operation = new WindowsToolJournal(journal.filePath).get('apps', id);
  assert.equal(operation.status, 'done');
  assert.equal(operation.currentUser.status, 'removed');
  assert.equal(operation.removeProvisioned, false);
  assert.equal(operation.snapshot.familyName, 'Example.Reader_abc123');
});

test('stale full name cannot remove a newer package of the same family', async (t) => {
  const { manager, model } = fixture(t, { installed: [item({ id: otherId })] });
  await assert.rejects(manager.remove(id), /installed|instalad/i);
  assert.equal(model.installed[0].id, otherId);
});

test('default removal leaves future-user provisioning intact', async (t) => {
  const { manager, model } = fixture(t, { provisioned: [id] });
  const result = await manager.remove(id);
  assert.equal(result.success, true);
  assert.deepEqual(model.provisioned, [id]);
  assert.deepEqual(result.operation.provisioned, []);
});

test('provisioning permission is preflighted before current-user removal', async (t) => {
  const { manager, model, journal } = fixture(t, { elevated: false, provisioned: [id] });
  await assert.rejects(manager.remove(id, { removeProvisioned: true }), /permission/i);
  assert.equal(model.installed[0].id, id);
  assert.deepEqual(model.provisioned, [id]);
  assert.equal(journal.get('apps', id), null);
});

test('provisioning failures retain an honest partial result after current-user removal', async (t) => {
  const { manager, model, journal } = fixture(t, { provisioned: [id], failProvisioned: true });
  const result = await manager.remove(id, { removeProvisioned: true });
  assert.equal(result.success, false);
  assert.equal(result.partial, true);
  assert.equal(model.installed.some((entry) => entry.id === id), false);
  assert.deepEqual(model.provisioned, [id]);
  const operation = new WindowsToolJournal(journal.filePath).get('apps', id);
  assert.equal(operation.status, 'partial');
  assert.equal(operation.currentUser.status, 'removed');
  assert.equal(operation.provisioned[0].status, 'failed');
  assert.match(operation.provisioned[0].error, /denied/i);
  const listing = await manager.list();
  assert.deepEqual(listing.items, []);
  assert.equal(listing.operations[0].status, 'partial');
  await manager.openStore(id);
  assert.equal((await manager.list()).operations[0].status, 'partial');
});

test('completed missing package remains visible in journal and can request Store reinstall', async (t) => {
  const { manager, run, journal, opened } = fixture(t);
  await manager.remove(id);
  const reloaded = new AppxManager({ run, journal: new WindowsToolJournal(journal.filePath), openStore: async (family) => { opened.push(family); return { success: true }; } });
  const listing = await reloaded.list();
  assert.deepEqual(listing.items, []);
  assert.equal(listing.operations[0].id, id);
  assert.equal(listing.operations[0].currentUser.status, 'removed');
  assert.equal((await reloaded.openStore(id)).success, true);
  assert.deepEqual(opened, ['Example.Reader_abc123']);
  await assert.rejects(reloaded.remove(id), /installed|instalad/i);
});

test('lost native response retains pending intent and blocks blind retry', async (t) => {
  const { manager, journal, model } = fixture(t, { nativeError: true });
  const result = await manager.remove(id);
  assert.equal(result.success, false);
  assert.equal(result.pending, true);
  const saved = journal.get('apps', id);
  assert.equal(saved.status, 'pending');
  assert.equal(saved.snapshot.id, id);
  assert.equal((await manager.list()).operations[0].status, 'pending');
  model.nativeError = false;
  await assert.rejects(manager.remove(id), /pendiente|pending/i);
  assert.equal(model.installed[0].id, id);
});

test('journal failure prevents native removal', async (t) => {
  const { run, model } = fixture(t);
  const manager = new AppxManager({ run, journal: { get: () => null, put: () => { throw new Error('Disk full'); } } });
  await assert.rejects(manager.remove(id), /Disk full/);
  assert.equal(model.installed[0].id, id);
});

test('inventory failure is visible rather than a fabricated empty installed list', async (t) => {
  const { manager } = fixture(t, { inventoryError: true });
  await assert.rejects(manager.list(), /Inventory unavailable/);
});

test('Store lookup rejects arbitrary family names not resolved from inventory or journal', async (t) => {
  const { manager, opened } = fixture(t);
  await assert.rejects(manager.openStore('Injected.Package_abcd'), /paquete|package/i);
  assert.deepEqual(opened, []);
});

test('non-boolean provisioning opt-in is rejected without removing anything', async (t) => {
  const { manager, model } = fixture(t);
  await assert.rejects(manager.remove(id, { removeProvisioned: 'false' }), /boolean/i);
  assert.equal(model.installed[0].id, id);
});

test('a malformed native outcome cannot be reported as completed removal', async (t) => {
  const { run, journal } = fixture(t);
  const manager = new AppxManager({ run: (script, request) => request.operation === 'remove'
    ? Promise.resolve({ success: true, currentUser: { status: 'removed' }, provisioned: [{ packageName: 'unexpected', status: 'removed' }] })
    : run(script, request), journal });
  const result = await manager.remove(id);
  assert.equal(result.success, false);
  assert.equal(result.pending, true);
  assert.equal(journal.get('apps', id).status, 'pending');
});

test('pending installed package can be verified before an explicit removal retry', async (t) => {
  const { manager, model, journal } = fixture(t, { nativeError: true });
  await manager.remove(id);
  model.nativeError = false;
  const result = await manager.reconcile(id);
  assert.equal(result.success, true);
  assert.equal(result.resolved, true);
  assert.equal(result.verification.currentUser.present, true);
  assert.deepEqual(result.remainingTargets, { currentUser: id, provisioned: [] });
  assert.equal(journal.get('apps', id).status, 'done');
  assert.equal(model.installed[0].id, id);
  assert.equal((await manager.remove(id)).success, true);
  assert.deepEqual(model.installed, []);
});

test('failed verification preserves pending intent and still blocks removal retry', async (t) => {
  const { manager, model, journal } = fixture(t, { nativeError: true });
  await manager.remove(id);
  const before = journal.get('apps', id);
  model.verifyError = true;
  const result = await manager.reconcile(id);
  assert.equal(result.success, false);
  assert.equal(result.unknown, true);
  assert.match(result.error, /Verification unavailable/);
  assert.deepEqual(journal.get('apps', id), before);
  model.nativeError = false;
  await assert.rejects(manager.remove(id), /pendiente/i);
  assert.equal(model.installed[0].id, id);
});

test('partial verification reports remaining provisioning and another installed family version without mutating either', async (t) => {
  const { manager, model, journal } = fixture(t, { provisioned: [id], failProvisioned: true });
  await manager.remove(id, { removeProvisioned: true });
  model.installed.push(item({ id: otherId, version: '2.0.0.0' }));
  const result = await manager.reconcile(id);
  assert.equal(result.success, true);
  assert.equal(result.verification.currentUser.present, false);
  assert.equal(result.verification.otherVersionInstalled, true);
  assert.deepEqual(result.verification.familyPackages, [{ id: otherId, version: '2.0.0.0' }]);
  assert.deepEqual(result.remainingTargets, { currentUser: null, provisioned: [id] });
  assert.equal(journal.get('apps', id).status, 'done');
  assert.equal(journal.get('apps', id).provisioned[0].status, 'failed');
  assert.deepEqual(model.provisioned, [id]);
  assert.equal(model.installed[0].id, otherId);
});
