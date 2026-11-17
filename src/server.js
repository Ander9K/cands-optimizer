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
import { SystemTelemetry } from './engine/telemetry.js';
import { graphicsOverview, openNvidiaPanel } from './engine/graphics.js';
import { WindowsToolJournal } from './engine/windows-tool-journal.js';
import { StartupManager } from './engine/windows-startup.js';
import { ScheduledTaskManager } from './engine/windows-tasks.js';
import { AppxManager } from './engine/windows-apps.js';
import { WindowsMaintenance } from './engine/windows-maintenance.js';
import { WindowsServices } from './engine/windows-services.js';
import { WindowsPowerPlans } from './engine/windows-power-plans.js';
import { launchWindowsUtility, openWindowsVolume } from './engine/windows-utilities.js';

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
  const telemetry = options.telemetry || new SystemTelemetry();
  const openGraphicsPanel = options.openGraphicsPanel || openNvidiaPanel;
  const toolJournal = options.toolJournal || new WindowsToolJournal();
  const taskManager = options.taskManager || new ScheduledTaskManager({ journal: toolJournal });
  const startupManager = options.startupManager || new StartupManager({ journal: toolJournal, tasks: taskManager });
  const appxManager = options.appxManager || new AppxManager({ journal: toolJournal });
  const maintenance = options.maintenance || new WindowsMaintenance();
  const serviceManager = options.serviceManager || new WindowsServices({ journal: toolJournal });
  const powerPlans = options.powerPlans || new WindowsPowerPlans({ journal: toolJournal });
  const launchUtility = options.launchUtility || launchWindowsUtility;
  const openVolume = options.openVolume || openWindowsVolume;
  let windowsMutation = false;

  const badRequest = (message) => {
    const error = new Error(message);
    error.statusCode = 400;
    throw error;
  };
  const changeWindows = async (action) => {
    if (windowsMutation) {
      const error = new Error('Otra herramienta de Windows está trabajando. Espera a que termine.');
      error.statusCode = 409;
      throw error;
    }
    windowsMutation = true;
    try { return await action(); }
    finally { windowsMutation = false; }
  };
  const lab = new LabEngine();
  const aim = new AimTools();
  let elevatedProbe;
  const getElevated = () => (elevatedProbe ||= (options.isElevated || isElevated)());
  const requireElevation = async () => {
    if (await getElevated()) return;
    const error = new Error('Abre Cands como administrador para cambiar la configuración de inicio de servicios.');
    error.statusCode = 403;
    throw error;
  };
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

      if (pathname === '/app.js' || pathname === '/windows-tools.js') {
        const js = fs.readFileSync(path.join(uiDir, pathname === '/app.js' ? 'app.js' : 'windows-tools.js'), 'utf8');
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

      // Explicit asset names only: never turn request paths into filesystem paths.
      if (pathname === '/brand/logo.png' || pathname === '/brand/icon.png') {
        const file = pathname === '/brand/logo.png' ? 'logo.png' : 'icon.png';
        const image = fs.readFileSync(path.join(__dirname, '..', 'build', file));
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(image);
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

      if (pathname === '/api/telemetry' && method === 'GET') {
        sendJson(200, await telemetry.read());
        return;
      }

      if (pathname === '/api/graphics' && method === 'GET') {
        sendJson(200, graphicsOverview(getCatalog(), stateManager, await diagnostics.scanHardware()));
        return;
      }

      if (pathname === '/api/graphics/panel' && method === 'POST') {
        const graphics = graphicsOverview(getCatalog(), stateManager, await diagnostics.scanHardware());
        if (!graphics.canOpenPanel) {
          sendJson(400, { success: false, error: 'No se ha detectado una GPU NVIDIA. Abre el panel de tu fabricante desde Windows.' });
          return;
        }
        await openGraphicsPanel();
        sendJson(200, { success: true });
        return;
      }

      if (method === 'GET' && pathname === '/api/windows/startup') {
        sendJson(200, await startupManager.list()); return;
      }
      if (method === 'GET' && pathname === '/api/windows/tasks') {
        sendJson(200, await taskManager.list()); return;
      }
      if (method === 'GET' && pathname === '/api/windows/task') {
        sendJson(200, await taskManager.details(parsedUrl.searchParams.get('id'))); return;
      }
      if (method === 'GET' && pathname === '/api/windows/task/export') {
        sendJson(200, await taskManager.exportTask(parsedUrl.searchParams.get('id'))); return;
      }
      if (method === 'GET' && pathname === '/api/windows/apps') {
        sendJson(200, await appxManager.list()); return;
      }
      if (method === 'GET' && pathname === '/api/windows/info') {
        sendJson(200, await maintenance.info()); return;
      }
      if (method === 'GET' && pathname === '/api/windows/restore-points') {
        sendJson(200, await maintenance.restorePoints()); return;
      }
      if (method === 'GET' && pathname === '/api/windows/recycle-bin') {
        sendJson(200, await maintenance.recycleBin()); return;
      }
      if (method === 'GET' && pathname === '/api/windows/services') {
        sendJson(200, await serviceManager.list()); return;
      }
      if (method === 'GET' && pathname === '/api/windows/power-plans') {
        sendJson(200, await powerPlans.list()); return;
      }
      if (method === 'GET' && pathname === '/api/windows/changes') {
        sendJson(200, { changes: toolJournal.list().map(({ kind, id, label, status, updatedAt }) => ({ kind, id, label, status, updatedAt })) }); return;
      }
      if (method === 'POST' && pathname === '/api/windows/action') {
        const body = await readJson();
        if (!body || typeof body !== 'object' || Array.isArray(body)) badRequest('Solicitud no válida.');
        const { tool, action, id } = body;
        const requireId = () => { if (typeof id !== 'string' || !id || id.length > 8192) badRequest('Identificador no válido.'); };
        const confirm = () => { if (body.confirmed !== true) badRequest('Esta operación requiere confirmación explícita.'); };
        let result;
        if (tool === 'startup' || tool === 'tasks') {
          requireId();
          const manager = tool === 'startup' ? startupManager : taskManager;
          if (action === 'set') {
            if (typeof body.enabled !== 'boolean') badRequest('El estado debe ser verdadero o falso.');
            confirm(); result = await changeWindows(() => manager.setEnabled(id, body.enabled));
          } else if (action === 'restore') {
            confirm(); result = await changeWindows(() => manager.restore(id));
          } else if (tool === 'startup' && action === 'reveal') result = await manager.reveal(id);
          else if (tool === 'tasks' && ['run', 'stop', 'delete'].includes(action)) {
            confirm();
            result = await changeWindows(() => action === 'run' ? taskManager.runTask(id) : action === 'stop' ? taskManager.stopTask(id) : taskManager.deleteTask(id));
          } else badRequest('Acción no permitida.');
        } else if (tool === 'apps') {
          requireId();
          if (action === 'remove') {
            confirm();
            if (body.removeProvisioned !== undefined && typeof body.removeProvisioned !== 'boolean') badRequest('El alcance de desinstalación no es válido.');
            result = await changeWindows(() => appxManager.remove(id, { removeProvisioned: body.removeProvisioned === true }));
          } else if (action === 'store') result = await appxManager.openStore(id);
          else if (action === 'reconcile') result = await changeWindows(() => appxManager.reconcile(id));
          else badRequest('Acción no permitida.');
        } else if (tool === 'services') {
          requireId();
          if (action === 'setStartupType') {
            if (!['automatic', 'delayed', 'manual', 'disabled'].includes(body.startupType)) badRequest('Tipo de inicio no válido.');
            await requireElevation();
            confirm();
            result = await changeWindows(() => serviceManager.setStartupType(id, body.startupType));
          } else if (action === 'restore') {
            confirm();
            await requireElevation();
            result = await changeWindows(() => serviceManager.restore(id));
          } else badRequest('Acción de servicio no permitida.');
        } else if (tool === 'powerPlans') {
          if (action === 'activate') {
            requireId();
            confirm();
            result = await changeWindows(() => powerPlans.activate(id));
          } else if (action === 'restore') {
            confirm();
            result = await changeWindows(() => powerPlans.restore());
          } else badRequest('Acción de plan de energía no permitida.');
        } else if (tool === 'maintenance') {
          confirm();
          if (action === 'createRestorePoint') {
            const description = typeof body.description === 'string' ? body.description.trim() : '';
            if (!description || description.length > 64 || /[\0\r\n]/.test(description)) badRequest('Usa una descripción de entre 1 y 64 caracteres.');
            result = await changeWindows(() => maintenance.createRestorePoint(description));
          } else if (action === 'emptyRecycleBin') result = await changeWindows(() => maintenance.emptyRecycleBin());
          else badRequest('Acción no permitida.');
        } else if (tool === 'utility') {
          if (typeof id !== 'string') badRequest('Utilidad no válida.');
          result = await launchUtility(id);
        } else if (tool === 'volume') {
          requireId();
          const volume = (await maintenance.info()).volumes?.find((v) => v.id === id);
          if (!volume) badRequest('La unidad ya no está disponible.');
          result = await openVolume(volume.root);
        } else badRequest('Herramienta no permitida.');
        sendJson(200, result); return;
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

      if (pathname === '/api/network/optimizers' && method === 'GET') {
        const optimizers = getCatalog().filter((t) => t.network).map((t) => {
          const original = stateManager.getOriginal(t.id);
          return {
            id: t.id, title: t.title, desc: t.desc, tip: t.tip, restart: t.restart,
            group: t.network,
            isApplied: stateManager.isTweakApplied(t.id),
            canRestore: Array.isArray(original) && original.length > 0,
            restoreRequired: stateManager.getAppliedTweaks()[t.id]?.status === 'pending'
          };
        });
        sendJson(200, { optimizers });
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
      sendJson(err.statusCode || 500, { error: err.message });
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
