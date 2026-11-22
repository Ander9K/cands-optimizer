import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const configScript = `
  const build = require('./electron-builder.config.cjs');
  process.stdout.write(JSON.stringify({
    forceCodeSigning: build.win.forceCodeSigning,
    verifyUpdateCodeSignature: build.win.verifyUpdateCodeSignature,
    updateFeed: build.win.publish[0]
  }));
`;

function loadBuildConfig() {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (name.startsWith('AZURE_') || name === 'WINDOWS_PUBLISHER_NAME') delete env[name];
  }
  return spawnSync(process.execPath, ['-e', configScript], {
    cwd: projectRoot,
    encoding: 'utf8',
    env
  });
}

test('free update builds need no Azure code-signing credentials and still require signature verification', () => {
  const result = loadBuildConfig();
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(result.stdout);
  assert.equal(config.forceCodeSigning, false);
  assert.equal(config.verifyUpdateCodeSignature, true);
  assert.deepEqual(config.updateFeed, {
    provider: 'github',
    owner: 'Ander9K',
    repo: 'cands-optimizer-updates',
    releaseType: 'prerelease',
    publisherName: ['Cands Optimizer Ed25519 update manifest']
  });
});
