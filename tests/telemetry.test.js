import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SystemTelemetry, readWindowsTelemetry } from '../src/engine/telemetry.js';

const cpu = (idle, busy) => [{ times: { idle, user: busy, sys: 0, nice: 0, irq: 0 } }];

test('first sample has no invented CPU or bandwidth value; next sample uses counter deltas', async () => {
  let time = 1000, idle = 100, busy = 100, rx = 1000, tx = 500;
  const service = new SystemTelemetry({ now: () => time, readCpu: () => cpu(idle, busy), readMemory: () => ({ total: 1000, free: 250 }), probe: async () => ({ gpu: null, adapters: [{ id: 'eth', receivedBytes: rx, sentBytes: tx }] }) });
  const first = await service.read();
  assert.equal(first.cpuPercent, null);
  assert.equal(first.downloadBps, null);
  assert.equal(first.memoryPercent, 75);
  time += 5000; idle += 75; busy += 25; rx += 10000; tx += 2500;
  const next = await service.read();
  assert.equal(next.cpuPercent, 25);
  assert.equal(next.downloadBps, 2000);
  assert.equal(next.uploadBps, 500);
});

test('concurrent polls share a native probe and the cached result', async () => {
  let finish, calls = 0;
  const service = new SystemTelemetry({ readCpu: () => cpu(1, 1), readMemory: () => ({ total: 2, free: 1 }), probe: () => { calls++; return new Promise((r) => { finish = r; }); } });
  const one = service.read(), two = service.read();
  finish({ gpu: null, adapters: null });
  assert.deepEqual(await one, await two);
  await service.read();
  assert.equal(calls, 1);
});

test('missing driver or failed probes leave GPU and network unavailable, while RAM remains real', async () => {
  const service = new SystemTelemetry({ readCpu: () => cpu(1, 1), readMemory: () => ({ total: 10, free: 3 }), probe: async () => { throw new Error('missing driver'); } });
  const sample = await service.read();
  assert.equal(sample.memoryPercent, 70);
  assert.equal(sample.gpu, null);
  assert.equal(sample.downloadBps, null);
});

test('counter resets, disconnected adapters and new adapters do not produce negative or huge rates', async () => {
  let time = 1000, adapters = [{ id: 'a', receivedBytes: 9000, sentBytes: 9000 }];
  const service = new SystemTelemetry({ now: () => time, readCpu: () => cpu(1, 1), readMemory: () => ({ total: 10, free: 5 }), probe: async () => ({ adapters }) });
  await service.read();
  time += 5000; adapters = [{ id: 'a', receivedBytes: 1, sentBytes: 1 }, { id: 'b', receivedBytes: 9999999, sentBytes: 9999999 }];
  const sample = await service.read();
  assert.equal(sample.downloadBps, null);
  assert.equal(sample.uploadBps, null);
  time += 5000; adapters = [{ id: 'b', receivedBytes: 10004999, sentBytes: 10009999 }];
  const next = await service.read();
  assert.equal(next.downloadBps, 1000);
  assert.equal(next.uploadBps, 2000);
});

test('failed samples clear previous GPU readings rather than silently displaying stale numbers', async () => {
  let time = 1000, failed = false;
  const service = new SystemTelemetry({ now: () => time, readCpu: () => cpu(1, 1), readMemory: () => ({ total: 10, free: 5 }), probe: async () => { if (failed) throw new Error('driver offline'); return { gpu: { name: 'NVIDIA', usagePercent: 12, temperatureC: 40 }, adapters: null }; } });
  assert.equal((await service.read()).gpu.temperatureC, 40);
  failed = true; time += 5000;
  assert.equal((await service.read()).gpu, null);
});

test('native probe keeps valid network counters when NVIDIA tools are absent', async () => {
  const result = await readWindowsTelemetry({ platform: 'win32', run: async (command) => {
    if (command === 'nvidia-smi.exe') throw new Error('ENOENT');
    return { stdout: '[{"id":"adapter","receivedBytes":100,"sentBytes":200}]' };
  } });
  assert.equal(result.gpu, null);
  assert.equal(result.adapters[0].receivedBytes, 100);
});

for (const unavailable of ['N/A', '', '[Not Supported]']) {
  test(`NVIDIA query treats ${JSON.stringify(unavailable)} as unavailable, not zero usage`, async () => {
    const result = await readWindowsTelemetry({ platform: 'win32', run: async (command) => ({ stdout: command === 'nvidia-smi.exe' ? `0, NVIDIA RTX 3060, ${unavailable}, 41\n` : '[]' }) });
    assert.equal(result.gpu.name, 'NVIDIA RTX 3060');
    assert.equal(result.gpu.usagePercent, null);
    assert.equal(result.gpu.temperatureC, 41);
  });
}

test('unsupported platforms do not launch Windows commands', async () => {
  let called = false;
  const result = await readWindowsTelemetry({ platform: 'linux', run: async () => { called = true; } });
  assert.equal(called, false);
  assert.deepEqual(result, { gpu: null, adapters: null });
});
