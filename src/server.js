import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { StateManager, getCatalog } from './engine/state.js';
import { Executor } from './engine/executor.js';
import { ProfileManager } from './engine/profiles.js';
import { GameBooster } from './engine/game-booster.js';
import { SystemCleaner } from './engine/cleaner.js';
import { NetworkEngine, summarizeLatency } from './engine/network.js';
import { DiagnosticsScanner } from './engine/diagnostics.js';
import { LabEngine } from './engine/lab.js';
import { AimTools } from './engine/aim-tools.js';
import { isElevated } from './engine/system.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uiDir = path.join(__dirname, 'ui');

export async function createServer(options = {}) {
  const token = options.token || crypto.randomBytes(32).toString('hex');
  const stateManager = options.stateManager || new StateManager();
  const executor = options.executor || new Executor(stateManager);
  const profileManager = new ProfileManager(executor, stateManager);
  const gameBooster = options.gameBooster || new GameBooster();
  const cleaner = options.cleaner || new SystemCleaner();
  const network = options.network || new NetworkEngine();
  const diagnostics = options.diagnostics || new DiagnosticsScanner();
  const lab = new LabEngine();
  const aim = new AimTools();
  let elevatedProbe;
  const getElevated = () => (elevatedProbe ||= (options.isElevated || isElevated)());
  let lastHeartbeat = Date.now();
  let watchdog = null;
  if (options.enableWatchdog) {
    const startupTime = Date.now();
    watchdog = setInterval(() => {
      if (Date.now() - startupTime < 30000) return; // 30s initial grace period
      // 10 minutes timeout: allows background gaming without throttling disconnects
      if (Date.now() - lastHeartbeat > 600000) {
        clearInterval(watchdog);
        server.close(() => {
          process.exit(0);
        });
      }
    }, 10000);
  }

  // Restore persisted Game Center settings and profiles, then start the background loop
  const persisted = stateManager.getSettings();
  gameBooster.configure(persisted);
  stateManager.getCustomGames().forEach((g) => gameBooster.addGame(g));
  gameBooster.setEnabled(persisted.autoDetect);
  if (!options.disableBooster) {
    gameBooster.start();
  }
  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = parsedUrl.pathname;
    const method = req.method.toUpperCase();

    // CORS & Host verification
    const host = req.headers.host || '';
    const origin = req.headers.origin || '';

    // DNS rebinding protection
    if (!host.startsWith('127.0.0.1:') && !host.startsWith('localhost:')) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden: Invalid Host header' }));
      return;
    }

    // CSRF Protection for state-altering requests (POST, PUT, DELETE)
    if (['POST', 'PUT', 'DELETE'].includes(method)) {
      if (origin && !origin.startsWith('http://127.0.0.1:') && !origin.startsWith('http://localhost:')) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Forbidden: Cross-origin request rejected' }));
        return;
      }

      const clientToken = req.headers['x-auth-token'];
      if (!clientToken || clientToken !== token) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized: Invalid or missing X-Auth-Token' }));
        return;
      }
    }

    // Helper to read JSON body
    const readJson = () => new Promise((resolve) => {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        try {
          resolve(body ? JSON.parse(body) : {});
        } catch {
          resolve({});
        }
      });
    });

    const sendJson = (statusCode, data) => {
      res.writeHead(statusCode, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      });
      res.end(JSON.stringify(data));
    };

    try {
      // Static UI files
      if (pathname === '/' || pathname === '/index.html') {
        const indexPath = path.join(uiDir, 'index.html');
        let html = fs.readFileSync(indexPath, 'utf8');
        // Inject per-launch token securely into HTML
        html = html.replaceAll('{{CANDS_TOKEN_PLACEHOLDER}}', token);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (pathname === '/app.js') {
        const js = fs.readFileSync(path.join(uiDir, 'app.js'), 'utf8');
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(js);
        return;
      }

      if (pathname === '/style.css') {
        const css = fs.readFileSync(path.join(uiDir, 'style.css'), 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
        res.end(css);
        return;
      }

      // API Endpoints
      if (pathname === '/api/status' && method === 'GET') {
        sendJson(200, {
          status: 'online',
          catalogCount: getCatalog().length,
          appliedCount: Object.keys(stateManager.getAppliedTweaks()).length,
          currentMode: stateManager.getCurrentMode(),
          activeGames: gameBooster.getActiveGameCount(),
          timerBoosted: gameBooster.isTimerBoosted
        });
        return;
      }

      if (pathname === '/api/system' && method === 'GET') {
        sendJson(200, { isAdmin: await getElevated() });
        return;
      }

      if (pathname === '/api/catalog' && method === 'GET') {
        const catalog = getCatalog();
        const applied = stateManager.getAppliedTweaks();
        const enriched = catalog.map(t => ({
          ...t,
          isApplied: Boolean(applied[t.id])
        }));
        sendJson(200, { catalog: enriched });
        return;
      }

      if (pathname === '/api/tweak/apply' && method === 'POST') {
        const { tweakId } = await readJson();
        const result = await executor.applyTweak(tweakId);
        sendJson(200, result);
        return;
      }

      if (pathname === '/api/tweak/revert' && method === 'POST') {
        const { tweakId } = await readJson();
        const result = await executor.revertTweak(tweakId);
        sendJson(200, result);
        return;
      }

      if (pathname === '/api/profiles' && method === 'GET') {
        sendJson(200, {
          profiles: profileManager.getProfilesList(),
          currentMode: stateManager.getCurrentMode()
        });
        return;
      }

      if (pathname === '/api/profile/apply' && method === 'POST') {
        const { profileId } = await readJson();
        const result = await profileManager.applyProfile(profileId);
        sendJson(200, result);
        return;
      }

      if (pathname === '/api/profile/restore' && method === 'POST') {
        const result = await profileManager.restoreFactoryDefaults();
        sendJson(200, result);
        return;
      }

      if (pathname === '/api/booster/status' && method === 'GET') {
        const scan = await gameBooster.scanAndOptimize();
        sendJson(200, {
          ...scan,
          catalog: gameBooster.getGameCatalog(),
          settings: stateManager.getSettings(),
          customGames: gameBooster.getCustomGames(),
          knownCount: gameBooster.getKnownGames().length
        });
        return;
      }

      if (pathname === '/api/booster/settings' && method === 'POST') {
        const body = await readJson();
        const allowed = ['autoDetect', 'autoOptimizeKnown', 'timerBoost'];
        const keys = Object.keys(body);
        if (!keys.length || keys.some((k) => !allowed.includes(k) || typeof body[k] !== 'boolean')) {
          sendJson(400, { error: 'Ajustes no válidos.' });
          return;
        }
        const settings = stateManager.updateSettings(body);
        gameBooster.configure(settings);
        if ('autoDetect' in body) {
          gameBooster.setEnabled(settings.autoDetect);
          if (settings.autoDetect && !options.disableBooster) gameBooster.start();
        }
        sendJson(200, { success: true, settings });
        return;
      }

      if (pathname === '/api/booster/game' && method === 'POST') {
        const { exe } = await readJson();
        const name = typeof exe === 'string' ? exe.trim() : '';
        if (!/^[\w .()+-]{1,80}\.exe$/i.test(name)) {
          sendJson(400, { error: 'Nombre de ejecutable no válido (debe terminar en .exe)' });
          return;
        }
        const added = gameBooster.addGame(name);
        stateManager.addCustomGame(name);
        if (!added) {
          sendJson(409, { error: `${name} ya está en la lista.` });
          return;
        }
        sendJson(200, { success: true, exe: name, catalog: gameBooster.getGameCatalog(), customGames: gameBooster.getCustomGames() });
        return;
      }

      if (pathname === '/api/booster/game/remove' && method === 'POST') {
        const { exe } = await readJson();
        const name = typeof exe === 'string' ? exe.trim() : '';
        const removed = gameBooster.removeGame(name);
        stateManager.removeCustomGame(name);
        if (!removed) {
          sendJson(404, { error: 'Ese juego no está en la lista.' });
          return;
        }
        sendJson(200, { success: true, customGames: gameBooster.getCustomGames() });
        return;
      }

      if (pathname === '/api/cleaner/scan' && method === 'POST') {
        const scan = await cleaner.scanTargets();
        sendJson(200, {
          targets: scan,
          totalBytes: cleaner.getTotalScannedBytes(scan),
          totalMb: (cleaner.getTotalScannedBytes(scan) / (1024 * 1024)).toFixed(1)
        });
        return;
      }

      if (pathname === '/api/cleaner/clean' && method === 'POST') {
        const { targetIds } = await readJson();
        const result = await cleaner.cleanTargets(targetIds || []);
        sendJson(200, result);
        return;
      }

      if (pathname === '/api/network/dns/benchmark' && method === 'GET') {
        const results = await network.benchmarkDns();
        sendJson(200, { results });
        return;
      }

      if (pathname === '/api/network/dns/apply' && method === 'POST') {
        const { providerId } = await readJson();
        const result = await network.setDns(providerId);
        sendJson(200, result);
        return;
      }

      if (pathname === '/api/network/dns/flush' && method === 'POST') {
        const result = await network.flushDns();
        sendJson(200, result);
        return;
      }

      if (pathname === '/api/network/targets' && method === 'GET') {
        sendJson(200, { targets: network.getProviders() });
        return;
      }

      if (pathname === '/api/network/ping' && method === 'POST') {
        const body = await readJson();
        if (!network.getProviders().some((p) => p.id === body.providerId)) {
          sendJson(400, { error: 'Destino no válido.' });
          return;
        }
        const count = Math.min(100, Math.max(1, parseInt(body.count, 10) || 1));
        const intervalMs = Math.min(2000, Math.max(0, parseInt(body.intervalMs, 10) || 0));
        sendJson(200, await network.measureLatency(body.providerId, { count, intervalMs }));
        return;
      }

      if (pathname === '/api/network/stats' && method === 'POST') {
        const { samples } = await readJson();
        const valid = Array.isArray(samples) && samples.length <= 1000 &&
          samples.every((s) => s === null || (typeof s === 'number' && Number.isFinite(s)));
        if (!valid) {
          sendJson(400, { error: 'Muestras no válidas.' });
          return;
        }
        sendJson(200, summarizeLatency(samples));
        return;
      }

      if (pathname === '/api/network/bufferbloat' && method === 'POST') {
        const body = await readJson();
        if (!network.getProviders().some((p) => p.id === body.providerId)) {
          sendJson(400, { error: 'Destino no válido.' });
          return;
        }
        sendJson(200, await network.measureBufferbloat(body.providerId));
        return;
      }

      if (pathname === '/api/network/audit' && method === 'POST') {
        try {
          sendJson(200, await network.auditNetwork());
        } catch (e) {
          sendJson(500, { error: e.message });
        }
        return;
      }

      if (pathname === '/api/diagnostics' && method === 'GET') {
        const [hw, logs, conflicts] = await Promise.all([
          diagnostics.scanHardware(),
          diagnostics.scanEventLogs(),
          diagnostics.detectSoftwareConflicts()
        ]);
        sendJson(200, {
          hardware: hw,
          eventLogs: logs,
          conflicts
        });
        return;
      }

      if (pathname === '/api/lab/benchmark' && method === 'POST') {
        const { iterations } = await readJson();
        const batch = await lab.runBenchmarkBatch(iterations || 15);
        sendJson(200, { batch });
        return;
      }

      if (pathname === '/api/lab/compare' && method === 'POST') {
        const { batchBefore, batchAfter } = await readJson();
        const comparison = lab.compareBatches(batchBefore, batchAfter);
        sendJson(200, comparison);
        return;
      }

      if (pathname === '/api/aim/convert' && method === 'POST') {
        const { fromGame, toGame, sens, dpi } = await readJson();
        const targetSens = aim.convertSensitivity(fromGame, toGame, parseFloat(sens) || 1.0);
        const cm360 = aim.calculateCm360(fromGame, parseFloat(sens) || 1.0, parseInt(dpi, 10) || 800);
        sendJson(200, {
          targetSens: Math.round(targetSens * 1000) / 1000,
          cm360: Math.round(cm360 * 10) / 10
        });
        return;
      }

      if (pathname === '/api/heartbeat' && method === 'GET') {
        lastHeartbeat = Date.now();
        sendJson(200, { ok: true });
        return;
      }

      if (pathname === '/api/shutdown' && method === 'POST') {
        sendJson(200, { shuttingDown: true });
        setTimeout(() => {
          server.close(() => {
            process.exit(0);
          });
        }, 100);
        return;
      }

      // 404
      sendJson(404, { error: 'Not Found' });
    } catch (err) {
      sendJson(500, { error: err.message });
    }
  });

  return new Promise((resolve) => {
    const listenPort = options.port !== undefined ? options.port : 54321;
    server.listen(listenPort, '127.0.0.1', () => {
      const actualPort = server.address().port;
      resolve({
        server,
        port: actualPort,
        token,
        url: `http://127.0.0.1:${actualPort}/?token=${token}`,
        // Releases everything the app changed (game timer) and stops listening.
        close: () => new Promise((done) => {
          clearInterval(watchdog);
          gameBooster.stop();
          server.close(() => done());
          server.closeAllConnections?.();
        })
      });
    });
  });
}

// CLI entry point
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cliPort = process.argv[2] ? parseInt(process.argv[2], 10) : 54321;
  const cliToken = process.argv[3] || undefined;
  const noAutoBrowser = Boolean(process.argv[3]);

  createServer({ port: cliPort, token: cliToken, enableWatchdog: noAutoBrowser }).then(({ url, port }) => {
    console.log(`====================================================`);
    console.log(`   CANDS OPTIMIZER - Standalone Suite Active        `);
    console.log(`   URL: ${url}`);
    console.log(`   Listening on 127.0.0.1:${port} (Strict Loopback) `);
    console.log(`====================================================`);

    if (!noAutoBrowser) {
      try {
        import('node:child_process').then(({ exec }) => {
          exec(`start "" "${url}"`);
        });
      } catch {}
    }
  });
}
