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
    
    // Check that original value 400 was backed up
    const original = stateManager.getOriginal('sys_menu_delay');
    assert.ok(original);
    assert.strictEqual(original.value, '400');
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

  test('verifies tweak status (checkTweak) against backend', async () => {
    const executor = new Executor(stateManager, { backend: mockBackend });
    
    // Initially false (value is 400, expected 0)
    let isApplied = await executor.checkTweak('sys_menu_delay');
    assert.strictEqual(isApplied, false);

    await executor.applyTweak('sys_menu_delay');
    isApplied = await executor.checkTweak('sys_menu_delay');
    assert.strictEqual(isApplied, true);
  });

  test('handles service tweak in mock backend', async () => {
    const executor = new Executor(stateManager, { backend: mockBackend });
    const result = await executor.applyTweak('svc_DiagTrack');
    assert.strictEqual(result.success, true);
    assert.strictEqual(mockBackend.services['DiagTrack'], 'Disabled');

    await executor.revertTweak('svc_DiagTrack');
    assert.strictEqual(mockBackend.services['DiagTrack'], 'Automatic');
  });
});
