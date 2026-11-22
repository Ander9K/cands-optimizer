import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';

const UPDATE_REPOSITORY = 'Ander9K/cands-optimizer-updates';
const MANIFEST_NAME = 'cands-update-manifest.json';
const SIGNATURE_NAME = 'cands-update-manifest.sig';
const MAX_METADATA_BYTES = 4 * 1024;
const MAX_SIGNATURE_BYTES = 128;
const MAX_INSTALLER_BYTES = 1024 * 1024 * 1024;
const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com'
]);
const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const SIGNATURE_FAILURE = 'Update signature verification failed';

function isVersion(value) {
  return typeof value === 'string' && VERSION_PATTERN.test(value);
}

async function readLimitedResponse(response, maxBytes) {
  if (!response.ok) throw new Error('Update metadata request failed');
  const contentLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) throw new Error('Update metadata is too large');

  if (!response.body?.getReader) {
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > maxBytes) throw new Error('Update metadata is too large');
    return bytes;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        throw new Error('Update metadata is too large');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock?.();
  }
  return Buffer.concat(chunks, length);
}

async function fetchReleaseAsset(version, asset, maxBytes, fetchImpl) {
  const url = `https://github.com/${UPDATE_REPOSITORY}/releases/download/v${version}/${asset}`;
  const response = await fetchImpl(url, {
    headers: { 'User-Agent': 'Cands-Optimizer-Updater' },
    signal: AbortSignal.timeout(15_000)
  });
  const finalUrl = new URL(response.url || url);
  if (finalUrl.protocol !== 'https:' || !ALLOWED_DOWNLOAD_HOSTS.has(finalUrl.hostname.toLowerCase())) {
    throw new Error('Update metadata redirected to an untrusted host');
  }
  return readLimitedResponse(response, maxBytes);
}

export async function fetchReleaseMetadata(version, fetchImpl = globalThis.fetch) {
  if (!isVersion(version)) throw new Error('Invalid update version');
  if (typeof fetchImpl !== 'function') throw new Error('Fetch is unavailable');
  const [manifestBytes, signatureBytes] = await Promise.all([
    fetchReleaseAsset(version, MANIFEST_NAME, MAX_METADATA_BYTES, fetchImpl),
    fetchReleaseAsset(version, SIGNATURE_NAME, MAX_SIGNATURE_BYTES, fetchImpl)
  ]);
  return { manifestBytes, signatureBytes };
}

async function hashFile(filePath) {
  const fileStat = await stat(filePath);
  if (!fileStat.isFile() || fileStat.size > MAX_INSTALLER_BYTES) throw new Error('Invalid installer file');
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(filePath)) {
    size += chunk.length;
    if (size > MAX_INSTALLER_BYTES) throw new Error('Installer is too large');
    hash.update(chunk);
  }
  return { hash: hash.digest('hex'), size };
}

export async function verifyUpdateArtifact({ expectedVersion, installerPath, manifestBytes, signatureBytes, publicKey, allowTemporaryFilename = false }) {
  if (!isVersion(expectedVersion)) throw new Error('Invalid expected update version');
  const manifestBuffer = Buffer.from(manifestBytes);
  const signatureBuffer = Buffer.from(signatureBytes);
  if (manifestBuffer.length === 0 || manifestBuffer.length > MAX_METADATA_BYTES) throw new Error('Invalid update manifest size');
  if (signatureBuffer.length === 0 || signatureBuffer.length > MAX_SIGNATURE_BYTES) throw new Error('Invalid update signature size');

  const encodedSignature = signatureBuffer.toString('ascii').trim();
  if (!/^[A-Za-z0-9+/]{86}==$/.test(encodedSignature)) throw new Error('Invalid update signature encoding');
  const signature = Buffer.from(encodedSignature, 'base64');
  if (signature.length !== 64 || signature.toString('base64') !== encodedSignature) throw new Error('Invalid update signature encoding');
  if (!verify(null, manifestBuffer, createPublicKey(publicKey), signature)) throw new Error('Update manifest signature is invalid');

  let manifest;
  try {
    manifest = JSON.parse(manifestBuffer.toString('utf8'));
  } catch {
    throw new Error('Update manifest is invalid');
  }
  if (!manifest || Array.isArray(manifest) || typeof manifest !== 'object') throw new Error('Update manifest is invalid');
  if (Object.keys(manifest).join(',') !== 'version,tag,asset,sha256,size') throw new Error('Update manifest fields are invalid');
  if (!Buffer.from(JSON.stringify(manifest)).equals(manifestBuffer)) throw new Error('Update manifest is not canonical');
  const expectedAsset = `Cands-Optimizer-Setup-${expectedVersion}.exe`;
  if (manifest.version !== expectedVersion || manifest.tag !== `v${expectedVersion}`) throw new Error('Update manifest version or tag does not match');
  const installerName = path.basename(installerPath);
  const isExpectedFilename = installerName === expectedAsset || (allowTemporaryFilename && installerName === `temp-${expectedAsset}`);
  if (manifest.asset !== expectedAsset || !isExpectedFilename) throw new Error('Update manifest asset does not match');
  if (!/^[a-f0-9]{64}$/.test(manifest.sha256)) throw new Error('Update manifest hash is invalid');
  if (!Number.isSafeInteger(manifest.size) || manifest.size < 1 || manifest.size > MAX_INSTALLER_BYTES) throw new Error('Update manifest size is invalid');

  const actual = await hashFile(installerPath);
  if (actual.size !== manifest.size || actual.hash !== manifest.sha256) throw new Error('Update installer hash does not match');
}

export function createEd25519UpdateVerifier({ publicKey, fetchReleaseMetadata: loadMetadata = fetchReleaseMetadata }) {
  if (typeof loadMetadata !== 'function') throw new TypeError('Release metadata loader is required');
  let expectedVersion = null;
  let signedMetadata = null;
  let verifiedDownload = null;

  const copyMetadata = (version, metadata) => ({
    version,
    manifestBytes: Buffer.from(metadata.manifestBytes),
    signatureBytes: Buffer.from(metadata.signatureBytes)
  });

  return {
    setExpectedVersion(version) {
      expectedVersion = isVersion(version) ? version : null;
      signedMetadata = null;
      verifiedDownload = null;
    },
    async verifyCodeSignature(_publisherNames, installerPath) {
      signedMetadata = null;
      verifiedDownload = null;
      const version = expectedVersion;
      if (!version) return SIGNATURE_FAILURE;
      try {
        const metadata = await loadMetadata(version);
        await verifyUpdateArtifact({
          ...metadata,
          expectedVersion: version,
          installerPath,
          publicKey,
          allowTemporaryFilename: true
        });
        signedMetadata = copyMetadata(version, metadata);
        return null;
      } catch {
        return SIGNATURE_FAILURE;
      }
    },
    async verifyDownloadedFile(version, installerPath) {
      verifiedDownload = null;
      if (!isVersion(version) || version !== expectedVersion) throw new Error(SIGNATURE_FAILURE);
      try {
        const metadata = signedMetadata?.version === version ? signedMetadata : await loadMetadata(version);
        await verifyUpdateArtifact({ ...metadata, expectedVersion: version, installerPath, publicKey });
        signedMetadata = copyMetadata(version, metadata);
        verifiedDownload = {
          ...signedMetadata,
          installerPath: path.resolve(installerPath)
        };
      } catch {
        throw new Error(SIGNATURE_FAILURE);
      }
    },
    async verifyBeforeInstall(version) {
      const downloaded = verifiedDownload;
      if (!downloaded || downloaded.version !== version || expectedVersion !== version) throw new Error(SIGNATURE_FAILURE);
      try {
        await verifyUpdateArtifact({
          expectedVersion: version,
          installerPath: downloaded.installerPath,
          manifestBytes: downloaded.manifestBytes,
          signatureBytes: downloaded.signatureBytes,
          publicKey
        });
      } catch {
        verifiedDownload = null;
        throw new Error(SIGNATURE_FAILURE);
      }
    }
  };
}
