# Nova Optimizer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a complete, standalone, offline Windows Optimizer suite replicating every capability of Rossium Optimizer without key-gating, server verification, or paywalls.

**Architecture:** A high-performance Node.js/Bun engine interacting with Windows native APIs, Registry, WMI/CIM, Event Logs, and system power/timers, paired with a modern dark-mode desktop UI communicating over a local HTTP/WebSocket API.

**Tech Stack:** Node.js (v24+) / Bun, Windows Native Registry & PowerShell Core APIs, Win32 Interop, Vanilla ES6+ Web Components / HTML5 / CSS3.

**Spec:** `docs/superpowers/specs/2026-11-13-nova-optimizer-design.md`

## Global Constraints
- Must run locally with zero cloud telemetry, keys, or licensing servers.
- Every system tweak must record its previous state before modification to ensure 100% reversible rollbacks.
- Anticheat compatibility: no DLL injection into game processes; only Windows-level scheduling, priority, core affinity, and timer resolution.
- All 195 tweaks from the catalog must be supported across the 9 primary categories (*sistema*, *rendimiento*, *cpu*, *latencia*, *servicios*, *privacidad*, *registro*, *personalizacion*, *seguridad*).

## Review Focus
1. Registry types: DWORD, QWORD, SZ, MULTI_SZ, and deletion of nonexistent keys must not crash the executor.
2. Privileged access: When a command requires Administrator privileges, error states must be cleanly caught, surfaced to the UI, and logged without hanging the process.
- Security & CSRF Defense: Local HTTP server must bind exclusively to `127.0.0.1`, generate a per-launch session token, validate `Host` and `Origin` headers, and require `X-Auth-Token` on all mutations.
- Test Isolation: Test suite must use a mock registry / dry-run executor to prevent accidental mutation of the developer's live Windows environment.
3. Service state restoration: Services disabled by a profile must be restored to their exact prior startup type (`Manual`, `Automatic`, etc.) rather than assumed defaults.
4. Active process watcher robustness: Rapid process spawn/exit cycles must not leak timers or leave orphaned affinity masks.
5. Numerical stability in Welch's t-test: Identical pre/post values or zero variance must yield $p = 1.0$ without division-by-zero exceptions.

---

### Task 1: Catalog & State Management Engine

**Files:**
- Create: `src/engine/catalog.json`
- Create: `src/engine/state.js`
- Test: `tests/state.test.js`

**Interfaces:**
- Produces: `StateManager` class with `getState()`, `recordTweakApplied(id, result, originalState)`, `recordTweakReverted(id)`, `getOriginal(id)`, `saveState()`, `loadState()`.
- Produces: `getCatalog()` returning all 195 categorized tweaks.

- [ ] **Step 1: Write the failing test for StateManager and Catalog**

Create `tests/state.test.js` testing loading the catalog, verifying categories, recording an applied tweak with its original registry state, persisting to JSON, and reloading.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/state.test.js`
Expected: FAIL (modules do not exist)

- [ ] **Step 3: Implement `catalog.json` and `src/engine/state.js`**

Port the 195 extracted tweaks into `src/engine/catalog.json`. Implement `StateManager` in `src/engine/state.js` writing to `~/.nova_optimizer_state.json`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/state.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/engine/catalog.json src/engine/state.js tests/state.test.js
git commit -m "feat: add 195-tweak catalog and state persistence engine"
```

---

### Task 2: Windows System & Registry Executor

**Files:**
- Create: `src/engine/executor.js`
- Test: `tests/executor.test.js`

Create `tests/executor.test.js` testing reading registry values, executing dry-run or mock registry modifications, checking value equivalence (`reg_eq`), and verifying rollback states without writing to live Windows system keys.

- [ ] **Step 1: Write the failing test for Executor**

Create `tests/executor.test.js` testing reading registry values, executing dry-run or test registry modifications, checking value equivalence (`reg_eq`), and reverting changes.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/executor.test.js`
Expected: FAIL

- [ ] **Step 3: Implement `src/engine/executor.js`**

Implement handlers for `reg_set`, `svc`, `run`, `reg_set_iface`, `dx_token_apply`, `saved_dword_apply`, and `ac_setting_apply`. Use PowerShell commands for safe registry and service operations, recording original values before writing.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/executor.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/engine/executor.js tests/executor.test.js
git commit -m "feat: implement system and registry tweak executor"
```

---

### Task 3: 1-Click Profile Manager

**Files:**
- Create: `src/engine/profiles.js`
- Test: `tests/profiles.test.js`

**Interfaces:**
- Consumes: `Executor`, `StateManager`
- Produces: `ProfileManager` class with `applyProfile(profileId)`, `getCurrentProfile()`, `restoreFactoryDefaults()`.

- [ ] **Step 1: Write the failing test for ProfileManager**

Create `tests/profiles.test.js` testing applying `gaming`, `competitive`, `ultimate`, `work`, `battery`, and `restore`, ensuring previous mode tweaks are reverted before new mode tweaks are applied.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/profiles.test.js`
Expected: FAIL

- [ ] **Step 3: Implement `src/engine/profiles.js`**

Implement profile definitions with associated tweak lists, power plan switching (`powercfg /setactive`), and seamless switching with automatic rollback of previous mode tweaks.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/profiles.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/engine/profiles.js tests/profiles.test.js
git commit -m "feat: implement 1-click profiles with automatic switching rollback"
```

---

### Task 4: Game Booster & Process Watcher

**Files:**
- Create: `src/engine/game-booster.js`
- Test: `tests/game-booster.test.js`

**Interfaces:**
- Produces: `GameBooster` class with `start()`, `stop()`, `detectGames()`, `boostProcess(pid, config)`, `unboostProcess(pid)`, `setTimerResolution(enable)`.

- [ ] **Step 1: Write the failing test for GameBooster**

Create `tests/game-booster.test.js` testing game process detection from a simulated list, process priority calculation, core affinity mask generation, and timer resolution toggling.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/game-booster.test.js`
Expected: FAIL

- [ ] **Step 3: Implement `src/engine/game-booster.js`**

Implement process scanning (checking for Roblox, Valorant, CS2, Fortnite, Steam games, etc.), priority elevation, CPU core affinity assignment, 0.5 ms timer resolution via `ntdll`/`timeBeginPeriod`, and memory working-set trimming.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/game-booster.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/engine/game-booster.js tests/game-booster.test.js
git commit -m "feat: implement game booster, core affinity, and 0.5ms timer engine"
```

---

### Task 5: Deep System & Cache Cleaner

**Files:**
- Create: `src/engine/cleaner.js`
- Test: `tests/cleaner.test.js`

**Interfaces:**
- Produces: `SystemCleaner` class with `scanTargets()`, `cleanTargets(selectedIds)`.

- [ ] **Step 1: Write the failing test for SystemCleaner**

Create `tests/cleaner.test.js` testing target scanning (size calculation) and cleaning logic across temp files, shader caches, and browser cache paths.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/cleaner.test.js`
Expected: FAIL

- [ ] **Step 3: Implement `src/engine/cleaner.js`**

Implement file scanning and deletion across: `user_temp`, `windows_temp`, `dx_cache`, `nvidia_cache`, `amd_cache`, `chrome`, `edge`, `brave`, `firefox`, `discord_cache`, `steam_web`, `epic_web`, and `crash_dumps`. Return bytes freed and errors gracefully if files are currently in use.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/cleaner.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/engine/cleaner.js tests/cleaner.test.js
git commit -m "feat: implement deep system, shader, and application cache cleaner"
```

---

### Task 6: Network & DNS Benchmark Engine

**Files:**
- Create: `src/engine/network.js`
- Test: `tests/network.test.js`

**Interfaces:**
- Produces: `NetworkEngine` class with `benchmarkDns()`, `setDns(providerId)`, `flushDnsCache()`, `measureBufferbloat()`.

- [ ] **Step 1: Write the failing test for NetworkEngine**

Create `tests/network.test.js` testing DNS response measurement for Cloudflare, Google, Quad9, and verify DNS configuration payload generation.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/network.test.js`
Expected: FAIL

- [ ] **Step 3: Implement `src/engine/network.js`**

Implement DNS query benchmarking using Node `dns.promises.resolve`, 1-click adapter DNS configuration via PowerShell `Set-DnsClientServerAddress`, and `Clear-DnsClientCache`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/network.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/engine/network.js tests/network.test.js
git commit -m "feat: implement DNS benchmark, changer, and network latency engine"
```

---

### Task 7: Hardware & Crash Diagnostics Scanner

**Files:**
- Create: `src/engine/diagnostics.js`
- Test: `tests/diagnostics.test.js`

**Interfaces:**
- Produces: `DiagnosticsScanner` class with `scanHardware()`, `scanEventLogs()`, `detectSoftwareConflicts()`.

- [ ] **Step 1: Write the failing test for DiagnosticsScanner**

Create `tests/diagnostics.test.js` testing hardware parsing (CPU, GPU, RAM channels), Event Log filtering for BSOD/WHEA/TDR, and conflict detection logic.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/diagnostics.test.js`
Expected: FAIL

- [ ] **Step 3: Implement `src/engine/diagnostics.js`**

Implement WMI/CIM queries for hardware specifications, Windows Event Log queries (`Get-WinEvent`) for BSODs (Event 1001), WHEA errors (Event 1, 17, 18, 19), and GPU TDR crashes (Event 4101), plus conflict analysis (multiple antivirus / overlapping overlays).

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/diagnostics.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/engine/diagnostics.js tests/diagnostics.test.js
git commit -m "feat: implement hardware, BSOD, WHEA, and conflict diagnostics scanner"
```

---

### Task 8: Lab Mode A/B Benchmark with Welch's t-test

**Files:**
- Create: `src/engine/lab.js`
- Test: `tests/lab.test.js`

**Interfaces:**
- Produces: `LabEngine` class with `runBenchmarkBatch(iterations)`, `compareBatches(batchBefore, batchAfter)`.

- [ ] **Step 1: Write the failing test for LabEngine**

Create `tests/lab.test.js` testing mean, standard deviation, Welch's t-statistic, degrees of freedom, and p-value calculation for both distinct and identical distributions.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/lab.test.js`
Expected: FAIL

- [ ] **Step 3: Implement `src/engine/lab.js`**

Implement high-resolution CPU timing benchmarks (`performance.now()`), statistical Welch's t-test calculation, and verdict generation ("Significant Gain ($p < 0.05$)" vs "Placebo / Noise").

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/lab.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/engine/lab.js tests/lab.test.js
git commit -m "feat: implement A/B lab benchmark with Welch t-test statistical analysis"
```

---

### Task 9: Aim & Warm-up Utilities

**Files:**
- Create: `src/engine/aim-tools.js`
- Test: `tests/aim-tools.test.js`

**Interfaces:**
- Produces: `AimTools` with `convertSensitivity(fromGame, toGame, sens, dpi)`, `calculateCm360(game, sens, dpi)`.

- [ ] **Step 1: Write the failing test for AimTools**

Create `tests/aim-tools.test.js` testing sensitivity conversion factors and cm/360° calculations across Valorant, CS2, Fortnite, Apex Legends, and Overwatch.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/aim-tools.test.js`
Expected: FAIL

- [ ] **Step 3: Implement `src/engine/aim-tools.js`**

Implement m_yaw sensitivity factors, cm/360 calculations, and interactive reaction/aim test definitions.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/aim-tools.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/engine/aim-tools.js tests/aim-tools.test.js
git commit -m "feat: implement aim tools and cross-game sensitivity converter"
```

---

### Task 10: Complete Desktop Application GUI & REST API

**Files:**
- Create: `src/server.js`
- Create: `src/ui/index.html`
- Create: `src/ui/app.js`
- Create: `src/ui/style.css`
- Create: `start.bat`
- Test: `tests/server.test.js`

**Interfaces:**
- Produces: Integrated desktop HTTP server on `http://localhost:54321` exposing REST API endpoints for all engine features and serving a responsive dark-theme dashboard.
- Produces: `start.bat` for 1-click startup with optional UAC elevation.

- [ ] **Step 1: Write the failing test for the Server API**

Create `tests/server.test.js` testing REST endpoints: `/api/status`, `/api/catalog`, `/api/profiles`, `/api/diagnostics`, `/api/cleaner/scan`, `/api/network/dns`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/server.test.js`
Expected: FAIL

- [ ] **Step 3: Implement `src/server.js` and Desktop UI in `src/ui/`**

Build the REST server and UI containing:
- Sidebar with Dashboard, 1-Click Modes, Tweaks Catalog, Game Booster, Cleaner, Network & DNS, Lab Benchmark, Aim Warm-up, and History & Rollback.
- Dynamic search, category filters, and live toggle switches for all 195 tweaks.
- Interactive Aim and Reaction tests directly in the browser UI.
- Create `start.bat` to launch the server and automatically open the application.

- [ ] **Step 4: Run tests to verify all tests pass**

Run: `node --test tests/*.test.js`
Expected: ALL PASS

- [ ] **Step 5: Commit and Final Smoke Test**

```bash
git add src/server.js src/ui/ start.bat tests/server.test.js
git commit -m "feat: build full dark-mode desktop GUI and integrated server"
```
