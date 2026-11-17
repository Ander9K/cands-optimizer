import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StartupManager } from '../src/engine/windows-startup.js';
import { WindowsToolJournal } from '../src/engine/windows-tool-journal.js';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'startup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const journal = new WindowsToolJournal(path.join(dir, 'journal.json'));
  const original = { target: { kind: 'registry', hive: 'HKCU', view: 'Registry64', key: 'Run', name: 'Example' }, exists: true, type: 'Binary', value: 'AwAAAAECAwQFBgcI' };
  const entry = { id: 'registry|HKCU|Registry64|Run|Example', name: 'Example', kind: 'registry', source: 'HKCU Run (Registry64)', publisher: 'Example Ltd', path: 'C:\\Apps\\Example.exe', command: '"C:\\Apps\\Example.exe" --startup', enabled: false, status: 'disabled', canToggle: true, canReveal: true, snapshot: structuredClone(original) };
  const state = { items: [entry], warnings: [], writes: 0, fail: false };
  const run = async (script, request) => {
    assert.equal(script, 'startup');
    if (request.operation === 'list') return structuredClone({ items: state.items, warnings: state.warnings });
    const persisted = new WindowsToolJournal(journal.filePath).get('startup', request.id);
    assert.deepEqual(persisted.snapshot, original, 'original must be on disk before the first write');
    assert.equal(persisted.status, 'pending');
    state.writes++;
    if (state.fail) throw new Error('Access denied');
    if (request.operation === 'setEnabled') {
      const item = state.items.find((item) => item.id === request.id);
      item.enabled = request.enabled;
      item.snapshot = { ...item.snapshot, exists: true, type: item.kind === 'uwp' ? 'DWord' : 'Binary', value: item.kind === 'uwp' ? (request.enabled ? 2 : 0) : (request.enabled ? 'AgAAAAAAAAAAAAAA' : 'AwAAAAAAAAAAAAAA') };
    } else if (request.operation === 'restore') {
      state.restored = structuredClone(request.snapshot);
    } else throw new Error('Unexpected operation');
    return { success: true };
  };
  const tasks = { list: async () => ({ items: [], warnings: [] }) };
  return { manager: new StartupManager({ run, journal, tasks }), run, journal, state, original, tasks };
}

test('toggle backs up full approval bytes before writing and never replaces the original', async (t) => {
  const { manager, journal, state, original } = fixture(t);
  assert.equal((await manager.setEnabled(state.items[0].id, true)).success, true);
  assert.equal(state.items[0].enabled, true);
  assert.equal((await manager.setEnabled(state.items[0].id, false)).success, true);
  assert.deepEqual(journal.list('startup')[0].snapshot, original);
  assert.equal((await manager.restore(state.items[0].id)).success, true);
  assert.deepEqual(state.restored, original);
  assert.deepEqual(journal.list('startup'), []);
});

test('unknown and policy approval states cannot be mutated', async (t) => {
  const { manager, state, journal } = fixture(t);
  for (const status of ['unknown', 'disabledByPolicy']) {
    Object.assign(state.items[0], { enabled: null, status, canToggle: false });
    await assert.rejects(manager.setEnabled(state.items[0].id, true), /solo lectura|política|compatible/i);
  }
  assert.equal(state.writes, 0);
  assert.deepEqual(journal.list(), []);
});

test('failed writes retain pending recovery across reload and missing inventory', async (t) => {
  const { manager, state, journal, run, tasks, original } = fixture(t);
  const id = state.items[0].id;
  state.fail = true;
  assert.deepEqual(await manager.setEnabled(id, true), { success: false, error: 'Access denied', restoreRequired: true });
  state.items = [];
  const reloaded = new StartupManager({ run, journal: new WindowsToolJournal(journal.filePath), tasks });
  const { items } = await reloaded.list();
  assert.equal(items[0].id, id);
  assert.equal(items[0].missing, true);
  assert.equal(items[0].pending, true);
  assert.equal(items[0].canToggle, false);
  assert.equal(items[0].canRestore, true);
  state.fail = false;
  assert.equal((await reloaded.restore(id)).success, true);
  assert.deepEqual(state.restored, original);
});

test('restore preserves originally absent approval instead of creating a default', async (t) => {
  const { manager, state, original } = fixture(t);
  Object.assign(original, { exists: false, type: null, value: null });
  state.items[0].snapshot = structuredClone(original);
  state.items[0].enabled = true;
  const id = state.items[0].id;
  await manager.setEnabled(id, false);
  await manager.restore(id);
  assert.equal(state.restored.exists, false);
  assert.equal(state.restored.value, null);
});

test('reveal resolves fresh inventory path without executing the command', async (t) => {
  const { run, state, journal, tasks } = fixture(t);
  let revealed;
  const manager = new StartupManager({ run, journal, tasks, reveal: async (target) => { revealed = target; return { success: true }; } });
  state.items[0].path = 'C:\\New\\Example.exe';
  await manager.reveal(state.items[0].id);
  assert.equal(revealed, 'C:\\New\\Example.exe');
  assert.equal(state.writes, 0);
  await assert.rejects(manager.reveal('missing'), /encontr|existe/i);
});

test('boot tasks share scheduler recovery and failures do not erase desktop inventory', async (t) => {
  const { run, journal } = fixture(t);
  let enabled = true;
  const tasks = {
    list: async () => ({ items: [{ id: '\\Boot', name: 'Boot', startup: true, enabled, state: 'Ready', canToggle: true, canRestore: !enabled }, { id: '\\Other', startup: false }], warnings: ['Task provider partial'] }),
    setEnabled: async (id, value) => { assert.equal(id, '\\Boot'); enabled = value; return { success: true }; },
    restore: async (id) => { assert.equal(id, '\\Boot'); enabled = true; return { success: true }; }
  };
  const manager = new StartupManager({ run, journal, tasks });
  await manager.setEnabled('task:\\Boot', false);
  let result = await manager.list();
  assert.equal(result.items.find((item) => item.id === 'task:\\Boot').enabled, false);
  assert.equal(result.items.some((item) => item.id === 'task:\\Other'), false);
  assert.deepEqual(journal.list('startup'), []);
  await manager.restore('task:\\Boot');
  assert.equal(enabled, true);
  tasks.list = async () => { throw new Error('Scheduler unavailable'); };
  result = await manager.list();
  assert.equal(result.items[0].name, 'Example');
  assert.match(result.warnings.join(' '), /Scheduler unavailable/);
});

test('native inventory failure remains visible and does not fabricate an empty success', async (t) => {
  const { journal, tasks } = fixture(t);
  const manager = new StartupManager({ journal, tasks, run: async () => { throw new Error('Registry unavailable'); } });
  await assert.rejects(manager.list(), /Registry unavailable/);
});

test('packaged startup restores its exact original State rather than a binary approval', async (t) => {
  const { manager, state, original } = fixture(t);
  Object.assign(original, { target: { kind: 'uwp', family: 'Example.App_abc123', task: 'Launch' }, exists: true, type: 'DWord', value: 1 });
  Object.assign(state.items[0], { id: 'uwp|Example.App_abc123|Launch', kind: 'uwp', snapshot: structuredClone(original) });
  const id = state.items[0].id;
  await manager.setEnabled(id, true);
  assert.equal(state.items[0].snapshot.value, 2);
  await manager.restore(id);
  assert.equal(state.restored.type, 'DWord');
  assert.equal(state.restored.value, 1);
});

test('an unwritable journal prevents any native approval mutation', async (t) => {
  const { manager, state, journal } = fixture(t);
  journal.list();
  fs.mkdirSync(journal.filePath);
  await assert.rejects(manager.setEnabled(state.items[0].id, true));
  assert.equal(state.items[0].enabled, false);
  assert.equal(state.writes, 0);
});

test('partial inventory retains searchable OS metadata and warnings without exposing internal snapshots', async (t) => {
  const { manager, state } = fixture(t);
  state.warnings = ['HKLM Run (Registry32): access denied'];
  const { items, warnings } = await manager.list();
  assert.equal(items[0].publisher, 'Example Ltd');
  assert.equal(items[0].source, 'HKCU Run (Registry64)');
  assert.equal(items[0].command, '"C:\\Apps\\Example.exe" --startup');
  assert.equal(items[0].path, 'C:\\Apps\\Example.exe');
  assert.equal(Object.hasOwn(items[0], 'snapshot'), false);
  assert.match(warnings.join(' '), /HKLM Run \(Registry32\): access denied/);
});

test('unknown exact IDs cannot mutate a neighboring entry', async (t) => {
  const { manager, state, journal } = fixture(t);
  await assert.rejects(manager.setEnabled(`${state.items[0].id}*`, true), /encontr/i);
  assert.equal(state.writes, 0);
  assert.equal(state.items[0].enabled, false);
  assert.deepEqual(journal.list(), []);
});
