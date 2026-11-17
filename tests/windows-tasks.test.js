import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ScheduledTaskManager } from '../src/engine/windows-tasks.js';
import { WindowsToolJournal } from '../src/engine/windows-tool-journal.js';

const task = (id, extra = {}) => ({ id, name: id.split('\\').at(-1), folder: '\\Vendor', enabled: true, state: 'Ready', author: 'Vendor', description: 'Scheduled maintenance', actions: ['tool.exe'], triggers: ['Logon'], startup: true, ...extra });
function setup(t, entries = [task('\\Vendor\\Task'), task('\\Other\\Task')]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cands-tasks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'journal.json');
  const journal = new WindowsToolJournal(file);
  const model = new Map(entries.map((item) => [item.id, structuredClone(item)]));
  const control = { fail: null, beforeWrite: null };
  const run = async (name, request) => {
    assert.equal(name, 'tasks');
    const item = model.get(request.id);
    if (request.operation === 'list') return { items: [...model.values()].map((value) => structuredClone(value)), warnings: [] };
    if (request.operation === 'get') return { item: item ? structuredClone(item) : null, snapshot: item ? { id: item.id, enabled: item.enabled, xml: `<Task>${item.id}</Task>`, principal: { logonType: item.needsCredentials ? 1 : 3, userId: 'test-user', runLevel: 0 }, securityDescriptor: 'D:original', needsCredentials: !!item.needsCredentials } : null };
    control.beforeWrite?.(request);
    if (control.fail === request.operation) throw new Error('native access denied');
    if (request.operation === 'setEnabled') item.enabled = request.enabled;
    else if (request.operation === 'delete') model.delete(request.id);
    else if (request.operation === 'restore') {
      assert.equal(model.has(request.id), false);
      model.set(request.id, task(request.id, { enabled: request.snapshot.enabled }));
    } else if (request.operation === 'run') item.state = 'Running';
    else if (request.operation === 'stop') item.state = 'Ready';
    else assert.fail(`Unexpected operation ${request.operation}`);
    return { success: true };
  };
  return { manager: new ScheduledTaskManager({ run, journal }), journal, model, control, file, run };
}

test('full task paths toggle only one same-named task and preserve the original across toggles and restart', async (t) => {
  const s = setup(t);
  s.control.beforeWrite = () => {
    const saved = new WindowsToolJournal(s.file).list('task')[0];
    assert.equal(saved.status, 'pending');
    assert.equal(saved.snapshot.enabled, true);
  };
  assert.equal((await s.manager.setEnabled('\\Vendor\\Task', false)).success, true);
  assert.equal(s.model.get('\\Other\\Task').enabled, true);
  assert.equal((await s.manager.setEnabled('\\Vendor\\Task', true)).success, true);
  assert.equal((await s.manager.setEnabled('\\Vendor\\Task', false)).success, true);
  s.control.beforeWrite = null;
  const restarted = new ScheduledTaskManager({ run: s.run, journal: new WindowsToolJournal(s.file) });
  assert.equal((await restarted.restore('\\Vendor\\Task')).success, true);
  assert.equal(s.model.get('\\Vendor\\Task').enabled, true);
  assert.deepEqual(new WindowsToolJournal(s.file).list('task'), []);
});

test('native failure retains pending original and blocks overwriting it until recovery', async (t) => {
  const s = setup(t);
  s.control.fail = 'setEnabled';
  const result = await s.manager.setEnabled('\\Vendor\\Task', false);
  assert.equal(result.success, false);
  assert.equal(result.restoreRequired, true);
  assert.equal((await s.manager.list()).items.find((i) => i.id === '\\Vendor\\Task').pending, true);
  await assert.rejects(s.manager.setEnabled('\\Vendor\\Task', true), /recover|restaur/i);
  s.control.fail = null;
  assert.equal((await s.manager.restore('\\Vendor\\Task')).success, true);
  assert.equal(s.journal.list('task').length, 0);
});

test('delete persists XML, principal and security before removal and keeps missing recovery visible', async (t) => {
  const s = setup(t);
  s.control.beforeWrite = () => {
    const saved = new WindowsToolJournal(s.file).list('task')[0];
    assert.equal(saved.snapshot.xml, '<Task>\\Vendor\\Task</Task>');
    assert.equal(saved.snapshot.securityDescriptor, 'D:original');
    assert.equal(saved.snapshot.principal.userId, 'test-user');
    assert.equal(saved.status, 'pending');
  };
  assert.equal((await s.manager.deleteTask('\\Vendor\\Task')).success, true);
  const missing = (await s.manager.list()).items.find((i) => i.id === '\\Vendor\\Task');
  assert.equal(missing.missing, true);
  assert.equal(missing.canRestore, true);
  assert.equal((await s.manager.exportTask(missing.id)).xml, '<Task>\\Vendor\\Task</Task>');
  s.control.beforeWrite = null;
  assert.equal((await s.manager.restore(missing.id)).success, true);
  assert.equal(s.model.get(missing.id).enabled, true);
});

test('password task deletion reports unrecoverable credentials without pretending XML restores them', async (t) => {
  const s = setup(t, [task('\\Vendor\\Secret', { needsCredentials: true })]);
  const result = await s.manager.deleteTask('\\Vendor\\Secret');
  assert.equal(result.success, true);
  assert.equal(result.needsCredentials, true);
  assert.equal(result.canRestore, false);
  const row = (await s.manager.list()).items[0];
  assert.equal(row.canRestore, false);
  assert.equal(row.needsCredentials, true);
  const restore = await s.manager.restore(row.id);
  assert.equal(restore.success, false);
  assert.equal(restore.needsCredentials, true);
  assert.match(restore.error, /credential|contrase/i);
  assert.equal(s.model.has(row.id), false);
  assert.equal(s.journal.list('task').length, 1);
});

test('run and stop change native state without adding undo, and invalid or nonexact IDs cannot mutate', async (t) => {
  const s = setup(t);
  assert.equal((await s.manager.runTask('\\Vendor\\Task')).success, true);
  assert.equal((await s.manager.details('\\Vendor\\Task')).item.state, 'Running');
  assert.equal((await s.manager.stopTask('\\Vendor\\Task')).success, true);
  assert.equal(s.model.get('\\Vendor\\Task').state, 'Ready');
  assert.deepEqual(s.journal.list(), []);
  for (const id of ['Task', '\\Vendor\\*', '\\Vendor\\..\\Task', '\\vendor\\Task']) {
    await assert.rejects(s.manager.deleteTask(id));
  }
  assert.equal(s.model.size, 2);
});

test('missing pending task survives restart and failed recreation keeps its backup', async (t) => {
  const s = setup(t);
  s.control.fail = 'delete';
  assert.equal((await s.manager.deleteTask('\\Vendor\\Task')).success, false);
  s.model.delete('\\Vendor\\Task');
  s.control.fail = 'restore';
  const restarted = new ScheduledTaskManager({ run: s.run, journal: new WindowsToolJournal(s.file) });
  const row = (await restarted.list()).items.find((i) => i.id === '\\Vendor\\Task');
  assert.equal(row.pending, true);
  assert.equal(row.missing, true);
  assert.equal((await restarted.restore(row.id)).success, false);
  assert.equal(new WindowsToolJournal(s.file).get('task', row.id).snapshot.enabled, true);
});

test('journal persistence failure prevents native changes and inventory failures remain visible', async (t) => {
  const s = setup(t);
  s.journal.put = () => { throw new Error('disk full'); };
  await assert.rejects(s.manager.deleteTask('\\Vendor\\Task'), /disk full/);
  assert.equal(s.model.has('\\Vendor\\Task'), true);
  const unavailable = new ScheduledTaskManager({ run: async () => { throw new Error('scheduler unavailable'); }, journal: s.journal });
  await assert.rejects(unavailable.list(), /scheduler unavailable/);
});

test('deleting after a toggle restores the pre-toggle enabled state rather than deletion-time state', async (t) => {
  const s = setup(t, [task('\\Vendor\\Task', { enabled: false })]);
  assert.equal((await s.manager.setEnabled('\\Vendor\\Task', true)).success, true);
  assert.equal((await s.manager.deleteTask('\\Vendor\\Task')).success, true);
  assert.equal((await s.manager.restore('\\Vendor\\Task')).success, true);
  assert.equal(s.model.get('\\Vendor\\Task').enabled, false);
  assert.deepEqual(s.journal.list('task'), []);
});

test('credential principals can restore an enabled toggle without re-registering or requiring a password', async (t) => {
  const s = setup(t, [task('\\Vendor\\Secret', { needsCredentials: true })]);
  assert.equal((await s.manager.setEnabled('\\Vendor\\Secret', false)).success, true);
  assert.equal((await s.manager.restore('\\Vendor\\Secret')).success, true);
  assert.equal(s.model.get('\\Vendor\\Secret').enabled, true);
  assert.equal(s.model.get('\\Vendor\\Secret').needsCredentials, true);
});

test('unconfirmed native writes retain recovery rather than claiming success', async (t) => {
  const s = setup(t);
  const manager = new ScheduledTaskManager({
    journal: s.journal,
    run: (name, request) => request.operation === 'setEnabled' ? Promise.resolve({ success: false, error: 'Not confirmed' }) : s.run(name, request)
  });
  const result = await manager.setEnabled('\\Vendor\\Task', false);
  assert.equal(result.success, false);
  assert.equal(result.restoreRequired, true);
  assert.equal(s.journal.get('task', '\\Vendor\\Task').status, 'pending');
  assert.equal(s.model.get('\\Vendor\\Task').enabled, true);
});

test('an ambiguous recreation failure never discards the backup or overwrites a task now at the same path', async (t) => {
  const s = setup(t);
  await s.manager.deleteTask('\\Vendor\\Task');
  const manager = new ScheduledTaskManager({
    journal: s.journal,
    run: async (name, request) => {
      const result = await s.run(name, request);
      if (request.operation === 'restore') throw new Error('Connection lost after registration');
      return result;
    }
  });
  assert.equal((await manager.restore('\\Vendor\\Task')).success, false);
  s.model.get('\\Vendor\\Task').description = 'Concurrent task';
  assert.equal((await manager.restore('\\Vendor\\Task')).success, false);
  assert.equal(s.model.get('\\Vendor\\Task').description, 'Concurrent task');
  assert.equal(s.journal.get('task', '\\Vendor\\Task').status, 'pending');
});
