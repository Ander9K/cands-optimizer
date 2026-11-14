import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { NetworkEngine, DNS_PROVIDERS } from '../src/engine/network.js';

describe('NetworkEngine', () => {
  let mockExecutor;
  let network;

  beforeEach(() => {
    mockExecutor = {
      executedCommands: [],
      appliedDns: null
    };

    network = new NetworkEngine({
      dnsResolver: async (serverIp, domain) => {
        // Mock resolver returning deterministic latency based on IP
        if (serverIp === '1.1.1.1') return { latencyMs: 12, error: null };
        if (serverIp === '8.8.8.8') return { latencyMs: 18, error: null };
        if (serverIp === '9.9.9.9') return { latencyMs: 25, error: null };
        return { latencyMs: 30, error: null };
      },
      systemExecutor: {
        setDns: (primary, secondary) => {
          mockExecutor.appliedDns = { primary, secondary };
          return true;
        },
        flushDns: () => {
          mockExecutor.executedCommands.push('Clear-DnsClientCache');
          return true;
        }
      }
    });
  });

  test('DNS_PROVIDERS includes Cloudflare, Google, Quad9, OpenDNS, and AdGuard', () => {
    assert.ok(DNS_PROVIDERS.find(p => p.id === 'cloudflare'));
    assert.ok(DNS_PROVIDERS.find(p => p.id === 'google'));
    assert.ok(DNS_PROVIDERS.find(p => p.id === 'quad9'));
    assert.ok(DNS_PROVIDERS.find(p => p.id === 'opendns'));
    assert.ok(DNS_PROVIDERS.find(p => p.id === 'adguard'));
  });

  test('benchmarkDns ranks providers by response latency', async () => {
    const results = await network.benchmarkDns('example.com');
    assert.ok(results.length >= 3);
    assert.strictEqual(results[0].id, 'cloudflare');
    assert.strictEqual(results[0].latencyMs, 12);
    assert.strictEqual(results[1].id, 'google');
    assert.strictEqual(results[1].latencyMs, 18);
  });

  test('setDns applies selected provider to network adapters', async () => {
    const res = await network.setDns('cloudflare');
    assert.strictEqual(res.success, true);
    assert.strictEqual(mockExecutor.appliedDns.primary, '1.1.1.1');
    assert.strictEqual(mockExecutor.appliedDns.secondary, '1.0.0.1');
  });

  test('flushDns executes cache flush', async () => {
    const res = await network.flushDns();
    assert.strictEqual(res.success, true);
    assert.ok(mockExecutor.executedCommands.includes('Clear-DnsClientCache'));
  });
});
