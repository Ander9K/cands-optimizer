import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { AimTools, SUPPORTED_GAMES } from '../src/engine/aim-tools.js';

describe('AimTools Sensitivity & Warmup Engine', () => {
  const tools = new AimTools();

  test('SUPPORTED_GAMES includes Valorant, CS2, Apex, Overwatch, and Fortnite', () => {
    assert.ok(SUPPORTED_GAMES.find(g => g.id === 'valorant'));
    assert.ok(SUPPORTED_GAMES.find(g => g.id === 'cs2'));
    assert.ok(SUPPORTED_GAMES.find(g => g.id === 'apex'));
    assert.ok(SUPPORTED_GAMES.find(g => g.id === 'overwatch'));
    assert.ok(SUPPORTED_GAMES.find(g => g.id === 'fortnite'));
  });

  test('calculates correct cm/360 for CS2 at 800 DPI and sens 1.0', () => {
    // cm/360 = (360 * 2.54) / (800 * 1.0 * 0.022) = 914.4 / 17.6 = 51.9545 cm
    const cm360 = tools.calculateCm360('cs2', 1.0, 800);
    assert.strictEqual(Math.round(cm360 * 10) / 10, 52.0);
  });

  test('converts sensitivity accurately between CS2 and Valorant (ratio ~ 3.1818)', () => {
    // CS2 sens 1.0 -> Valorant sens 0.314
    const valSens = tools.convertSensitivity('cs2', 'valorant', 1.0);
    assert.strictEqual(Math.round(valSens * 1000) / 1000, 0.314);

    // Valorant sens 0.314 back to CS2 sens ~ 1.0
    const csSens = tools.convertSensitivity('valorant', 'cs2', 0.3142857);
    assert.strictEqual(Math.round(csSens * 10) / 10, 1.0);
  });

  test('converts sensitivity to Overwatch accurately (ratio ~ 3.333)', () => {
    // CS2 sens 1.0 -> Overwatch sens 3.333
    const owSens = tools.convertSensitivity('cs2', 'overwatch', 1.0);
    assert.strictEqual(Math.round(owSens * 100) / 100, 3.33);
  });
});
