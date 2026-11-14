import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { GameBooster, DEFAULT_GAMES } from '../src/engine/game-booster.js';

describe('GameBooster Engine', () => {
  let mockProcessApi;
  let booster;

  beforeEach(() => {
    mockProcessApi = {
      runningProcesses: [
        { pid: 101, name: 'RobloxPlayerBeta.exe', priority: 'Normal', affinity: 0xFF },
        { pid: 202, name: 'chrome.exe', priority: 'Normal', affinity: 0xFF },
        { pid: 303, name: 'discord.exe', priority: 'Normal', affinity: 0xFF }
      ],
      timerResolution: 1.0,
      trimmedWorkingSets: [],
      setPriority(pid, prio) {
        const p = this.runningProcesses.find(proc => proc.pid === pid);
        if (p) p.priority = prio;
      },
      setAffinity(pid, mask) {
        const p = this.runningProcesses.find(proc => proc.pid === pid);
        if (p) p.affinity = mask;
      },
      setTimer(res) {
        this.timerResolution = res;
      },
      trimWorkingSet(pid) {
        this.trimmedWorkingSets.push(pid);
      }
    };

    booster = new GameBooster({ processApi: mockProcessApi });
  });

  test('DEFAULT_GAMES contains major competitive titles including Roblox, CS2, Valorant', () => {
    assert.ok(DEFAULT_GAMES.includes('RobloxPlayerBeta.exe'));
    assert.ok(DEFAULT_GAMES.includes('cs2.exe'));
    assert.ok(DEFAULT_GAMES.includes('VALORANT-Win64-Shipping.exe'));
    assert.ok(DEFAULT_GAMES.includes('FortniteClient-Win64-Shipping.exe'));
  });

  test('detects running game process and applies boost', async () => {
    const scanResult = await booster.scanAndOptimize();
    assert.strictEqual(scanResult.activeGames.length, 1);
    assert.strictEqual(scanResult.activeGames[0].name, 'RobloxPlayerBeta.exe');

    const boostedProc = mockProcessApi.runningProcesses.find(p => p.name === 'RobloxPlayerBeta.exe');
    assert.strictEqual(boostedProc.priority, 'High');
    assert.strictEqual(mockProcessApi.timerResolution, 0.5);
    assert.ok(mockProcessApi.trimmedWorkingSets.includes(101));
  });

  test('calculates core affinity mask excluding core 0 when configured', () => {
    // 8 logical cores: mask 0b11111110 = 254 (0xFE)
    const mask = booster.calculateAffinityMask(8, { excludeCore0: true });
    assert.strictEqual(mask, 0xFE);
    assert.strictEqual(mask & 1, 0, 'Core 0 must be disabled');
  });

  test('reverts timer and unboosts when game exits', async () => {
    await booster.scanAndOptimize();
    assert.strictEqual(booster.getActiveGameCount(), 1);

    // Simulate game exit
    mockProcessApi.runningProcesses = mockProcessApi.runningProcesses.filter(p => p.name !== 'RobloxPlayerBeta.exe');

    await booster.scanAndOptimize();
    assert.strictEqual(booster.getActiveGameCount(), 0);
    assert.strictEqual(mockProcessApi.timerResolution, 1.0, 'Timer resolution must revert to normal');
  });
});
