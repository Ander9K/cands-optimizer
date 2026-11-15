import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { isElevated } from '../src/engine/system.js';

describe('isElevated', () => {
  test('true when the privileged probe succeeds', async () => {
    const calls = [];
    const run = async (cmd, args) => { calls.push([cmd, ...args]); };
    assert.equal(await isElevated({ platform: 'win32', run, drive: 'D:' }), true);
    assert.deepEqual(calls, [['fsutil', 'dirty', 'query', 'D:']]);
  });

  test('false when Windows denies the probe (not administrator)', async () => {
    const run = async () => { throw new Error('Acceso denegado'); };
    assert.equal(await isElevated({ platform: 'win32', run }), false);
  });

  test('false on other platforms without running anything', async () => {
    let ran = false;
    const run = async () => { ran = true; };
    assert.equal(await isElevated({ platform: 'linux', run }), false);
    assert.equal(ran, false);
  });
});
