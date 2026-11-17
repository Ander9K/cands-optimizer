import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const systemDir = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const systemNvidia = path.join(systemDir, 'nvidia-smi.exe');
const nvidiaPath = fs.existsSync(systemNvidia) ? systemNvidia : path.join(process.env.ProgramFiles || 'C:\\Program Files', 'NVIDIA Corporation', 'NVSMI', 'nvidia-smi.exe');
const nativeRun = (command, args) => execute(
  command === 'powershell.exe' ? path.join(systemDir, 'WindowsPowerShell', 'v1.0', 'powershell.exe') : nvidiaPath,
  args, { encoding: 'utf8', windowsHide: true, timeout: 4000, maxBuffer: 262144 }
);
const percent = (value) => Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
const counter = (value) => Number.isSafeInteger(value) && value >= 0;
const sensorNumber = (value) => /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;

// Independent probes: a missing NVIDIA driver must not hide valid network counters.
export async function readWindowsTelemetry({ run = nativeRun, platform = process.platform } = {}) {
  if (platform !== 'win32') return { gpu: null, adapters: null };
  const networkScript = `$ErrorActionPreference='Stop'; $rows=@(Get-NetAdapter -Physical -ErrorAction Stop | Where-Object Status -eq 'Up' | ForEach-Object { $s=Get-NetAdapterStatistics -Name $_.Name -ErrorAction Stop; @{ id=$_.InterfaceGuid.ToString(); receivedBytes=$s.ReceivedBytes; sentBytes=$s.SentBytes } }); ConvertTo-Json -InputObject $rows -Compress`;
  const [gpuResult, adapterResult] = await Promise.allSettled([
    run('nvidia-smi.exe', ['--query-gpu=index,name,utilization.gpu,temperature.gpu', '--format=csv,noheader,nounits']),
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', networkScript])
  ]);
  let gpu = null;
  if (gpuResult.status === 'fulfilled') {
    const line = String(gpuResult.value.stdout || '').trim().split(/\r?\n/)[0];
    const columns = line.split(',').map((part) => part.trim());
    if (columns.length >= 4) {
      const temperature = sensorNumber(columns.pop());
      const utilization = sensorNumber(columns.pop());
      const index = columns.shift();
      const name = columns.join(', ');
      if (/^\d+$/.test(index) && name) {
        gpu = { name, usagePercent: percent(utilization), temperatureC: Number.isFinite(temperature) && temperature >= 0 && temperature <= 150 ? temperature : null };
      }
    }
  }
  let adapters = null;
  if (adapterResult.status === 'fulfilled') {
    try {
      const parsed = JSON.parse(adapterResult.value.stdout);
      if (Array.isArray(parsed)) adapters = parsed.filter((a) => typeof a.id === 'string' && counter(a.receivedBytes) && counter(a.sentBytes));
    } catch { /* Unreadable counters are unavailable, not zero traffic. */ }
  }
  return { gpu, adapters };
}

function cpuTotals(cpus) {
  if (!cpus.length) return null;
  let idle = 0, total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    for (const value of Object.values(cpu.times)) total += value;
  }
  return { idle, total, count: cpus.length };
}

export class SystemTelemetry {
  constructor({
    readCpu = () => os.cpus(),
    readMemory = () => ({ total: os.totalmem(), free: os.freemem() }),
    probe = readWindowsTelemetry,
    now = Date.now,
    cacheMs = 5000
  } = {}) {
    this.readCpu = readCpu;
    this.readMemory = readMemory;
    this.probe = probe;
    this.now = now;
    this.cacheMs = cacheMs;
    this.cached = null;
    this.pending = null;
    this.previous = null;
  }

  read() {
    if (this.cached && this.now() - this.cached.sampledAt < this.cacheMs) return Promise.resolve(this.cached);
    if (!this.pending) this.pending = this._sample().finally(() => { this.pending = null; });
    return this.pending;
  }

  async _sample() {
    let native;
    try { native = await this.probe(); } catch { native = { gpu: null, adapters: null }; }
    const sampledAt = this.now();
    const cpu = cpuTotals(this.readCpu());
    const memory = this.readMemory();
    const before = this.previous;
    let cpuPercent = null, downloadBps = null, uploadBps = null;
    if (cpu && before?.cpu && cpu.count === before.cpu.count) {
      const totalDelta = cpu.total - before.cpu.total;
      const idleDelta = cpu.idle - before.cpu.idle;
      if (totalDelta > 0 && idleDelta >= 0 && idleDelta <= totalDelta) cpuPercent = Math.round(100 * (totalDelta - idleDelta) / totalDelta);
    }
    const adapters = Array.isArray(native?.adapters) ? native.adapters : null;
    const elapsed = before ? (sampledAt - before.sampledAt) / 1000 : 0;
    if (elapsed > 0 && adapters && before.adapters) {
      const previousAdapters = new Map(before.adapters.map((a) => [a.id, a]));
      let received = 0, sent = 0, matched = false;
      for (const adapter of adapters) {
        const prior = previousAdapters.get(adapter.id);
        if (!prior || !counter(adapter.receivedBytes) || !counter(adapter.sentBytes)) continue;
        const rx = adapter.receivedBytes - prior.receivedBytes, tx = adapter.sentBytes - prior.sentBytes;
        if (rx < 0 || tx < 0) continue;
        received += rx; sent += tx; matched = true;
      }
      if (matched) { downloadBps = Math.round(received / elapsed); uploadBps = Math.round(sent / elapsed); }
    }
    const memoryPercent = memory.total > 0 && memory.free >= 0 && memory.free <= memory.total
      ? Math.round(100 * (memory.total - memory.free) / memory.total) : null;
    this.previous = { sampledAt, cpu, adapters };
    this.cached = { sampledAt, cpuPercent, memoryPercent, gpu: native?.gpu || null, downloadBps, uploadBps };
    return this.cached;
  }
}
