import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';

let signUpdateManifest;
try {
  ({ signUpdateManifest } = await import('../scripts/sign-update-manifest.mjs'));
} catch {
  // Keep the first-run failure at the explicit behavior assertion.
}

test('release signing emits canonical metadata authenticated by the matching Ed25519 key', () => {
  assert.equal(typeof signUpdateManifest, 'function', 'release manifest signer must be available');
  if (typeof signUpdateManifest !== 'function') return;

  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const installer = Buffer.from('installer content');
  const { manifestBytes, signatureBytes } = signUpdateManifest({
    version: '1.0.2',
    tag: 'v1.0.2',
    asset: 'Cands-Optimizer-Setup-1.0.2.exe',
    sha256: createHash('sha256').update(installer).digest('hex'),
    size: installer.length,
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    expectedPublicKey: publicKey.export({ type: 'spki', format: 'pem' })
  });

  assert.deepEqual(JSON.parse(manifestBytes.toString('utf8')), {
    version: '1.0.2',
    tag: 'v1.0.2',
    asset: 'Cands-Optimizer-Setup-1.0.2.exe',
    sha256: createHash('sha256').update(installer).digest('hex'),
    size: installer.length
  });
  assert.equal(verify(null, manifestBytes, publicKey, Buffer.from(signatureBytes.toString('ascii').trim(), 'base64')), true);
});

test('release signing rejects a private key that does not match the embedded public key', () => {
  assert.equal(typeof signUpdateManifest, 'function', 'release manifest signer must be available');
  if (typeof signUpdateManifest !== 'function') return;

  const first = generateKeyPairSync('ed25519');
  const second = generateKeyPairSync('ed25519');
  assert.throws(() => signUpdateManifest({
    version: '1.0.2',
    tag: 'v1.0.2',
    asset: 'Cands-Optimizer-Setup-1.0.2.exe',
    sha256: 'a'.repeat(64),
    size: 1,
    privateKeyPem: first.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    expectedPublicKey: second.publicKey.export({ type: 'spki', format: 'pem' })
  }), /does not match/i);
});
