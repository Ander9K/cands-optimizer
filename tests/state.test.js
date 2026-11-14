import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { StateManager, getCatalog } from '../src/engine/state.js';

describe('Catalog & State Engine', () => {
  let tempDir;
  let stateFilePath;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-state-test-'));
    stateFilePath = path.join(tempDir, 'state.json');
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('getCatalog returns all 195 tweaks across the 9 primary categories', () => {
    const catalog = getCatalog();
    assert.strictEqual(catalog.length, 195, 'Expected 195 tweaks in the catalog');
    
    const categories = new Set(catalog.map(t => t.sec));
    const expectedCategories = ['sistema', 'rendimiento', 'cpu', 'latencia', 'servicios', 'privacidad', 'registro', 'personalizacion', 'seguridad'];
    for (const cat of expectedCategories) {
      assert.ok(categories.has(cat), `Missing category: ${cat}`);
    }

    const first = catalog[0];
    assert.ok(first.id, 'Tweak must have an id');
    assert.ok(first.title, 'Tweak must have a title');
    assert.ok(Array.isArray(first.apply), 'Tweak must have apply array');
    assert.ok(Array.isArray(first.revert), 'Tweak must have revert array');
  });

  test('StateManager records applied tweak and original state', () => {
    const sm = new StateManager(stateFilePath);
    assert.strictEqual(sm.isTweakApplied('sys_menu_delay'), false);

    const originalState = { hive: 'HKCU', path: 'Control Panel\\Desktop', name: 'MenuShowDelay', value: '400' };
    sm.recordTweakApplied('sys_menu_delay', { status: 'ok', restart: 'session' }, originalState);

    assert.strictEqual(sm.isTweakApplied('sys_menu_delay'), true);
    assert.deepStrictEqual(sm.getOriginal('sys_menu_delay'), originalState);

    // Verify persistence
    const sm2 = new StateManager(stateFilePath);
    assert.strictEqual(sm2.isTweakApplied('sys_menu_delay'), true);
    assert.deepStrictEqual(sm2.getOriginal('sys_menu_delay'), originalState);
  });

  test('StateManager records reverted tweak and clears applied state', () => {
    const sm = new StateManager(stateFilePath);
    sm.recordTweakApplied('sys_no_wer', { status: 'ok' }, { value: 0 });
    assert.strictEqual(sm.isTweakApplied('sys_no_wer'), true);

    sm.recordTweakReverted('sys_no_wer');
    assert.strictEqual(sm.isTweakApplied('sys_no_wer'), false);
    assert.strictEqual(sm.getOriginal('sys_no_wer'), null);
  });
});
