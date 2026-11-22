import { createHash, createPrivateKey, createPublicKey, sign, timingSafeEqual, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { UPDATE_PUBLIC_KEY } from '../electron/update-public-key.mjs';

const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function signUpdateManifest({ version, tag, asset, sha256, size, privateKeyPem, expectedPublicKey = UPDATE_PUBLIC_KEY }) {
  if (typeof version !== 'string' || !VERSION_PATTERN.test(version) || tag !== `v${version}`) {
    throw new Error('Release tag and version do not match');
  }
  if (asset !== `Cands-Optimizer-Setup-${version}.exe` || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error('Release artifact metadata is invalid');
  }
  if (!Number.isSafeInteger(size) || size < 1 || size > 1024 * 1024 * 1024) {
    throw new Error('Release artifact size is invalid');
  }

  const privateKey = createPrivateKey(privateKeyPem);
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('Update signing key must be Ed25519');
  const derivedPublicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  const trustedPublicKeyObject = createPublicKey(expectedPublicKey);
  const trustedPublicKey = trustedPublicKeyObject.export({ type: 'spki', format: 'der' });
  if (derivedPublicKey.length !== trustedPublicKey.length || !timingSafeEqual(derivedPublicKey, trustedPublicKey)) {
    throw new Error('Update signing key does not match the app public key');
  }

  const manifest = { version, tag, asset, sha256, size };
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  const signature = sign(null, manifestBytes, privateKey);
  if (!verify(null, manifestBytes, trustedPublicKeyObject, signature)) throw new Error('Update manifest self-check failed');
  return { manifestBytes, signatureBytes: Buffer.from(`${signature.toString('base64')}\n`) };
}

async function hashInstaller(filePath) {
  const fileInfo = await stat(filePath);
  if (!fileInfo.isFile() || fileInfo.size < 1 || fileInfo.size > 1024 * 1024 * 1024) {
    throw new Error('Installer file is missing or has an invalid size');
  }
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(filePath)) {
    size += chunk.length;
    if (size > 1024 * 1024 * 1024) throw new Error('Installer file is too large');
    hash.update(chunk);
  }
  if (size !== fileInfo.size) throw new Error('Installer changed while being signed');
  return { sha256: hash.digest('hex'), size };
}

function decodeSigningKey(encoded) {
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error('Update signing secret is missing or malformed');
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length === 0 || bytes.toString('base64') !== encoded) throw new Error('Update signing secret is malformed');
  return bytes.toString('utf8');
}

async function run() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const version = packageJson.version;
  const tag = process.env.RELEASE_TAG;
  if (tag !== `v${version}`) throw new Error('Release tag does not match package version');

  const asset = `Cands-Optimizer-Setup-${version}.exe`;
  const installerPath = path.join(root, 'dist', asset);
  const { sha256, size } = await hashInstaller(installerPath);
  const signed = signUpdateManifest({
    version,
    tag,
    asset,
    sha256,
    size,
    privateKeyPem: decodeSigningKey(process.env.UPDATE_SIGNING_PRIVATE_KEY_BASE64)
  });
  await writeFile(path.join(root, 'dist', 'cands-update-manifest.json'), signed.manifestBytes);
  await writeFile(path.join(root, 'dist', 'cands-update-manifest.sig'), signed.signatureBytes);
  console.log(`Created signed update metadata for ${tag}.`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  run().catch(() => {
    console.error('Update manifest signing failed. Check the release tag, installer, and signing secret.');
    process.exitCode = 1;
  });
}
