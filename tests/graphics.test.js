import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { graphicsOverview, openNvidiaPanel } from '../src/engine/graphics.js';
import { getCatalog, StateManager } from '../src/engine/state.js';
import { Executor } from '../src/engine/executor.js';

const nvidia = { name: 'NVIDIA GeForce RTX 3060', vendor: 'NVIDIA', driverVersion: 'test-driver' };

test('graphics choices use catalog application state and hide NVIDIA-specific controls on other vendors', () => {
  const state = { isTweakApplied: () => false, getAppliedTweaks: () => ({}) };
  const nv = graphicsOverview(getCatalog(), state, { gpu: nvidia, allGpus: [nvidia] });
  assert.deepEqual(nv.tweaks.map((t) => t.id).sort(), ['perf_gamedvr', 'perf_gamemode', 'perf_hags', 'priv_nvidia_telemetry']);
  assert.equal(nv.gpu.name, nvidia.name);
  assert.ok(nv.tweaks.every((t) => !('apply' in t)));
  const amd = graphicsOverview(getCatalog(), state, { gpu: { name: 'AMD Radeon', vendor: 'AMD' }, allGpus: [] });
  assert.ok(!amd.tweaks.some((t) => t.id === 'priv_nvidia_telemetry'));
});

test('graphics overview prefers a detected NVIDIA GPU on hybrid systems and reports recorded pending changes', () => {
  const state = {
    isTweakApplied: (id) => id === 'perf_hags' || id === 'perf_gamemode',
    getAppliedTweaks: () => ({ perf_hags: { status: 'pending' }, perf_gamemode: { status: 'ok' } })
  };
  const overview = graphicsOverview(getCatalog(), state, {
    gpu: { name: 'Intel integrated graphics', vendor: 'Intel' },
    allGpus: [{ name: 'Intel integrated graphics', vendor: 'Intel' }, nvidia]
  });
  assert.equal(overview.gpu, nvidia);
  assert.equal(overview.canOpenPanel, true);
  assert.deepEqual(overview.tweaks.map((t) => [t.id, t.isApplied, t.status]), [
    ['perf_hags', true, 'pending'],
    ['perf_gamemode', true, 'ok'],
    ['perf_gamedvr', false, null],
    ['priv_nvidia_telemetry', false, null]
  ]);
  const unknown = graphicsOverview(getCatalog(), state, {});
  assert.equal(unknown.gpu, null);
  assert.equal(unknown.canOpenPanel, false);
  assert.equal(unknown.tweaks.length, 3);
});

test('pending NVIDIA recovery stays available even when GPU detection fails', () => {
  const state = {
    isTweakApplied: (id) => id === 'priv_nvidia_telemetry',
    getAppliedTweaks: () => ({ priv_nvidia_telemetry: { status: 'pending' } })
  };
  const overview = graphicsOverview(getCatalog(), state, { gpu: null, allGpus: [] });
  const recovery = overview.tweaks.find((t) => t.id === 'priv_nvidia_telemetry');
  assert.equal(recovery?.status, 'pending');
  assert.equal(recovery?.isApplied, true);
  assert.equal(overview.canOpenPanel, false);
});

test('a failed multi-value graphics change rolls back earlier registry writes and leaves no false applied marker', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'graphics-proof-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const state = new StateManager(path.join(dir, 'state.json'));
  const backend = { registry: {}, services: {}, executedCommands: [], setRegistry: (hive) => hive !== 'HKLM' };
  const result = await new Executor(state, { backend }).applyTweak('perf_gamedvr');
  assert.equal(result.success, false);
  assert.equal(state.isTweakApplied('perf_gamedvr'), false);
  assert.ok(!Object.values(backend.registry).some((r) => Object.keys(r).length));
});

test('traditional NVIDIA panel launch uses the fixed program path without a shell', async () => {
  const calls = [];
  await openNvidiaPanel({ programFiles: 'C:/Program Files', exists: () => true, start: async (...args) => calls.push(args) });
  assert.match(calls[0][0], /NVIDIA Corporation[\\/]Control Panel Client[\\/]nvcplui\.exe$/);
  assert.deepEqual(calls[0][1], []);
  assert.equal(calls[0][2].shell, false);
  assert.equal(calls[0][2].detached, true);
  assert.equal(calls[0][2].stdio, 'ignore');
});

test('a missing Store panel surfaces its launch failure to the caller', async () => {
  await assert.rejects(openNvidiaPanel({ exists: () => false, run: async () => { throw new Error('panel not installed'); } }), /panel not installed/);
});


test('traditional panel launch errors propagate without trying the Store fallback', async () => {
  await assert.rejects(openNvidiaPanel({
    exists: () => true,
    start: async () => { throw new Error('launch denied'); },
    run: async () => assert.fail('must not fall back after a launch failure')
  }), /launch denied/);
});
