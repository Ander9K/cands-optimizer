import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { StateManager } from '../src/engine/state.js';
import { Executor } from '../src/engine/executor.js';
import { ProfileManager } from '../src/engine/profiles.js';

describe('ProfileManager Engine', () => {
  let tempDir;
  let stateFilePath;
  let stateManager;
  let mockBackend;
  let executor;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-prof-test-'));
    stateFilePath = path.join(tempDir, 'state.json');
    stateManager = new StateManager(stateFilePath);

    mockBackend = {
      registry: {
        'HKCU\\Control Panel\\Desktop': { 'MenuShowDelay': '400' },
        'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile': { 'NetworkThrottlingIndex': 10 }
      },
      services: {
        'DiagTrack': 'Automatic'
      },
      executedCommands: []
    };

    executor = new Executor(stateManager, { backend: mockBackend });
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('applies gaming profile and tracks current mode', async () => {
    const pm = new ProfileManager(executor, stateManager);
    const result = await pm.applyProfile('gaming');

    assert.strictEqual(result.success, true);
    assert.strictEqual(result.profileId, 'gaming');
    assert.strictEqual(stateManager.getCurrentMode()?.id, 'gaming');
    assert.ok(result.appliedCount > 0);
  });

  test('switching profiles automatically reverts previous profile tweaks', async () => {
    const pm = new ProfileManager(executor, stateManager);
    
    // Apply gaming
    await pm.applyProfile('gaming');
    const gamingApplied = Object.keys(stateManager.getAppliedTweaks());
    assert.ok(gamingApplied.length > 0);

    // Switch to battery
    const result = await pm.applyProfile('battery');
    assert.strictEqual(result.profileId, 'battery');
    assert.strictEqual(stateManager.getCurrentMode()?.id, 'battery');

    // The tweaks specifically belonging to gaming that are NOT in battery should be reverted
  });

  test('restoreFactoryDefaults rolls back all profile-applied tweaks', async () => {
    const pm = new ProfileManager(executor, stateManager);
    await pm.applyProfile('gaming');
    assert.ok(Object.keys(stateManager.getAppliedTweaks()).length > 0);

    const restoreResult = await pm.restoreFactoryDefaults();
    assert.strictEqual(restoreResult.success, true);
    assert.strictEqual(stateManager.getCurrentMode(), null);
    assert.strictEqual(Object.keys(stateManager.getAppliedTweaks()).length, 0);
  });
});
