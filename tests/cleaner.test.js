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

  test('optional caches delete only matching root files and retain all other files', async () => {
    const defaults = new SystemCleaner().targets;
    for (const [id, matching, preserved] of [
      ['prefetch', 'APP-123.PF', 'Layout.ini'],
      ['thumbnail_cache', 'thumbcache_96.db', 'iconcache_96.db']
    ]) {
      const root = path.join(tempBase, id);
      fs.mkdirSync(path.join(root, 'nested'), { recursive: true });
      fs.writeFileSync(path.join(root, matching), 'cache');
      fs.writeFileSync(path.join(root, preserved), 'keep');
      fs.writeFileSync(path.join(root, 'nested', matching), 'nested');
      fs.writeFileSync(path.join(root, 'thumbcache_fake.db.bak'), 'keep');
      const definition = defaults.find(target => target.id === id);
      assert.ok(definition, `Missing optional target ${id}`);
      const cleaner = new SystemCleaner({ customTargets: [{ ...definition, paths: [root] }] });
      const [scan] = await cleaner.scanTargets();
      assert.equal(scan.bytes, 5);
      assert.equal(scan.files, 1);
      assert.equal(scan.recommended, false);
      assert.ok(scan.warnings.length > 0);
      const result = await cleaner.cleanTargets([id]);
      assert.equal(result.freedBytes, 5);
      assert.equal(result.deletedFiles, 1);
      assert.equal(fs.existsSync(path.join(root, matching)), false);
      assert.equal(fs.readFileSync(path.join(root, preserved), 'utf8'), 'keep');
      assert.equal(fs.readFileSync(path.join(root, 'nested', matching), 'utf8'), 'nested');
      assert.equal(fs.readFileSync(path.join(root, 'thumbcache_fake.db.bak'), 'utf8'), 'keep');
    }
  });

  test('locked files and inaccessible roots are reported rather than silently successful', async () => {
    const root = testTargets[0].paths[0];
    const fileSystem = Object.create(fs);
    fileSystem.unlinkSync = () => { throw Object.assign(new Error('File locked'), { code: 'EBUSY' }); };
    const cleaner = new SystemCleaner({ customTargets: [testTargets[0]], fs: fileSystem });
    const result = await cleaner.cleanTargets(['user_temp']);
    assert.equal(result.success, false);
    assert.equal(result.partial, true);
    assert.equal(result.freedBytes, 0);
    assert.equal(result.inUseFiles, 1);
    assert.equal(result.skippedFiles, 1);
    assert.match(result.items[0].warnings.join(' '), /EBUSY/);
    assert.equal(fs.readFileSync(path.join(root, 'test1.tmp')).length, 1000);

    fileSystem.readdirSync = () => { throw Object.assign(new Error('Access denied'), { code: 'EACCES' }); };
    const [scan] = await cleaner.scanTargets();
    assert.equal(scan.skippedFiles, 1);
    assert.match(scan.warnings.join(' '), /EACCES/);
    const blocked = await cleaner.cleanTargets(['user_temp']);
    assert.equal(blocked.success, false);
    assert.equal(blocked.skippedFiles, 1);
  });
});
