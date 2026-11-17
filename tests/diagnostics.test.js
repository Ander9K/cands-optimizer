import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { DiagnosticsScanner } from '../src/engine/diagnostics.js';

describe('DiagnosticsScanner', () => {
  let mockWmi;
  let mockEventLogs;
  let scanner;

  beforeEach(() => {
    mockWmi = {
      cpu: { name: 'AMD Ryzen 7 7800X3D', cores: 8, threads: 16 },
      gpus: [{ name: 'NVIDIA GeForce RTX 4080', driverVersion: '560.94', vendor: 'NVIDIA' }],
      memory: [
        { capacityGB: 16, speed: 6000 },
        { capacityGB: 16, speed: 6000 }
      ],
      disks: [
        { model: 'Samsung SSD 990 PRO 2TB', mediaType: 'SSD', sizeGB: 2000, freeGB: 850 }
      ],
      battery: null // desktop PC
    };

    mockEventLogs = [
      { id: 1001, provider: 'BugCheck', message: 'The computer has rebooted from a bugcheck.', time: '2026-11-01' },
      { id: 4101, provider: 'Display', message: 'Display driver nvlddmkm stopped responding and has successfully recovered.', time: '2026-11-04' }
    ];

    scanner = new DiagnosticsScanner({
      wmiSource: async () => mockWmi,
      eventLogSource: async () => mockEventLogs,
      runningProcessesSource: async () => [
        { name: 'Discord.exe' },
        { name: 'nvidia overlay.exe' },
        { name: 'steam.exe' }
      ]
    });
  });

  test('scanHardware correctly identifies dual-channel RAM and specs', async () => {
    const hw = await scanner.scanHardware();
    assert.strictEqual(hw.cpu.cores, 8);
    assert.strictEqual(hw.totalRamGB, 32);
    assert.strictEqual(hw.ramChannels, 'Dual Channel (2 módulos)');
    assert.strictEqual(hw.isDualChannel, true);
    assert.strictEqual(hw.isLaptop, false);
    assert.strictEqual(hw.gpu.vendor, 'NVIDIA');
  });

  test('flags single-channel RAM warning when only 1 stick present', async () => {
    mockWmi.memory = [{ capacityGB: 16, speed: 4800 }];
    const hw = await scanner.scanHardware();
    assert.strictEqual(hw.totalRamGB, 16);
    assert.strictEqual(hw.isDualChannel, false);
    assert.ok(hw.recommendations.some(r => r.includes('canal simple')));
  });

  test('unknown RAM modules, disks and GPU stay unknown without single-channel advice', async () => {
    mockWmi.memory = [];
    mockWmi.gpus = [];
    mockWmi.disks = [];
    const hw = await scanner.scanHardware();
    assert.equal(hw.totalRamGB, Math.round(os.totalmem() / (1024 ** 3)));
    assert.equal(hw.ramSticks, 0);
    assert.equal(hw.ramChannels, 'No disponible');
    assert.equal(hw.isDualChannel, false);
    assert.equal(hw.gpu, null);
    assert.deepEqual(hw.allGpus, []);
    assert.deepEqual(hw.disks, []);
    assert.ok(!hw.recommendations.some(r => r.includes('canal simple')));
  });

  test('scanEventLogs identifies BSODs and GPU TDR resets', async () => {
    const events = await scanner.scanEventLogs();
    assert.strictEqual(events.bsodCount, 1);
    assert.strictEqual(events.tdrCount, 1);
    assert.strictEqual(events.wheaCount, 0);
  });

  test('detects multiple overlay conflicts', async () => {
    const conflicts = await scanner.detectSoftwareConflicts();
    assert.ok(conflicts.overlays.length >= 2, 'Expected at least 2 overlays detected');
    assert.strictEqual(conflicts.hasOverlayConflict, true);
  });
});
