import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WindowsNetworkSettings } from '../src/engine/network-settings.js';
import { StateManager } from '../src/engine/state.js';
import { Executor } from '../src/engine/executor.js';
import { ProfileManager } from '../src/engine/profiles.js';

const scheme = '12345678-1234-1234-1234-123456789abc';
const subgroup = '19cbb8fa-5279-450e-9fac-8a3d5fedd0c1';
const setting = '12bbebe6-58d6-4636-95bb-3217ef867c1a';

function fixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'network-settings-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const state = new StateManager(path.join(dir, 'state.json'));
  const backend = { registry: {}, services: {}, executedCommands: [], tcpSettings: { rss: 'disabled', autotuninglevel: 'restricted' }, acSettings: { [`${subgroup}_${setting}`]: 2 }, ...options };
  return { state, backend, executor: new Executor(state, { backend }) };
}

for (const [id, key, target] of [['lat_tcp_rss', 'rss', 'enabled'], ['lat_tcp_autotune', 'autotuninglevel', 'normal']]) {
  test(`${id} restores the real previous value after a reload`, async (t) => {
    const { state, backend, executor } = fixture(t);
    const before = backend.tcpSettings[key];
    assert.equal((await executor.applyTweak(id)).success, true);
    assert.equal(backend.tcpSettings[key], target);
    assert.equal(await executor.checkTweak(id), true);
    await executor.applyTweak(id); // repeated apply must not overwrite the original
    const reloaded = new StateManager(state.filePath);
    assert.equal((await new Executor(reloaded, { backend }).revertTweak(id)).success, true);
    assert.equal(backend.tcpSettings[key], before);
    assert.equal(reloaded.isTweakApplied(id), false);
  });
}

test('Wi-Fi undo restores the previous AC power value instead of dropping it', async (t) => {
  const { backend, executor } = fixture(t);
  await executor.applyTweak('cpu_wifi_max_ac');
  assert.equal(backend.acSettings[`${subgroup}_${setting}`], 0);
  await executor.revertTweak('cpu_wifi_max_ac');
  assert.equal(backend.acSettings[`${subgroup}_${setting}`], 2);
});

test('failed restore keeps its backup and applied marker for retry', async (t) => {
  const { state, executor, backend } = fixture(t);
  await executor.applyTweak('sys_no_net_throttle');
  // A denied registry write must not be reported as a successful undo.
  backend.setRegistry = () => false;
  const original = state.getOriginal('sys_no_net_throttle');
  original[0].exists = true;
  original[0].value = 10;
  const r = await executor.revertTweak('sys_no_net_throttle');
  assert.equal(r.success, false);
  assert.equal(state.isTweakApplied('sys_no_net_throttle'), true);
  assert.ok(state.getOriginal('sys_no_net_throttle'));
});

test('old TCP entries without a backup cannot pretend to restore the previous setting', async (t) => {
  const { state, executor } = fixture(t);
  state.recordTweakApplied('lat_tcp_rss', { status: 'ok' }, []);
  const r = await executor.revertTweak('lat_tcp_rss');
  assert.equal(r.success, false);
  assert.match(r.error, /anterior|copia/i);
  assert.equal(state.isTweakApplied('lat_tcp_rss'), true);
});

test('native command failures propagate instead of returning success', () => {
  const settings = new WindowsNetworkSettings({ run: () => ({ status: 1, stdout: '', stderr: 'Access denied' }) });
  assert.throws(() => settings.writeTcp('rss', 'enabled'), /Access denied/);
});

test('unknown TCP keys and injected values never reach a native command', () => {
  let called = false;
  const settings = new WindowsNetworkSettings({ run: () => { called = true; return { status: 0, stdout: '' }; } });
  assert.throws(() => settings.writeTcp('rss', 'enabled; whoami'));
  assert.throws(() => settings.writeTcp('arbitrary', 'enabled'));
  assert.equal(called, false);
});

test('TCP reads handle enum names without parsing localized display labels', () => {
  const settings = new WindowsNetworkSettings({ run: () => ({ status: 0, stdout: 'HighlyRestricted\r\n' }) });
  assert.equal(settings.readTcp('autotuninglevel'), 'highlyrestricted');
});

test('unreadable TCP state is rejected, not replaced with an assumed default', () => {
  const settings = new WindowsNetworkSettings({ run: () => ({ status: 0, stdout: '' }) });
  assert.throws(() => settings.readTcp('rss'), /leer|valor/i);
});

test('AC snapshot reads the plan GUID and AC index independently of Windows language', () => {
  const settings = new WindowsNetworkSettings({ run: (_cmd, args) => ({ status: 0, stdout: args[0] === '/getactivescheme'
    ? `GUID de plan: ${scheme} (Plan personalizado)`
    : 'Valores posibles: 0x00000003\r\nIndice actual CA: 0x00000002\r\nIndice actual CC: 0x00000001\r\n' }) });
  assert.deepEqual(settings.readAc(subgroup, setting), { scheme, value: 2 });
});

test('Wi-Fi restoration updates the saved plan without switching away from the users new plan', () => {
  const calls = [];
  const settings = new WindowsNetworkSettings({ run: (_cmd, args) => {
    calls.push(args);
    return { status: 0, stdout: args[0] === '/getactivescheme' ? 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' : '' };
  } });
  settings.writeAc(subgroup, setting, 2, scheme);
  assert.ok(calls.some((a) => a[0] === '/setacvalueindex' && a[1] === scheme && a.at(-1) === '2'));
  assert.ok(!calls.some((a) => a[0] === '/setactive'));
});

for (const rollbackFails of [false, true]) {
  test(`partial Wi-Fi failure ${rollbackFails ? 'preserves a durable recovery record' : 'rolls back to the original value'}`, async (t) => {
    const { state } = fixture(t);
    let value = 2;
    let denyRestore = rollbackFails;
    const adapter = {
      readAc: () => ({ scheme, value }),
      writeAc: (_group, _setting, next, savedScheme) => {
        assert.equal(savedScheme, scheme, 'apply and rollback must target the captured plan');
        assert.equal(new StateManager(state.filePath).getOriginal('cpu_wifi_max_ac')[0].value, 2, 'backup is on disk before any write');
        if (next === 0) { value = 0; throw new Error('setactive failed after setacvalueindex'); }
        if (denyRestore) throw new Error('restore denied');
        value = next;
        return true;
      }
    };
    const executor = new Executor(state, { networkSettings: adapter });
    const result = await executor.applyTweak('cpu_wifi_max_ac');
    assert.equal(result.success, false);
    if (rollbackFails) {
      assert.equal(value, 0);
      assert.equal(result.restoreRequired, true);
      assert.equal(new StateManager(state.filePath).getOriginal('cpu_wifi_max_ac')[0].value, 2);
      assert.equal((await executor.applyTweak('cpu_wifi_max_ac')).success, false, 'retry must not overwrite the saved original');
      denyRestore = false;
      assert.equal((await executor.revertTweak('cpu_wifi_max_ac')).success, true);
    }
    assert.equal(value, 2);
    assert.equal(state.isTweakApplied('cpu_wifi_max_ac'), false);
  });
}

test('unwritable snapshot prevents a native network mutation', async (t) => {
  const { state } = fixture(t);
  let wrote = false;
  state._save = () => { throw new Error('disk full'); };
  const executor = new Executor(state, { networkSettings: {
    readTcp: () => 'disabled', writeTcp: () => { wrote = true; return true; }
  } });
  assert.equal((await executor.applyTweak('lat_tcp_rss')).success, false);
  assert.equal(wrote, false);
  assert.equal(state.isTweakApplied('lat_tcp_rss'), false);
});

test('full restore reports refused legacy entries and counts only successful restores', async (t) => {
  const { state, executor } = fixture(t);
  state.recordTweakApplied('lat_tcp_rss', { status: 'ok' }, []);
  await executor.applyTweak('sys_menu_delay');
  const result = await new ProfileManager(executor, state).restoreFactoryDefaults();
  assert.equal(result.success, false);
  assert.equal(result.revertedCount, 1);
  assert.deepEqual(result.failed.map((f) => f.tweakId), ['lat_tcp_rss']);
  assert.equal(state.isTweakApplied('lat_tcp_rss'), true);
});

test('profile application does not count refused network changes as applied', async (t) => {
  const { state, backend } = fixture(t);
  const executor = new Executor(state, { backend, networkSettings: {
    readTcp: () => { throw new Error('unreadable'); }, writeTcp: () => true
  } });
  const result = await new ProfileManager(executor, state).applyProfile('competitive');
  assert.equal(result.appliedCount, state.getCurrentMode().tweaks.length);
  assert.ok(result.failed.some((f) => f.tweakId === 'lat_tcp_rss'));
  assert.equal(state.isTweakApplied('lat_tcp_rss'), false);
});
