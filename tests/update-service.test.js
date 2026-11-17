import { EventEmitter } from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';

let createUpdateService;
try {
  ({ createUpdateService } = await import('../electron/update-service.mjs'));
} catch {
  // Keep the first-run failure at the behavioral assertion until the service exists.
}

test('update service reports safe states and installs only a downloaded release', async () => {
  assert.equal(typeof createUpdateService, 'function', 'packaged updater service must be available');
  if (typeof createUpdateService !== 'function') return;

  const updater = new EventEmitter();
  const published = [];
  const installs = [];
  updater.checkForUpdates = async () => {};
  updater.quitAndInstall = (...args) => installs.push(args);
  const service = createUpdateService({
    updater,
    isPackaged: true,
    publish: (state) => published.push(state)
  });

  assert.equal(await service.install(), false);
  assert.deepEqual(installs, []);
  assert.equal(updater.autoDownload, true);
  assert.equal(updater.autoInstallOnAppQuit, false);

  updater.emit('checking-for-update');
  updater.emit('update-available', { version: '1.0.2', releaseName: 'ignored metadata' });
  updater.emit('download-progress', { percent: 143.5 });
  assert.deepEqual(service.getStatus(), { state: 'downloading', version: '1.0.2', percent: 100 });

  updater.emit('update-downloaded', { version: '1.0.2' });
  assert.deepEqual(service.getStatus(), { state: 'downloaded', version: '1.0.2', percent: 100 });
  assert.equal(await service.install(), true);
  assert.deepEqual(installs, [[false, true]]);
  assert.deepEqual(service.getStatus(), { state: 'installing', version: '1.0.2', percent: 100 });

  updater.emit('error', new Error('private feed details must not leak'));
  assert.deepEqual(service.getStatus(), { state: 'error', version: null, percent: null });
  assert.ok(published.every((state) => !Object.hasOwn(state, 'releaseName') && !Object.hasOwn(state, 'error')));
  service.dispose();
});

test('development builds never check or install updates', async () => {
  assert.equal(typeof createUpdateService, 'function', 'packaged updater service must be available');
  if (typeof createUpdateService !== 'function') return;

  const updater = new EventEmitter();
  let checks = 0;
  let installs = 0;
  updater.checkForUpdates = async () => { checks += 1; };
  updater.quitAndInstall = () => { installs += 1; };
  const service = createUpdateService({ updater, isPackaged: false, publish() {} });

  assert.deepEqual(service.getStatus(), { state: 'disabled', version: null, percent: null });
  await service.check();
  assert.equal(await service.install(), false);
  assert.equal(checks, 0);
  assert.equal(installs, 0);
  service.dispose();
});
