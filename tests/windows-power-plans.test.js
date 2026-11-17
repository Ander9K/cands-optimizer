import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WindowsPowerPlans } from '../src/engine/windows-power-plans.js';
import { WindowsToolJournal } from '../src/engine/windows-tool-journal.js';

const BALANCED = '381b4222-f694-41f0-9685-ff5bb260df2e';
const HIGH_PERFORMANCE = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c';

function fixture(t, { failSet = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'power-plans-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const journal = new WindowsToolJournal(path.join(dir, 'journal.json'));
  const state = {
    items: [
      { guid: BALANCED, name: 'Balanced', active: true },
      { guid: HIGH_PERFORMANCE, name: 'High performance', active: false }
    ],
    calls: [], failSet
  };
  const run = async (script, request) => {
    assert.equal(script, 'power-plans');
    state.calls.push(structuredClone(request));
    if (request.operation === 'list') return { items: structuredClone(state.items), activeGuid: state.items.find((item) => item.active)?.guid || null, warnings: [] };
    if (request.operation === 'activate') {
      assert.equal(journal.get('powerPlan', 'active')?.status, 'pending', 'the recovery record must be durable before switching plans');
      if (state.failSet) throw new Error('Power plan activation denied');
      const target = state.items.find((item) => item.guid === request.guid);
      assert.ok(target, 'native operation must target an installed scheme');
      state.items.forEach((item) => { item.active = item === target; });
      return { success: true, activeGuid: target.guid };
    }
    throw new Error(`Unexpected operation: ${request.operation}`);
  };
  return { manager: new WindowsPowerPlans({ run, journal }), journal, state };
}

test('power plan inventory reports installed plans and active GUID', async (t) => {
  const { manager } = fixture(t);
  const result = await manager.list();
  assert.equal(result.activeGuid, BALANCED);
  assert.deepEqual(result.items.map((item) => item.guid), [BALANCED, HIGH_PERFORMANCE]);
});

test('activation accepts only an installed GUID and persists the original active scheme before switching', async (t) => {
  const { manager, journal, state } = fixture(t);
  const result = await manager.activate(HIGH_PERFORMANCE);
  assert.equal(result.success, true);
  assert.equal(result.activeGuid, HIGH_PERFORMANCE);
  assert.equal(journal.get('powerPlan', 'active').snapshot.guid, BALANCED);
  assert.equal(journal.get('powerPlan', 'active').status, 'applied');
  assert.equal(state.calls.filter((call) => call.operation === 'activate').at(-1).guid, HIGH_PERFORMANCE);
});

test('multiple plan switches keep the original active scheme for restore', async (t) => {
  const { manager, journal } = fixture(t);
  await manager.activate(HIGH_PERFORMANCE);
  await manager.activate(BALANCED);
  assert.equal(journal.get('powerPlan', 'active').snapshot.guid, BALANCED);
});

test('restore reactivates the exact original installed scheme and clears its backup after verification', async (t) => {
  const { manager, journal } = fixture(t);
  await manager.activate(HIGH_PERFORMANCE);
  const result = await manager.restore();
  assert.equal(result.success, true);
  assert.equal(result.activeGuid, BALANCED);
  assert.equal(journal.get('powerPlan', 'active'), null);
});

test('unknown or malformed scheme identifiers cannot invoke native activation', async (t) => {
  const { manager, state } = fixture(t);
  await assert.rejects(() => manager.activate('not-a-guid'), /GUID|plan|scheme/i);
  await assert.rejects(() => manager.activate('00000000-0000-0000-0000-000000000000'), /installed|available|plan/i);
  assert.equal(state.calls.some((call) => call.operation === 'activate'), false);
});

test('failed activation retains pending recovery and blocks subsequent plan writes', async (t) => {
  const { manager, journal, state } = fixture(t, { failSet: true });
  await assert.rejects(() => manager.activate(HIGH_PERFORMANCE), /denied/i);
  assert.equal(journal.get('powerPlan', 'active').status, 'pending');
  state.failSet = false;
  await assert.rejects(() => manager.activate(HIGH_PERFORMANCE), /pendiente|restaur/i);
});

test('power plan inventory failure is visible rather than a fabricated empty plan list', async () => {
  const manager = new WindowsPowerPlans({ run: async () => { throw new Error('powercfg unavailable'); } });
  await assert.rejects(() => manager.list(), /powercfg unavailable/);
});
