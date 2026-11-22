import { EventEmitter } from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';

let createUpdateService;
try {
  ({ createUpdateService } = await import('../electron/update-service.mjs'));
} catch {
  // Keep the first-run failure at the behavioral assertion until the service exists.
}

async function waitForTerminalStatus(service) {
  while (true) {
    const status = service.getStatus();
    if (status.state === 'downloaded' || status.state === 'error') return status;
    await new Promise(resolve => setImmediate(resolve));
  }
}
test('update service verifies downloaded releases before allowing installation', async () => {
  assert.equal(typeof createUpdateService, 'function', 'packaged updater service must be available');
  if (typeof createUpdateService !== 'function') return;

  const updater = new EventEmitter();
  const published = [];
  const installs = [];
  const versions = [];
  const installChecks = [];
  const sequence = [];
  const finalDownloads = [];
  updater.checkForUpdates = async () => {};
  updater.quitAndInstall = (...args) => {
    sequence.push('install');
    installs.push(args);
  };
  const signatureVerifier = {
    setExpectedVersion: (version) => versions.push(version),
    verifyCodeSignature: async () => null,
    verifyDownloadedFile: async (version, installerPath) => finalDownloads.push([version, installerPath]),
    verifyBeforeInstall: async (version) => {
      installChecks.push(version);
      sequence.push('verified');
    }
  };
  const service = createUpdateService({
    updater,
    isPackaged: true,
    publish: (state) => published.push(state),
    signatureVerifier
  });

  assert.equal(await service.install(), false);
  assert.deepEqual(installs, []);
  assert.equal(updater.autoDownload, true);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.allowPrerelease, true);
  assert.equal(updater.verifyUpdateCodeSignature, signatureVerifier.verifyCodeSignature);

  updater.emit('checking-for-update');
  updater.emit('update-available', { version: '1.0.2', releaseName: 'ignored metadata' });
  updater.emit('download-progress', { percent: 143.5 });
  assert.deepEqual(service.getStatus(), { state: 'downloading', version: '1.0.2', percent: 100 });
  assert.deepEqual(versions, ['1.0.2']);

  updater.emit('update-downloaded', { version: '1.0.2', downloadedFile: 'Cands-Optimizer-Setup-1.0.2.exe' });
  await waitForTerminalStatus(service);
  assert.deepEqual(finalDownloads, [['1.0.2', 'Cands-Optimizer-Setup-1.0.2.exe']]);
  assert.deepEqual(service.getStatus(), { state: 'downloaded', version: '1.0.2', percent: 100 });
  assert.equal(await service.install(), true);
  assert.deepEqual(installs, [[false, true]]);
  assert.deepEqual(installChecks, ['1.0.2']);
  assert.deepEqual(sequence, ['verified', 'install']);
  assert.deepEqual(service.getStatus(), { state: 'installing', version: '1.0.2', percent: 100 });

  updater.emit('error', new Error('private feed details must not leak'));
  assert.deepEqual(service.getStatus(), { state: 'error', version: null, percent: null });
  assert.ok(published.every((state) => !Object.hasOwn(state, 'releaseName') && !Object.hasOwn(state, 'error')));
  service.dispose();
});

test('a failed final signature check never runs the installer', async () => {
  assert.equal(typeof createUpdateService, 'function', 'packaged updater service must be available');
  if (typeof createUpdateService !== 'function') return;

  const updater = new EventEmitter();
  let installs = 0;
  updater.checkForUpdates = async () => {};
  updater.quitAndInstall = () => { installs += 1; };
  const service = createUpdateService({
    updater,
    isPackaged: true,
    publish() {},
    signatureVerifier: {
      setExpectedVersion() {},
      verifyCodeSignature: async () => null,
      verifyDownloadedFile: async () => {},
      verifyBeforeInstall: async () => { throw new Error('tampered update'); }
    }
  });
  updater.emit('update-available', { version: '1.0.2' });
  updater.emit('update-downloaded', { version: '1.0.2', downloadedFile: 'Cands-Optimizer-Setup-1.0.2.exe' });
  await waitForTerminalStatus(service);

  assert.equal(await service.install(), false);
  assert.equal(installs, 0);
  service.dispose();
});

test('packaged updater refuses to start without an update signature verifier', () => {
  assert.equal(typeof createUpdateService, 'function', 'packaged updater service must be available');
  if (typeof createUpdateService !== 'function') return;

  assert.throws(() => createUpdateService({
    updater: new EventEmitter(),
    isPackaged: true,
    publish() {}
  }), /signature verifier/i);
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
test('manual update checks do not restart a release download', async () => {
  assert.equal(typeof createUpdateService, 'function', 'packaged updater service must be available');
  if (typeof createUpdateService !== 'function') return;

  const updater = new EventEmitter();
  let checks = 0;
  const expectedVersions = [];
  updater.checkForUpdates = async () => { checks += 1; };
  updater.quitAndInstall = () => {};
  const service = createUpdateService({
    updater,
    isPackaged: true,
    publish() {},
    signatureVerifier: {
      setExpectedVersion: (version) => expectedVersions.push(version),
      verifyCodeSignature: async () => null,
      verifyDownloadedFile: async () => {},
      verifyBeforeInstall: async () => {}
    }
  });
  updater.emit('update-available', { version: '1.0.2' });
  updater.emit('download-progress', { percent: 30 });

  await service.check();
  assert.equal(checks, 0);
  assert.deepEqual(expectedVersions, ['1.0.2']);
  assert.deepEqual(service.getStatus(), { state: 'downloading', version: '1.0.2', percent: 30 });
  service.dispose();
});
