import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createUpdateService } from '../electron/update-service.mjs';
import { createEd25519UpdateVerifier } from '../electron/update-signature.mjs';

const { NsisUpdater } = createRequire(import.meta.url)('electron-updater');
const version = '1.0.2';
const asset = `Cands-Optimizer-Setup-${version}.exe`;
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
const quietLogger = { debug() {}, info() {}, warn() {}, error() {} };

function signedMetadata(bytes) {
  const manifest = {
    version,
    tag: `v${version}`,
    asset,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  return {
    manifestBytes,
    signatureBytes: Buffer.from(`${sign(null, manifestBytes, privateKey).toString('base64')}\n`)
  };
}

async function createAppFixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cands-updater-lifecycle-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const configPath = path.join(root, 'app-update.yml');
  await writeFile(configPath, [
    'updaterCacheDirName: cands-optimizer-updater',
    'publisherName: "Cands Optimizer Ed25519 update manifest"',
    ''
  ].join('\n'));
  const app = {
    version: '1.0.1',
    name: 'Cands Optimizer',
    baseCachePath: path.join(root, 'cache'),
    appUpdateConfigPath: configPath,
    onQuit() {}
  };
  return { root, app, configPath };
}

function createUpdater({ app, configPath, metadata, publish }) {
  const updater = new NsisUpdater(undefined, app);
  updater.updateConfigPath = configPath;
  updater.logger = quietLogger;
  const verifier = createEd25519UpdateVerifier({
    publicKey: publicKeyPem,
    fetchReleaseMetadata: async requestedVersion => {
      assert.equal(requestedVersion, version);
      return metadata;
    }
  });
  let resolveTerminal;
  const terminalStatus = new Promise(resolve => { resolveTerminal = resolve; });
  const service = createUpdateService({
    updater,
    isPackaged: true,
    publish: state => {
      publish?.(state);
      if (state.state === 'downloaded' || state.state === 'error') resolveTerminal(state);
    },
    signatureVerifier: verifier
  });
  const installs = [];
  updater.quitAndInstall = (...args) => installs.push(args);
  return { updater, verifier, service, installs, terminalStatus };
}

function downloadOptions(updateInfo, resolvedFileInfo) {
  return {
    updateInfoAndProvider: {
      info: updateInfo,
      provider: { resolveFiles: () => [resolvedFileInfo] }
    },
    requestHeaders: null,
    disableWebInstaller: true,
    disableDifferentialDownload: true
  };
}

function fileInfo(bytes) {
  return {
    url: new URL(`https://github.com/Ander9K/cands-optimizer-updates/releases/download/v${version}/${asset}`),
    info: {
      url: asset,
      sha512: createHash('sha512').update(bytes).digest('base64'),
      isAdminRightsRequired: false
    }
  };
}

test('fresh NSIS download verifies the renamed installer before enabling install', async t => {
  const bytes = Buffer.from('installer bytes from fresh update');
  const metadata = signedMetadata(bytes);
  const { app, configPath } = await createAppFixture(t);
  const { updater, service, installs, terminalStatus } = createUpdater({ app, configPath, metadata });
  updater.httpExecutor = { download: async (_url, destinationFile) => writeFile(destinationFile, bytes) };
  updater.emit('update-available', { version });

  let signatureHookPath;
  const verifyTemporaryFile = updater.verifyUpdateCodeSignature;
  updater.verifyUpdateCodeSignature = (publishers, installerPath) => {
    signatureHookPath = installerPath;
    return verifyTemporaryFile(publishers, installerPath);
  };
  let downloadedEvent;
  updater.once('update-downloaded', event => { downloadedEvent = event; });

  await updater.doDownloadUpdate(downloadOptions({ version }, fileInfo(bytes)));
  const finalStatus = await terminalStatus;

  assert.equal(path.basename(signatureHookPath), `temp-${asset}`);
  assert.equal(downloadedEvent.downloadedFile, path.join(app.baseCachePath, 'cands-optimizer-updater', 'pending', asset));
  assert.deepEqual(finalStatus, { state: 'downloaded', version, percent: 100 });
  assert.equal(await service.install(), true);
  assert.deepEqual(installs, [[false, true]]);
  service.dispose();
});

test('cached NSIS installer after restart is verified without the signature hook', async t => {
  const bytes = Buffer.from('installer bytes already in updater cache');
  const metadata = signedMetadata(bytes);
  const { app, configPath } = await createAppFixture(t);
  const cacheDir = path.join(app.baseCachePath, 'cands-optimizer-updater', 'pending');
  await mkdir(cacheDir, { recursive: true });
  await writeFile(path.join(cacheDir, asset), bytes);
  await writeFile(path.join(cacheDir, 'update-info.json'), JSON.stringify({
    fileName: asset,
    sha512: fileInfo(bytes).info.sha512,
    isAdminRightsRequired: false
  }));

  const updater = new NsisUpdater(undefined, app);
  updater.updateConfigPath = configPath;
  updater.logger = quietLogger;
  updater.httpExecutor = { download: async () => { throw new Error('cached installer should avoid downloading'); } };
  const installs = [];
  updater.quitAndInstall = (...args) => installs.push(args);
  let metadataLoads = 0;
  const verifier = createEd25519UpdateVerifier({
    publicKey: publicKeyPem,
    fetchReleaseMetadata: async requestedVersion => {
      assert.equal(requestedVersion, version);
      metadataLoads += 1;
      return metadata;
    }
  });
  let resolveTerminal;
  const terminalStatus = new Promise(resolve => { resolveTerminal = resolve; });
  const service = createUpdateService({
    updater,
    isPackaged: true,
    publish: state => {
      if (state.state === 'downloaded' || state.state === 'error') resolveTerminal(state);
    },
    signatureVerifier: verifier
  });
  const verifyTemporaryFile = updater.verifyUpdateCodeSignature;
  let signatureHookCalls = 0;
  updater.verifyUpdateCodeSignature = (...args) => {
    signatureHookCalls += 1;
    return verifyTemporaryFile(...args);
  };
  updater.emit('update-available', { version });
  let downloadedEvent;
  updater.once('update-downloaded', event => { downloadedEvent = event; });

  await updater.doDownloadUpdate(downloadOptions({ version }, fileInfo(bytes)));

  assert.deepEqual(await terminalStatus, { state: 'downloaded', version, percent: 100 });
  assert.equal(signatureHookCalls, 0);
  assert.equal(metadataLoads, 1);
  assert.equal(downloadedEvent.downloadedFile, path.join(cacheDir, asset));
  assert.equal(await service.install(), true);
  assert.deepEqual(installs, [[false, true]]);
  service.dispose();
});
