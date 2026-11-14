import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { NetworkEngine, summarizeLatency, bufferbloatGrade, buildNetworkFindings } from '../src/engine/network.js';

describe('summarizeLatency', () => {
  test('computes avg/min/max/p95/jitter/loss from samples with a lost packet', () => {
    const s = summarizeLatency([10, 20, 30, 40, null]);
    assert.equal(s.sent, 5);
    assert.equal(s.received, 4);
    assert.equal(s.lossPct, 20);
    assert.equal(s.avg, 25);
    assert.equal(s.min, 10);
    assert.equal(s.max, 40);
    assert.equal(s.p95, 40);
    assert.equal(s.jitter, 10);
  });

  test('counts latency spikes and outages of 3+ consecutive lost packets', () => {
    const s = summarizeLatency([20, 21, 20, null, null, null, 22, 300, 21]);
    assert.equal(s.outages, 1);
    assert.equal(s.peaks, 1);
    assert.equal(s.lossPct, 33.3);
  });

  test('two lost packets in a row are not an outage', () => {
    assert.equal(summarizeLatency([20, null, null, 20]).outages, 0);
  });

  test('all packets lost yields null stats and 100% loss', () => {
    const s = summarizeLatency([null, null]);
    assert.equal(s.avg, null);
    assert.equal(s.p95, null);
    assert.equal(s.lossPct, 100);
  });

  test('empty input does not divide by zero', () => {
    const s = summarizeLatency([]);
    assert.equal(s.sent, 0);
    assert.equal(s.lossPct, 0);
    assert.equal(s.avg, null);
  });
});

describe('NetworkEngine.measureLatency', () => {
  test('probes the provider primary IP on port 443 `count` times', async () => {
    const calls = [];
    const net = new NetworkEngine({ tcpProbe: async (host, port) => { calls.push([host, port]); return 12; } });
    const r = await net.measureLatency('cloudflare', { count: 5 });
    assert.equal(r.samples.length, 5);
    assert.deepEqual(calls[0], ['1.1.1.1', 443]);
    assert.equal(r.summary.avg, 12);
  });

  test('waits intervalMs between probes but not after the last', async () => {
    const net = new NetworkEngine({ tcpProbe: async () => 5 });
    const t0 = Date.now();
    await net.measureLatency('google', { count: 3, intervalMs: 40 });
    const elapsed = Date.now() - t0;
    assert.ok(elapsed >= 75 && elapsed < 200, `elapsed ${elapsed}`);
  });

  test('rejects an unknown provider', async () => {
    const net = new NetworkEngine({ tcpProbe: async () => 5 });
    await assert.rejects(() => net.measureLatency('nope', { count: 1 }), /not found/i);
  });
});

describe('bufferbloat', () => {
  test('grades by latency increase under load', () => {
    assert.equal(bufferbloatGrade(2), 'A+');
    assert.equal(bufferbloatGrade(20), 'A');
    assert.equal(bufferbloatGrade(50), 'B');
    assert.equal(bufferbloatGrade(150), 'C');
    assert.equal(bufferbloatGrade(300), 'D');
    assert.equal(bufferbloatGrade(900), 'F');
  });

  test('measures idle vs loaded latency and always stops the download load', async () => {
    let loading = false;
    let stopped = false;
    const net = new NetworkEngine({
      tcpProbe: async () => (loading ? 80 : 20),
      loadGenerator: { start: () => { loading = true; return { bytes: () => 5_000_000, stop: async () => { loading = false; stopped = true; return { mbps: 100 }; } }; } }
    });
    const r = await net.measureBufferbloat('cloudflare', { idleCount: 4, loadedCount: 4, rampMs: 0 });
    assert.equal(r.success, true);
    assert.equal(r.idleAvg, 20);
    assert.equal(r.loadedAvg, 80);
    assert.equal(r.increaseMs, 60);
    assert.equal(r.grade, 'C');
    assert.equal(r.mbps, 100);
    assert.equal(stopped, true);
  });

  test('fails cleanly (and stops the load) when no download traffic could be generated', async () => {
    let stopped = false;
    const net = new NetworkEngine({
      tcpProbe: async () => 20,
      loadGenerator: { start: () => ({ bytes: () => 0, stop: async () => { stopped = true; return { mbps: 0 }; } }) }
    });
    const r = await net.measureBufferbloat('cloudflare', { idleCount: 2, loadedCount: 2, rampMs: 0 });
    assert.equal(r.success, false);
    assert.match(r.error, /descarga/i);
    assert.equal(stopped, true);
  });
});

describe('network audit findings', () => {
  const base = { adapters: [{ name: 'Ethernet', wifi: false, speedMbps: 1000 }], dns: ['1.1.1.1', '1.0.0.1'], vpn: [] };

  test('a healthy wired setup with a public DNS reports a single ok finding', () => {
    const f = buildNetworkFindings(base);
    assert.equal(f.length, 2);
    assert.ok(f.every((x) => x.level === 'ok'));
  });

  test('flags Wi-Fi', () => {
    const f = buildNetworkFindings({ ...base, adapters: [{ name: 'Wi-Fi', wifi: true, speedMbps: 866 }] });
    assert.ok(f.some((x) => x.level === 'warn' && /Wi-?Fi/.test(x.text)));
  });

  test('flags a wired link negotiating below 1 Gbps', () => {
    const f = buildNetworkFindings({ ...base, adapters: [{ name: 'Ethernet', wifi: false, speedMbps: 100 }] });
    assert.ok(f.some((x) => x.level === 'warn' && /100 Mbps/.test(x.text)));
  });

  test('suggests measuring DNS when the ISP/router DNS is in use', () => {
    const f = buildNetworkFindings({ ...base, dns: ['192.168.1.1'] });
    assert.ok(f.some((x) => x.level === 'info' && /192\.168\.1\.1/.test(x.text)));
  });

  test('flags an active VPN adapter', () => {
    const f = buildNetworkFindings({ ...base, vpn: ['WireGuard Tunnel'] });
    assert.ok(f.some((x) => x.level === 'warn' && /VPN/.test(x.text)));
  });

  test('reports a problem when there is no physical adapter up', () => {
    const f = buildNetworkFindings({ adapters: [], dns: [], vpn: [] });
    assert.equal(f[0].level, 'bad');
  });

  test('auditNetwork reads from the injected source', async () => {
    const net = new NetworkEngine({ auditSource: async () => base });
    const r = await net.auditNetwork();
    assert.equal(r.adapters[0].name, 'Ethernet');
    assert.ok(Array.isArray(r.findings));
  });
});
