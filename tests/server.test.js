import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createServer } from '../src/server.js';
import { StateManager } from '../src/engine/state.js';
import { Executor } from '../src/engine/executor.js';
import { GameBooster } from '../src/engine/game-booster.js';
import { NetworkEngine } from '../src/engine/network.js';
import { WindowsToolJournal } from '../src/engine/windows-tool-journal.js';

describe('Server REST API & Security Shield', () => {
  let serverInstance;
  let port;
  let token;
  let baseUrl;
  let tempDir;
  let panelLaunches = 0;

  let serviceCalls = [];
  let powerPlanCalls = [];
  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-server-test-'));
    const state = new StateManager(path.join(tempDir, 'state.json'));
    const mockBackend = { registry: {}, services: {}, executedCommands: [] };
    const executor = new Executor(state, { backend: mockBackend });
    const mockDiagnostics = {
      scanHardware: async () => ({ cpu: { name: 'Test CPU', cores: 8 }, gpu: { name: 'NVIDIA test GPU', vendor: 'NVIDIA' } }),
      scanEventLogs: async () => ({ bsodCount: 0, tdrCount: 0 }),
      detectSoftwareConflicts: async () => ({ overlays: [], hasOverlayConflict: false })
    };

    const mockProcessApi = {
      runningProcesses: [],
      setPriority() {}, setAffinity() {}, setTimer() {}, trimWorkingSet() {}
    };

    const fakeNetwork = new NetworkEngine({
      tcpProbe: async () => 15,
      loadGenerator: { start: () => ({ bytes: () => 1000, stop: async () => ({ mbps: 50 }) }) },
      auditSource: async () => ({ adapters: [{ name: 'Ethernet', wifi: false, speedMbps: 1000 }], dns: ['1.1.1.1'], vpn: [] })
    });

    const s = await createServer({
      stateManager: state,
      executor,
      port: 0,
      disableBooster: true,
      gameBooster: new GameBooster({ processApi: mockProcessApi }),
      network: fakeNetwork,
      diagnostics: mockDiagnostics,
      telemetry: { read: async () => ({ sampledAt: 123, cpuPercent: null, memoryPercent: 60, gpu: null, downloadBps: null, uploadBps: null }) },
      openGraphicsPanel: async () => { panelLaunches++; },
      serviceManager: {
        list: async () => ({ items: [{ name: 'ExampleSvc' }], warnings: [] }),
        setStartupType: async (name, startupType) => {
          serviceCalls.push({ name, startupType });
          return { success: true, item: { name, startupType } };
        },
        restore: async (name) => { serviceCalls.push({ name, action: 'restore' }); return { success: true }; }
      },
      powerPlans: {
        list: async () => ({ items: [{ guid: '381b4222-f694-41f0-9685-ff5bb260df2e', name: 'Balanced', active: true }], activeGuid: '381b4222-f694-41f0-9685-ff5bb260df2e' }),
        activate: async (guid) => { powerPlanCalls.push({ action: 'activate', guid }); return { success: true, activeGuid: guid }; },
        restore: async () => { powerPlanCalls.push({ action: 'restore' }); return { success: true, activeGuid: '381b4222-f694-41f0-9685-ff5bb260df2e' }; }
      },
      isElevated: async () => true
    });
    serverInstance = s.server;
    port = s.port;
    token = s.token;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(() => {
    if (serverInstance) serverInstance.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('GET /api/status returns server metadata and token validation', async () => {
    const res = await fetch(`${baseUrl}/api/status`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.status, 'online');
    assert.ok(data.catalogCount >= 195);
  });

  test('GET /api/system reports whether the app runs as administrator', async () => {
    const data = await (await fetch(`${baseUrl}/api/system`)).json();
    assert.deepEqual(data, { isAdmin: true });
  });
  test('service and power-plan routes expose inventories and require explicit confirmation for writes', async () => {
    const services = await (await fetch(`${baseUrl}/api/windows/services`)).json();
    assert.equal(services.items[0].name, 'ExampleSvc');
    const plans = await (await fetch(`${baseUrl}/api/windows/power-plans`)).json();
    assert.equal(plans.activeGuid, '381b4222-f694-41f0-9685-ff5bb260df2e');

    const post = (body) => fetch(`${baseUrl}/api/windows/action`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Auth-Token': token },
      body: JSON.stringify(body)
    });
    assert.equal((await post({ tool: 'services', action: 'setStartupType', id: 'ExampleSvc', startupType: 'disabled' })).status, 400);
    assert.equal((await post({ tool: 'services', action: 'setStartupType', id: 'ExampleSvc', startupType: 'boot', confirmed: true })).status, 400);
    assert.equal(serviceCalls.length, 0);
    const serviceWrite = await post({ tool: 'services', action: 'setStartupType', id: 'ExampleSvc', startupType: 'delayed', confirmed: true });
    assert.equal((await serviceWrite.json()).success, true);
    assert.deepEqual(serviceCalls, [{ name: 'ExampleSvc', startupType: 'delayed' }]);

    assert.equal((await post({ tool: 'powerPlans', action: 'activate', id: '381b4222-f694-41f0-9685-ff5bb260df2e' })).status, 400);
    const planWrite = await post({ tool: 'powerPlans', action: 'activate', id: '381b4222-f694-41f0-9685-ff5bb260df2e', confirmed: true });
    assert.equal((await planWrite.json()).success, true);
    assert.deepEqual(powerPlanCalls, [{ action: 'activate', guid: '381b4222-f694-41f0-9685-ff5bb260df2e' }]);
  });

  test('service startup writes are rejected when Cands is not elevated', async (t) => {
    const state = new StateManager(path.join(tempDir, 'not-admin-state.json'));
    const app = await createServer({
      stateManager: state,
      executor: new Executor(state, { backend: { registry: {}, services: {}, executedCommands: [] } }),
      toolJournal: new WindowsToolJournal(path.join(tempDir, 'not-admin-journal.json')),
      port: 0,
      disableBooster: true,
      isElevated: async () => false
    });
    t.after(() => app.close());
    const response = await fetch(`http://127.0.0.1:${app.port}/api/windows/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Auth-Token': app.token },
      body: JSON.stringify({ tool: 'services', action: 'setStartupType', id: 'ExampleSvc', startupType: 'disabled', confirmed: true })
    });
    assert.equal(response.status, 403);
    assert.match((await response.json()).error, /administrador/i);
  });

  test('graphics changes round-trip through the shared catalog and saved-value restoration', async () => {
    const list = async () => (await (await fetch(`${baseUrl}/api/graphics`)).json()).tweaks;
    const change = async (action) => (await fetch(`${baseUrl}/api/tweak/${action}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Auth-Token': token },
      body: JSON.stringify({ tweakId: 'perf_gamemode' })
    })).json();
    assert.equal((await list()).find((t) => t.id === 'perf_gamemode').isApplied, false);
    assert.equal((await change('apply')).success, true);
    const catalog = (await (await fetch(`${baseUrl}/api/catalog`)).json()).catalog;
    assert.equal(catalog.find((t) => t.id === 'perf_gamemode').isApplied, true);
    assert.equal((await change('revert')).success, true);
    assert.equal((await list()).find((t) => t.id === 'perf_gamemode').isApplied, false);
  });
  test('applying a catalog choice restores the active sibling before taking a new snapshot', async () => {
    const ids = ['taskbar_group_always', 'taskbar_group_never'];
    const change = async (action, tweakId) => (await fetch(`${baseUrl}/api/tweak/${action}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Auth-Token': token },
      body: JSON.stringify({ tweakId })
    })).json();
    const catalog = async () => (await (await fetch(`${baseUrl}/api/catalog`)).json()).catalog;
    try {
      assert.equal((await change('apply', ids[0])).success, true);
      assert.equal((await change('apply', ids[1])).success, true);
      const items = await catalog();
      assert.equal(items.find((item) => item.id === ids[0]).isApplied, false);
      assert.equal(items.find((item) => item.id === ids[1]).isApplied, true);
    } finally {
      const items = await catalog();
      for (const id of ids) if (items.find((item) => item.id === id)?.isApplied) await change('revert', id);
    }
  });

  test('opening a native graphics panel requires authorization before any launcher executes', async () => {
    const denied = await fetch(`${baseUrl}/api/graphics/panel`, { method: 'POST' });
    assert.equal(denied.status, 401);
    assert.equal(panelLaunches, 0);
    const allowed = await fetch(`${baseUrl}/api/graphics/panel`, { method: 'POST', headers: { 'X-Auth-Token': token } });
    assert.equal((await allowed.json()).success, true);
    assert.equal(panelLaunches, 1);
  });

  test('network optimizers share apply/undo state with the catalog and expose backup availability', async () => {
    const list = async () => (await (await fetch(`${baseUrl}/api/network/optimizers`)).json()).optimizers;
    const rows = await list();
    assert.deepEqual(rows.filter((r) => r.group === 'recommended').map((r) => r.id).sort(), ['lat_tcp_autotune', 'lat_tcp_rss']);
    assert.ok(rows.some((r) => r.id === 'cpu_wifi_max_ac' && r.group === 'situational'));
    assert.ok(rows.every((r) => !('apply' in r)), 'native commands must not be sent as UI configuration');
    const change = async (action) => (await fetch(`${baseUrl}/api/tweak/${action}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Auth-Token': token },
      body: JSON.stringify({ tweakId: 'lat_tcp_rss' })
    })).json();
    assert.equal((await change('apply')).success, true);
    const applied = (await list()).find((r) => r.id === 'lat_tcp_rss');
    assert.equal(applied.isApplied, true);
    assert.equal(applied.canRestore, true);
    assert.equal((await change('revert')).success, true);
    assert.equal((await list()).find((r) => r.id === 'lat_tcp_rss').isApplied, false);
  });

  test('rejects mutation requests without valid X-Auth-Token header (CSRF prevention)', async () => {
    const res = await fetch(`${baseUrl}/api/profile/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileId: 'gaming' })
    });

    assert.strictEqual(res.status, 401, 'Must reject unauthenticated mutation with 401');
  });

  test('rejects mutation requests with invalid Origin header (DNS rebinding / cross-origin CSRF)', async () => {
    const res = await fetch(`${baseUrl}/api/profile/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Auth-Token': token,
        'Origin': 'http://malicious-website.com'
      },
      body: JSON.stringify({ profileId: 'gaming' })
    });

    assert.strictEqual(res.status, 403, 'Must reject untrusted origin with 403');
  });

  test('accepts valid authenticated mutation request and applies profile', async () => {
    const res = await fetch(`${baseUrl}/api/profile/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Auth-Token': token,
        'Origin': `http://127.0.0.1:${port}`
      },
      body: JSON.stringify({ profileId: 'gaming' })
    });

    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.profileId, 'gaming');
  });

  test('GET /api/diagnostics returns hardware and health data', async () => {
    const res = await fetch(`${baseUrl}/api/diagnostics`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.ok(data.hardware);
    assert.ok(data.eventLogs);
  });

  test('rejects GET /api/shutdown and requires authenticated POST', async () => {
    const getRes = await fetch(`${baseUrl}/api/shutdown`);
    assert.strictEqual(getRes.status, 404);

    const postRes = await fetch(`${baseUrl}/api/shutdown`, { method: 'POST' });
    assert.strictEqual(postRes.status, 401);
  });

  test('served index.html injects the session token into window.__NOVA_TOKEN__', async () => {
    const res = await fetch(`${baseUrl}/`);
    const html = await res.text();
    assert.ok(html.includes(`window.__NOVA_TOKEN__ = "${token}";`), 'token must be assigned to window.__NOVA_TOKEN__');
    assert.ok(!html.includes('CANDS_TOKEN_PLACEHOLDER'), 'placeholder must not leak');
  });

  test('POST /api/booster/game registers a custom game and requires the token', async () => {
    const denied = await fetch(`${baseUrl}/api/booster/game`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ exe: 'MiJuego.exe' })
    });
    assert.strictEqual(denied.status, 401);

    const bad = await fetch(`${baseUrl}/api/booster/game`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Auth-Token': token },
      body: JSON.stringify({ exe: 'notanexe' })
    });
    assert.strictEqual(bad.status, 400);

    const ok = await fetch(`${baseUrl}/api/booster/game`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Auth-Token': token },
      body: JSON.stringify({ exe: 'MiJuego.exe' })
    });
    assert.strictEqual(ok.status, 200);
    const status = await (await fetch(`${baseUrl}/api/booster/status`)).json();
    assert.ok(status.catalog.includes('MiJuego.exe'));
  });

  describe('network measurement endpoints', () => {
    const post = (p, body, auth = true) => fetch(`${baseUrl}${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(auth ? { 'X-Auth-Token': token } : {}) },
      body: JSON.stringify(body)
    });

    test('GET /api/network/targets lists DNS providers', async () => {
      const data = await (await fetch(`${baseUrl}/api/network/targets`)).json();
      assert.ok(data.targets.some((t) => t.id === 'cloudflare'));
    });

    test('POST /api/network/ping requires the token', async () => {
      assert.equal((await post('/api/network/ping', { providerId: 'cloudflare' }, false)).status, 401);
    });

    test('POST /api/network/ping returns samples and summary, clamping count', async () => {
      const res = await post('/api/network/ping', { providerId: 'cloudflare', count: 5 });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.samples.length, 5);
      assert.equal(data.summary.avg, 15);

      const big = await (await post('/api/network/ping', { providerId: 'cloudflare', count: 100000 })).json();
      assert.equal(big.samples.length, 100);
    });

    test('POST /api/network/ping rejects an unknown provider with 400', async () => {
      assert.equal((await post('/api/network/ping', { providerId: 'nope', count: 1 })).status, 400);
    });

    test('POST /api/network/stats summarises client-collected samples and validates input', async () => {
      const ok = await (await post('/api/network/stats', { samples: [10, 20, null] })).json();
      assert.equal(ok.lossPct, 33.3);
      assert.equal((await post('/api/network/stats', { samples: 'x' })).status, 400);
      assert.equal((await post('/api/network/stats', { samples: new Array(1001).fill(1) })).status, 400);
      assert.equal((await post('/api/network/stats', { samples: [1, 'abc'] })).status, 400);
    });

    test('POST /api/network/bufferbloat returns grade', async () => {
      const data = await (await post('/api/network/bufferbloat', { providerId: 'cloudflare' })).json();
      assert.equal(data.success, true);
      assert.equal(data.grade, 'A+');
    });

    test('POST /api/network/audit returns findings', async () => {
      const data = await (await post('/api/network/audit', {})).json();
      assert.ok(data.findings.length > 0);
    });
  });

  describe('game center settings and profiles', () => {
    const post = (p, body, auth = true) => fetch(`${baseUrl}${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(auth ? { 'X-Auth-Token': token } : {}) },
      body: JSON.stringify(body)
    });
    const stateFile = () => JSON.parse(fs.readFileSync(path.join(tempDir, 'state.json'), 'utf8'));

    test('GET /api/booster/status exposes settings, detected games and profiles', async () => {
      const data = await (await fetch(`${baseUrl}/api/booster/status`)).json();
      assert.deepEqual(data.settings, { autoDetect: true, autoOptimizeKnown: true, timerBoost: true });
      assert.ok(Array.isArray(data.detected));
      assert.ok(Array.isArray(data.customGames));
      assert.ok(data.knownCount > 5);
    });

    test('POST /api/booster/settings requires the token', async () => {
      assert.equal((await post('/api/booster/settings', { timerBoost: false }, false)).status, 401);
    });

    test('POST /api/booster/settings validates input', async () => {
      assert.equal((await post('/api/booster/settings', { timerBoost: 'yes' })).status, 400);
      assert.equal((await post('/api/booster/settings', { nope: true })).status, 400);
      assert.equal((await post('/api/booster/settings', {})).status, 400);
    });

    test('POST /api/booster/settings applies, returns and persists the new settings', async () => {
      const res = await post('/api/booster/settings', { timerBoost: false, autoOptimizeKnown: false });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.settings.timerBoost, false);
      assert.equal(data.settings.autoOptimizeKnown, false);
      assert.equal(data.settings.autoDetect, true);
      assert.equal(stateFile().settings.timerBoost, false);
      const status = await (await fetch(`${baseUrl}/api/booster/status`)).json();
      assert.equal(status.settings.autoOptimizeKnown, false);
      await post('/api/booster/settings', { timerBoost: true, autoOptimizeKnown: true });
    });

    test('added games are persisted and can be removed', async () => {
      const add = await post('/api/booster/game', { exe: 'Persistente.exe' });
      assert.equal(add.status, 200);
      assert.ok(stateFile().customGames.includes('Persistente.exe'));
      const dup = await post('/api/booster/game', { exe: 'persistente.EXE' });
      assert.equal(dup.status, 409);

      assert.equal((await post('/api/booster/game/remove', { exe: 'Persistente.exe' }, false)).status, 401);
      const rm = await post('/api/booster/game/remove', { exe: 'persistente.exe' });
      assert.equal(rm.status, 200);
      assert.ok(!stateFile().customGames.includes('Persistente.exe'));
      assert.equal((await post('/api/booster/game/remove', { exe: 'persistente.exe' })).status, 404);
    });
  });
});
