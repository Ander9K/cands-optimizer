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

describe('Server REST API & Security Shield', () => {
  let serverInstance;
  let port;
  let token;
  let baseUrl;
  let tempDir;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-server-test-'));
    const state = new StateManager(path.join(tempDir, 'state.json'));
    const mockBackend = { registry: {}, services: {}, executedCommands: [] };
    const executor = new Executor(state, { backend: mockBackend });
    const mockDiagnostics = {
      scanHardware: async () => ({ cpu: { name: 'Test CPU', cores: 8 } }),
      scanEventLogs: async () => ({ bsodCount: 0, tdrCount: 0 }),
      detectSoftwareConflicts: async () => ({ overlays: [], hasOverlayConflict: false })
    };

    const mockProcessApi = {
      runningProcesses: [],
      setPriority() {}, setAffinity() {}, setTimer() {}, trimWorkingSet() {}
    };

    const s = await createServer({
      stateManager: state,
      executor,
      port: 0,
      disableBooster: true,
      gameBooster: new GameBooster({ processApi: mockProcessApi }),
      diagnostics: mockDiagnostics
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
});
