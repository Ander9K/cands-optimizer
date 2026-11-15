import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../src/server.js';
import { StateManager } from '../src/engine/state.js';
import { Executor } from '../src/engine/executor.js';
import { GameBooster } from '../src/engine/game-booster.js';

test('close() releases the game timer and stops accepting connections', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-life-'));
  const state = new StateManager(path.join(dir, 'state.json'));
  const api = {
    runningProcesses: [{ pid: 1, name: 'RobloxPlayerBeta.exe' }],
    timer: 1.0,
    setPriority() {}, setAffinity() {}, trimWorkingSet() {},
    setTimer(r) { this.timer = r; }
  };
  const s = await createServer({
    stateManager: state,
    executor: new Executor(state, { backend: { registry: {}, services: {}, executedCommands: [] } }),
    gameBooster: new GameBooster({ processApi: api }),
    port: 0,
    disableBooster: true,
    isElevated: async () => false
  });
  const base = `http://127.0.0.1:${s.port}`;
  await (await fetch(`${base}/api/booster/status`)).json(); // scan -> boosts the game
  assert.equal(api.timer, 0.5);

  await s.close();

  assert.equal(api.timer, 1.0, 'timer must be back to default');
  await assert.rejects(fetch(`${base}/api/status`), 'server must be closed');
  fs.rmSync(dir, { recursive: true, force: true });
});
