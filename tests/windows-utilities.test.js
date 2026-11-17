import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { windowsSystemDir } from '../src/engine/windows-native.js';
import { launchWindowsUtility, openStorePackage, openWindowsVolume, revealWindowsFile } from '../src/engine/windows-utilities.js';

const explorer = path.join(path.dirname(windowsSystemDir), 'explorer.exe');

test('Settings and Storage shortcuts resolve Explorer from the Windows root', async () => {
  for (const id of ['settings', 'startupSettings', 'storageSettings']) {
    let launched;
    await launchWindowsUtility(id, { start: async (executable, args) => { launched = { executable, args }; } });
    assert.equal(launched.executable, explorer);
  }
});

test('file reveal uses the Windows-root Explorer without running the selected file', async () => {
  let launched;
  await revealWindowsFile('C:\\Users\\test\\app.exe', {
    start: async (executable, args) => { launched = { executable, args }; },
    stat: () => ({ isFile: () => true })
  });
  assert.equal(launched.executable, explorer);
  assert.deepEqual(launched.args, ['/select,', 'C:\\Users\\test\\app.exe']);
});

test('Store links and volume browsing use the Windows-root Explorer', async () => {
  const calls = [];
  const start = async (executable, args) => { calls.push({ executable, args }); };
  await openStorePackage('Contoso.App_1234567890abc', { start });
  await openWindowsVolume('C:\\', { start, stat: () => ({ isDirectory: () => true }) });
  assert.deepEqual(calls.map(({ executable }) => executable), [explorer, explorer]);
  assert.match(calls[0].args[0], /^ms-windows-store:/);
  assert.deepEqual(calls[1].args, ['C:\\']);
});
