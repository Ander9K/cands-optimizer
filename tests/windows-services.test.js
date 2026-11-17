import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WindowsServices } from '../src/engine/windows-services.js';
import { WindowsToolJournal } from '../src/engine/windows-tool-journal.js';

function fixture(t, { failSet = false, itemOverrides = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'services-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const journal = new WindowsToolJournal(path.join(dir, 'journal.json'));
  const state = {
    items: [{ name: 'ExampleSvc', displayName: 'Example Service', status: 'Running', startMode: 'Auto', delayedAutoStart: true, delayedAutoStartPresent: true, delayedAutoStartValue: 1, delayedAutoStartKind: 'DWord', startupType: 'delayed', canChange: true, ...itemOverrides }],
    calls: [], failSet
  };
  const run = async (script, request) => {
    assert.equal(script, 'services');
    state.calls.push(structuredClone(request));
    if (request.operation === 'list') return { items: structuredClone(state.items), warnings: [] };
    if (request.operation === 'setStartupType') {
      const record = journal.get('service', request.name);
      assert.equal(record?.status, 'pending', 'the recovery record must be durable before the native write');
      if (state.failSet) throw new Error('Service configuration denied');
      const item = state.items.find((entry) => entry.name === request.name);
      assert.ok(item, 'native operation must target an inventoried service');
      item.startupType = request.startupType;
      item.startMode = request.snapshot?.startMode || (request.startupType === 'automatic' || request.startupType === 'delayed' ? 'Auto' : request.startupType === 'manual' ? 'Manual' : 'Disabled');
      item.delayedAutoStart = request.snapshot?.delayedAutoStart ?? request.startupType === 'delayed';
      item.delayedAutoStartPresent = request.snapshot?.delayedAutoStartPresent ?? request.startupType === 'delayed';
      item.delayedAutoStartValue = request.snapshot?.delayedAutoStartValue ?? (request.startupType === 'delayed' ? 1 : null);
      item.delayedAutoStartKind = request.snapshot?.delayedAutoStartKind ?? (request.startupType === 'delayed' ? 'DWord' : null);
      return { success: true, item: structuredClone(item) };
    }
    throw new Error(`Unexpected operation: ${request.operation}`);
  };
  return { manager: new WindowsServices({ run, journal }), journal, state };
}

test('service list reports actual startup state and preserves pending recovery for removed services', async (t) => {
  const { manager, journal, state } = fixture(t);
  journal.put('service', 'RemovedSvc', { label: 'Removed Service', status: 'pending', snapshot: { startMode: 'Auto', delayedAutoStart: true }, item: { name: 'RemovedSvc', displayName: 'Removed Service', canChange: false } });
  const result = await manager.list();
  assert.equal(result.items.find((item) => item.name === 'ExampleSvc').startupType, 'delayed');
  assert.equal(result.items.find((item) => item.name === 'RemovedSvc').missing, true);
  assert.equal(result.items.find((item) => item.name === 'RemovedSvc').canRestore, true);
  assert.equal(state.calls.filter((call) => call.operation === 'list').length, 1);
});

test('service startup change stores the first exact start and delayed-start state before writing', async (t) => {
  const { manager, journal, state } = fixture(t);
  const result = await manager.setStartupType('ExampleSvc', 'manual');
  assert.equal(result.success, true);
  assert.equal(result.item.startupType, 'manual');
  assert.deepEqual(journal.get('service', 'ExampleSvc').snapshot, {
    startMode: 'Auto', delayedAutoStart: true, delayedAutoStartPresent: true,
    delayedAutoStartValue: 1, delayedAutoStartKind: 'DWord'
  });
  assert.equal(journal.get('service', 'ExampleSvc').status, 'applied');
  assert.equal(state.calls.at(-1).name, 'ExampleSvc');
  assert.equal(state.calls.at(-1).startupType, 'manual');
});

test('changing a service twice never replaces the original restoration snapshot', async (t) => {
  const { manager, journal } = fixture(t);
  await manager.setStartupType('ExampleSvc', 'manual');
  await manager.setStartupType('ExampleSvc', 'disabled');
  assert.deepEqual(journal.get('service', 'ExampleSvc').snapshot, {
    startMode: 'Auto', delayedAutoStart: true, delayedAutoStartPresent: true,
    delayedAutoStartValue: 1, delayedAutoStartKind: 'DWord'
  });
});

test('service restore recovers delayed automatic start exactly and removes backup only after verification', async (t) => {
  const { manager, journal } = fixture(t);
  await manager.setStartupType('ExampleSvc', 'disabled');
  const result = await manager.restore('ExampleSvc');
  assert.equal(result.success, true);
  assert.equal(result.item.startupType, 'delayed');
  assert.equal(result.item.startMode, 'Auto');
  assert.equal(result.item.delayedAutoStart, true);
  assert.equal(journal.get('service', 'ExampleSvc'), null);
});

test('service restoration preserves an originally absent delayed-start registry value', async (t) => {
  const { manager, journal, state } = fixture(t, {
    itemOverrides: {
      startMode: 'Manual', startupType: 'manual', delayedAutoStart: false,
      delayedAutoStartPresent: false, delayedAutoStartValue: null, delayedAutoStartKind: null
    }
  });
  await manager.setStartupType('ExampleSvc', 'automatic');
  const snapshot = journal.get('service', 'ExampleSvc').snapshot;
  assert.deepEqual(snapshot, {
    startMode: 'Manual', delayedAutoStart: false, delayedAutoStartPresent: false,
    delayedAutoStartValue: null, delayedAutoStartKind: null
  });
  await manager.restore('ExampleSvc');
  assert.equal(state.items[0].startMode, 'Manual');
  assert.equal(state.items[0].delayedAutoStartPresent, false);
  assert.equal(journal.get('service', 'ExampleSvc'), null);
});

test('unknown and invalid service changes never reach native mutation', async (t) => {
  const { manager, state } = fixture(t);
  await assert.rejects(() => manager.setStartupType('NeighborSvc', 'disabled'), /not found|inventory|service/i);
  await assert.rejects(() => manager.setStartupType('ExampleSvc', 'boot'), /startup|type|invalid/i);
  assert.equal(state.calls.some((call) => call.operation === 'setStartupType'), false);
});

test('a failed service write retains pending recovery and blocks conflicting changes', async (t) => {
  const { manager, journal, state } = fixture(t, { failSet: true });
  await assert.rejects(() => manager.setStartupType('ExampleSvc', 'disabled'), /denied/i);
  assert.equal(journal.get('service', 'ExampleSvc').status, 'pending');
  state.failSet = false;
  await assert.rejects(() => manager.setStartupType('ExampleSvc', 'manual'), /pending|restore/i);
});

test('service inventory failure is visible rather than an empty success', async () => {
  const manager = new WindowsServices({ run: async () => { throw new Error('SCM access denied'); } });
  await assert.rejects(() => manager.list(), /SCM access denied/);
});
