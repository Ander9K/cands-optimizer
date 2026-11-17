import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { StateManager, getCatalog } from '../src/engine/state.js';
import { PROFILES } from '../src/engine/profiles.js';
test('remaining optimizerDuck settings are distinct, reversible manual choices', () => {
  const catalog = getCatalog();
  const ids = [
    'desk_icon_this_pc', 'desk_icon_recycle_bin', 'desk_icon_user_files', 'desk_icon_network',
    'desk_icon_control_panel', 'desk_hide_icons', 'desk_hide_shortcut_arrows',
    'taskbar_group_always', 'taskbar_group_when_full', 'taskbar_group_never',
    'taskbar_last_active_click', 'explorer_snap_flyout', 'explorer_item_checkboxes', 'explorer_no_shake',
    'gpu_dlss_indicator_off', 'gpu_dlss_indicator_debug', 'gpu_dlss_indicator_all',
    'sys_smart_name_resolution', 'sys_developer_mode', 'sys_allow_trusted_apps', 'sys_battery_percentage'
  ];
  const byId = new Map(catalog.map((tweak) => [tweak.id, tweak]));
  for (const id of ids) {
    const tweak = byId.get(id);
    assert.ok(tweak, `Missing distinct setting: ${id}`);
    assert.equal(tweak.manual, true, `${id} must remain individually controlled`);
    assert.ok(Array.isArray(tweak.apply) && tweak.apply.length, `${id} must define an apply operation`);
    assert.ok(Array.isArray(tweak.revert) && tweak.revert.length, `${id} must define a revert operation`);
  }
  const grouped = (group) => ids.map((id) => byId.get(id)).filter((tweak) => tweak.choiceGroup === group);
  assert.deepEqual(grouped('taskbar-grouping').map((tweak) => tweak.choiceValue), ['always', 'when-full', 'never']);
  assert.deepEqual(grouped('dlss-indicator').map((tweak) => tweak.choiceValue), ['off', 'debug', 'all']);
  const oneClickIds = new Set(Object.values(PROFILES).flatMap((profile) => profile.tweaks));
  for (const id of ids) assert.equal(oneClickIds.has(id), false, `${id} must not be bundled in a 1-click mode`);
  assert.equal(byId.get('sys_developer_mode').requiresConfirmation, true);
  assert.equal(byId.get('sys_allow_trusted_apps').requiresConfirmation, true);
});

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

  test('getCatalog returns all 250 tweaks across all categories', () => {
    const catalog = getCatalog();
    assert.strictEqual(catalog.length, 250, 'Expected 250 tweaks in the catalog');
    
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
