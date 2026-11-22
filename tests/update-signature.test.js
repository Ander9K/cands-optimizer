import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

let verifyUpdateArtifact;
let createEd25519UpdateVerifier;
let fetchReleaseMetadata;
try {
  ({ verifyUpdateArtifact, createEd25519UpdateVerifier, fetchReleaseMetadata } = await import('../electron/update-signature.mjs'));
} catch {
  // Preserve an actionable behavior assertion until the verifier is implemented.
}

const version = '1.0.2';
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });

function makeSignedMetadata(bytes, overrides = {}) {
  const manifest = {
    version,
    tag: `v${version}`,
    asset: `Cands-Optimizer-Setup-${version}.exe`,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length,
    ...overrides
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  const signatureBytes = Buffer.from(`${sign(null, manifestBytes, privateKey).toString('base64')}\n`);
  return { manifestBytes, signatureBytes };
}

async function makeInstaller(t, bytes = Buffer.from('signed installer bytes')) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'cands-update-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const installerPath = path.join(directory, `Cands-Optimizer-Setup-${version}.exe`);
  await writeFile(installerPath, bytes);
  return installerPath;
}

function requireVerifier() {
  assert.equal(typeof verifyUpdateArtifact, 'function', 'Ed25519 update artifact verifier must be available');
  assert.equal(typeof createEd25519UpdateVerifier, 'function', 'updater signature guard must be available');
  return typeof verifyUpdateArtifact === 'function' && typeof createEd25519UpdateVerifier === 'function';
}

test('a valid Ed25519 manifest authenticates the exact installer bytes', async (t) => {
  if (!requireVerifier()) return;
  const bytes = Buffer.from('signed installer bytes');
  const installerPath = await makeInstaller(t, bytes);
  const metadata = makeSignedMetadata(bytes);

  await assert.doesNotReject(() => verifyUpdateArtifact({
    expectedVersion: version,
    installerPath,
    ...metadata,
    publicKey: publicKeyPem
  }));
});

test('a modified installer is rejected even when its size is unchanged', async (t) => {
  if (!requireVerifier()) return;
  const original = Buffer.from('signed installer bytes');
  const installerPath = await makeInstaller(t, original);
  const metadata = makeSignedMetadata(original);
  await writeFile(installerPath, Buffer.from('tampered installer bytes'));

  await assert.rejects(() => verifyUpdateArtifact({
    expectedVersion: version,
    installerPath,
    ...metadata,
    publicKey: publicKeyPem
  }), /hash/i);
});

test('signed release metadata cannot be replayed for another version', async (t) => {
  if (!requireVerifier()) return;
  const bytes = Buffer.from('signed installer bytes');
  const installerPath = await makeInstaller(t, bytes);
  const metadata = makeSignedMetadata(bytes, { version: '1.0.3', tag: 'v1.0.3' });

  await assert.rejects(() => verifyUpdateArtifact({
    expectedVersion: version,
    installerPath,
    ...metadata,
    publicKey: publicKeyPem
  }), /version|tag/i);
});

test('the install guard rechecks the verified file before execution', async (t) => {
  if (!requireVerifier()) return;
  const bytes = Buffer.from('signed installer bytes');
  const installerPath = await makeInstaller(t, bytes);
  const metadata = makeSignedMetadata(bytes);
  const guard = createEd25519UpdateVerifier({
    publicKey: publicKeyPem,
    fetchReleaseMetadata: async (requestedVersion) => {
      assert.equal(requestedVersion, version);
      return metadata;
    }
  });
  guard.setExpectedVersion(version);

  assert.equal(await guard.verifyCodeSignature([], installerPath), null);
  await guard.verifyDownloadedFile(version, installerPath);
  await assert.doesNotReject(() => guard.verifyBeforeInstall(version));
  await writeFile(installerPath, Buffer.from('tampered installer bytes'));
  await assert.rejects(() => guard.verifyBeforeInstall(version), /verify|hash|signature/i);
});

test('the updater signature hook fails closed when signed metadata is invalid', async (t) => {
  if (!requireVerifier()) return;
  const installerPath = await makeInstaller(t);
  const guard = createEd25519UpdateVerifier({
    publicKey: publicKeyPem,
    fetchReleaseMetadata: async () => ({ manifestBytes: Buffer.from('{}'), signatureBytes: Buffer.from('invalid') })
  });
  guard.setExpectedVersion(version);

  assert.equal(typeof await guard.verifyCodeSignature([], installerPath), 'string');
  await assert.rejects(() => guard.verifyBeforeInstall(version), /verify|signature/i);
});
test('release metadata downloads are pinned to the configured GitHub release', async () => {
  assert.equal(typeof fetchReleaseMetadata, 'function', 'release metadata loader must be available');
  if (typeof fetchReleaseMetadata !== 'function') return;

  const urls = [];
  const metadata = await fetchReleaseMetadata(version, async (url) => {
    urls.push(url);
    return {
      ok: true,
      url,
      headers: { get: () => null },
      arrayBuffer: async () => Buffer.from(url.endsWith('.json') ? '{}' : 'AA==')
    };
  });

  assert.deepEqual(urls.sort(), [
    'https://github.com/Ander9K/cands-optimizer-updates/releases/download/v1.0.2/cands-update-manifest.json',
    'https://github.com/Ander9K/cands-optimizer-updates/releases/download/v1.0.2/cands-update-manifest.sig'
  ].sort());
  assert.equal(metadata.manifestBytes.toString('utf8'), '{}');
});

test('release metadata redirects to non-GitHub hosts are rejected', async () => {
  assert.equal(typeof fetchReleaseMetadata, 'function', 'release metadata loader must be available');
  if (typeof fetchReleaseMetadata !== 'function') return;

  await assert.rejects(() => fetchReleaseMetadata(version, async () => ({
    ok: true,
    url: 'https://updates.example.invalid/cands-update-manifest.json',
    headers: { get: () => null },
    arrayBuffer: async () => Buffer.from('{}')
  })), /untrusted host/i);
});

test('release metadata versions cannot inject a different download path', async () => {
  assert.equal(typeof fetchReleaseMetadata, 'function', 'release metadata loader must be available');
  if (typeof fetchReleaseMetadata !== 'function') return;

  await assert.rejects(() => fetchReleaseMetadata('../1.0.2', async () => {
    throw new Error('fetch must not be called for an invalid version');
  }), /version/i);
});
