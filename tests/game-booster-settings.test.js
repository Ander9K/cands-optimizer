import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GameBooster } from '../src/engine/game-booster.js';
import { StateManager } from '../src/engine/state.js';

function setup(opts = {}, processes) {
  const api = {
    runningProcesses: processes || [
      { pid: 101, name: 'RobloxPlayerBeta.exe', priority: 'Normal' },
      { pid: 202, name: 'chrome.exe', priority: 'Normal' }
    ],
    timerResolution: 1.0,
    setPriority(pid, p) { const x = this.runningProcesses.find((q) => q.pid === pid); if (x) x.priority = p; },
    setAffinity() {},
    setTimer(r) { this.timerResolution = r; },
    trimWorkingSet() {}
  };
  return { api, booster: new GameBooster({ processApi: api, ...opts }) };
}

describe('GameBooster settings', () => {
  test('reports detected games and whether each one is optimized', async () => {
    const { booster } = setup();
    const r = await booster.scanAndOptimize();
    assert.deepEqual(r.detected.map((d) => [d.name, d.optimized, d.profiled]), [['RobloxPlayerBeta.exe', true, false]]);
  });

  test('with autoOptimizeKnown off, known games are detected but left alone', async () => {
    const { api, booster } = setup({ autoOptimizeKnown: false });
    const r = await booster.scanAndOptimize();
    assert.equal(r.detected[0].optimized, false);
    assert.equal(r.activeGames.length, 0);
    assert.equal(api.runningProcesses[0].priority, 'Normal');
    assert.equal(api.timerResolution, 1.0);
  });

  test('a game with a profile is always optimized, even with autoOptimizeKnown off', async () => {
    const { api, booster } = setup({ autoOptimizeKnown: false, customGames: ['chrome.exe'] });
    const r = await booster.scanAndOptimize();
    assert.equal(r.detected.find((d) => d.name === 'chrome.exe').profiled, true);
    assert.equal(api.runningProcesses[1].priority, 'High');
    assert.equal(api.runningProcesses[0].priority, 'Normal');
  });

  test('with timerBoost off the game is boosted but the system timer is untouched', async () => {
    const { api, booster } = setup({ timerBoost: false });
    const r = await booster.scanAndOptimize();
    assert.equal(r.activeGames.length, 1);
    assert.equal(api.timerResolution, 1.0);
    assert.equal(r.timerResolution, 1.0);
  });

  test('turning the timer setting off while a game is boosted releases the timer', async () => {
    const { api, booster } = setup();
    await booster.scanAndOptimize();
    assert.equal(api.timerResolution, 0.5);
    booster.configure({ timerBoost: false });
    await booster.scanAndOptimize();
    assert.equal(api.timerResolution, 1.0);
  });

  test('setEnabled(false) stops optimizing, releases the timer and still detects', async () => {
    const { api, booster } = setup();
    await booster.scanAndOptimize();
    assert.equal(api.timerResolution, 0.5);
    booster.setEnabled(false);
    assert.equal(api.timerResolution, 1.0);
    const r = await booster.scanAndOptimize();
    assert.equal(r.activeGames.length, 0);
    assert.equal(r.detected.length, 1);
    assert.equal(r.detected[0].optimized, false);
  });

  test('addGame de-duplicates case-insensitively and removeGame removes the profile', () => {
    const { booster } = setup();
    assert.equal(booster.addGame('MiJuego.exe'), true);
    assert.equal(booster.addGame('mijuego.EXE'), false);
    assert.deepEqual(booster.getCustomGames(), ['MiJuego.exe']);
    assert.equal(booster.removeGame('MIJUEGO.exe'), true);
    assert.deepEqual(booster.getCustomGames(), []);
    assert.equal(booster.removeGame('nope.exe'), false);
  });
});

describe('StateManager settings and custom games', () => {
  const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nova-set-')), 'state.json');

  test('has sensible defaults', () => {
    const s = new StateManager(tmp()).getSettings();
    assert.deepEqual(s, { autoDetect: true, autoOptimizeKnown: true, timerBoost: true });
  });

  test('settings persist across reloads and merge with defaults', () => {
    const file = tmp();
    new StateManager(file).updateSettings({ timerBoost: false });
    const s = new StateManager(file).getSettings();
    assert.equal(s.timerBoost, false);
    assert.equal(s.autoDetect, true);
  });

  test('custom games persist, de-duplicate and can be removed', () => {
    const file = tmp();
    const a = new StateManager(file);
    assert.equal(a.addCustomGame('MiJuego.exe'), true);
    assert.equal(a.addCustomGame('mijuego.exe'), false);
    assert.deepEqual(new StateManager(file).getCustomGames(), ['MiJuego.exe']);
    assert.equal(a.removeCustomGame('MIJUEGO.EXE'), true);
    assert.deepEqual(new StateManager(file).getCustomGames(), []);
  });
});
