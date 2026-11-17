import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const configScript = `
  const config = require('./electron-builder.config.cjs');
  process.stdout.write(JSON.stringify(config.win.azureSignOptions));
`;

function loadReleaseConfig(overrides = {}) {
  return spawnSync(process.execPath, ['-e', configScript], {
    cwd: projectRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      AZURE_TRUSTED_SIGNING_ENDPOINT: 'https://eus.codesigning.azure.net/',
      AZURE_TRUSTED_SIGNING_ACCOUNT_NAME: 'cands-signing',
      AZURE_TRUSTED_SIGNING_PROFILE_NAME: 'cands-release',
      WINDOWS_PUBLISHER_NAME: 'Cands Optimizer Publisher',
      ...overrides
    }
  });
}

test('release configuration binds Azure signer identity to updater verification', () => {
  const result = loadReleaseConfig();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    endpoint: 'https://eus.codesigning.azure.net/',
    codeSigningAccountName: 'cands-signing',
    certificateProfileName: 'cands-release',
    publisherName: 'Cands Optimizer Publisher',
    fileDigest: 'SHA256',
    timestampRfc3161: 'http://timestamp.acs.microsoft.com',
    timestampDigest: 'SHA256'
  });
});

test('release configuration fails closed without the signed publisher name', () => {
  const result = loadReleaseConfig({ WINDOWS_PUBLISHER_NAME: '' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /WINDOWS_PUBLISHER_NAME/);
});
