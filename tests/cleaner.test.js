import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { SystemCleaner } from '../src/engine/cleaner.js';

describe('SystemCleaner Engine', () => {
  let tempBase;
  let testTargets;

  beforeEach(() => {
    tempBase = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-clean-test-'));
    
    // Create mock cache directories with test files
    const dirA = path.join(tempBase, 'user_temp');
    const dirB = path.join(tempBase, 'dx_cache');
    fs.mkdirSync(dirA, { recursive: true });
    fs.mkdirSync(dirB, { recursive: true });

    // 1000 bytes in dirA
    fs.writeFileSync(path.join(dirA, 'test1.tmp'), Buffer.alloc(1000));
    // 2500 bytes in dirB
    fs.writeFileSync(path.join(dirB, 'shader.bin'), Buffer.alloc(2500));

    testTargets = [
      { id: 'user_temp', name: 'User Temp', paths: [dirA] },
      { id: 'dx_cache', name: 'DirectX Shader Cache', paths: [dirB] }
    ];
  });

  afterEach(() => {
    fs.rmSync(tempBase, { recursive: true, force: true });
  });

  test('scanTargets calculates accurate sizes for cleaning targets', async () => {
    const cleaner = new SystemCleaner({ customTargets: testTargets });
    const scan = await cleaner.scanTargets();

    assert.strictEqual(scan.length, 2);
    const targetA = scan.find(t => t.id === 'user_temp');
    const targetB = scan.find(t => t.id === 'dx_cache');

    assert.strictEqual(targetA.bytes, 1000);
    assert.strictEqual(targetB.bytes, 2500);
    assert.strictEqual(cleaner.getTotalScannedBytes(scan), 3500);
  });

  test('cleanTargets deletes files and reports freed space', async () => {
    const cleaner = new SystemCleaner({ customTargets: testTargets });
    const result = await cleaner.cleanTargets(['user_temp', 'dx_cache']);

    assert.strictEqual(result.freedBytes, 3500);
    assert.strictEqual(result.items.length, 2);

    // Verify files were actually deleted
    const scanAfter = await cleaner.scanTargets();
    assert.strictEqual(scanAfter.find(t => t.id === 'user_temp').bytes, 0);
    assert.strictEqual(scanAfter.find(t => t.id === 'dx_cache').bytes, 0);
  });

  test('cleanTargets safely handles locked or non-existent files without throwing', async () => {
    const nonExistentTarget = [
      { id: 'ghost_cache', name: 'Ghost Cache', paths: [path.join(tempBase, 'non_existent_folder')] }
    ];
    const cleaner = new SystemCleaner({ customTargets: nonExistentTarget });
    const result = await cleaner.cleanTargets(['ghost_cache']);
    assert.strictEqual(result.freedBytes, 0);
  });
});
