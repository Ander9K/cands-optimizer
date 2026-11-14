import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { StateManager } from '../src/engine/state.js';
import { Executor } from '../src/engine/executor.js';

describe('Executor Engine', () => {
  let tempDir;
  let stateFilePath;
  let stateManager;
  let mockBackend;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-exec-test-'));
    stateFilePath = path.join(tempDir, 'state.json');
    stateManager = new StateManager(stateFilePath);

    // In-memory mock registry and service backend for test isolation
    mockBackend = {
      registry: {
        'HKCU\\Control Panel\\Desktop': {
          'MenuShowDelay': '400'
        },
        'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile': {
          'NetworkThrottlingIndex': 10
        }
      },
      services: {
        'DiagTrack': 'Automatic'
      },
      bcd: {},
      ifaceSettings: {},
      executedCommands: []
    };
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('applies registry tweak in mock backend and records previous state', async () => {
    const executor = new Executor(stateManager, { backend: mockBackend });
    const result = await executor.applyTweak('sys_menu_delay');

    assert.strictEqual(result.success, true);
    assert.strictEqual(mockBackend.registry['HKCU\\Control Panel\\Desktop']['MenuShowDelay'], '0');
    assert.strictEqual(stateManager.isTweakApplied('sys_menu_delay'), true);
    
    // Check that original state was backed up
    const original = stateManager.getOriginal('sys_menu_delay');
    assert.ok(Array.isArray(original) && original.length > 0);
    assert.strictEqual(original[0].value, '400');
    assert.strictEqual(original[0].exists, true);
  });

  test('deletes newly created registry keys on revert if they did not exist before', async () => {
    const executor = new Executor(stateManager, { backend: mockBackend });
    // Apply tweak whose key does not exist yet in mockBackend
    const result = await executor.applyTweak('sys_no_wer');
    assert.strictEqual(result.success, true);
    assert.strictEqual(stateManager.isTweakApplied('sys_no_wer'), true);
    assert.ok(mockBackend.registry['HKLM\\SOFTWARE\\Microsoft\\Windows\\Windows Error Reporting']?.['Disabled'] !== undefined);

    // Revert tweak: key must be deleted completely, not set to null or left behind
    await executor.revertTweak('sys_no_wer');
    assert.strictEqual(stateManager.isTweakApplied('sys_no_wer'), false);
    assert.strictEqual(mockBackend.registry['HKLM\\SOFTWARE\\Microsoft\\Windows\\Windows Error Reporting']?.['Disabled'], undefined);
  });

  test('reverts registry tweak in mock backend back to original value', async () => {
    const executor = new Executor(stateManager, { backend: mockBackend });
    await executor.applyTweak('sys_menu_delay');
    assert.strictEqual(mockBackend.registry['HKCU\\Control Panel\\Desktop']['MenuShowDelay'], '0');

    const revertResult = await executor.revertTweak('sys_menu_delay');
    assert.strictEqual(revertResult.success, true);
    assert.strictEqual(mockBackend.registry['HKCU\\Control Panel\\Desktop']['MenuShowDelay'], '400');
    assert.strictEqual(stateManager.isTweakApplied('sys_menu_delay'), false);
  });

  test('handles reg_set_iface and reg_del_iface actions', async () => {
    const executor = new Executor(stateManager, { backend: mockBackend });
    const result = await executor.applyTweak('lat_nagle');
    assert.strictEqual(result.success, true);
    assert.strictEqual(mockBackend.ifaceSettings['TCPNoDelay'], 1);

    await executor.revertTweak('lat_nagle');
    assert.strictEqual(mockBackend.ifaceSettings['TCPNoDelay'], undefined);
  });

  test('handles dx_token_apply and dx_token_revert', async () => {
    const executor = new Executor(stateManager, { backend: mockBackend });
    const result = await executor.applyTweak('perf_windowed_opt');
    assert.strictEqual(result.success, true);
    
    const settings = mockBackend.registry['HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreference']?.['DirectXUserGlobalSettings'] || '';
    assert.ok(settings.includes('SwapEffectUpgradeEnable=1;'));

    await executor.revertTweak('perf_windowed_opt');
    const settingsAfter = mockBackend.registry['HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreference']?.['DirectXUserGlobalSettings'] || '';
    assert.ok(!settingsAfter.includes('SwapEffectUpgradeEnable=1;'));
  });

  test('handles bcd_apply and bcd_revert for dynamic tick', async () => {
    const executor = new Executor(stateManager, { backend: mockBackend });
    const result = await executor.applyTweak('k_dynamic_tick');
    assert.strictEqual(result.success, true);
    assert.strictEqual(mockBackend.bcd['disabledynamictick'], 'yes');

    await executor.revertTweak('k_dynamic_tick');
    assert.strictEqual(mockBackend.bcd['disabledynamictick'], undefined);
  });

  test('propagates failure when execution fails and does not mark applied', async () => {
    // Failing executor backend
    const failingBackend = {
      ...mockBackend,
      setRegistry: () => false
    };
    const executor = new Executor(stateManager, { backend: failingBackend });
    const result = await executor.applyTweak('sys_menu_delay');
    assert.strictEqual(result.success, false);
    assert.strictEqual(stateManager.isTweakApplied('sys_menu_delay'), false);
  });
});
