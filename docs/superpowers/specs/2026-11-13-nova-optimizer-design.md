# Nova Optimizer - Design Specification

**Date:** 2026-11-13  
**Status:** Approved  
**Author:** Assistant & Ander2K  

---

## 1. Intent & Overview

Nova Optimizer is a comprehensive, open, standalone Windows optimization and latency-reduction utility. It reproduces and enhances all features found in proprietary Windows optimizers (specifically reverse-engineered from Rossium Optimizer v18.6.1), completely eliminating key-verification servers, paywalls, and Discord restrictions.

The tool provides gamers and power users with:
1. Automated game-detection boosting (high priority, core affinity, 0.5 ms timer resolution, background app throttling).
2. A comprehensive 195+ tweak database with granular rollback tracking.
3. 1-click situational profiles (*Gaming*, *Competitivo*, *Ultimate*, *Trabajo*, *Batería*, *Restaurar*).
4. Deep cache and shader cleanup (DirectX, NVIDIA, AMD, browsers, temporary files).
5. Network latency diagnostics and a 1-click DNS benchmark/switcher.
6. A scientific A/B Lab Mode using Welch's t-test ($p < 0.05$) to distinguish genuine performance gains from placebo.
7. Diagnostics for hardware errors, BSODs, WHEA logs, and TDR driver crashes.
8. Integrated aim, reaction, and mouse sensitivity warm-up tools.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **100% Reversible:** Every registry change, service reconfiguration, and BCD tweak records its previous state before modification, allowing 1-click total system restoration.
- **Full Catalog Feature Parity:** Implement all 195 tweaks categorized into *Sistema*, *Rendimiento*, *CPU*, *Latencia*, *Servicios*, *Privacidad*, *Registro*, *Personalización*, and *Seguridad*.
- **Autonomous Game Booster:** Automatically detect games from Steam, Epic, Riot, EA, Xbox, Battle.net, and standalone executables (e.g., Roblox, Valorant, CS2), applying CPU priority, core affinity, 0.5 ms timer resolution, and memory cleaning while running.
- **Scientific A/B Benchmarking:** Built-in benchmarking engine running 15 pre- and 15 post-tweak samples, computing Welch's t-test to report mathematical confidence.
- **Offline & Self-Contained:** Runs entirely locally without network telemetry, licenses, or keys.

### Non-Goals
- Proprietary licensing, key-gating, or Discord authentication.
- Kernel driver injection into game binaries (must remain 100% anticheat-safe for Vanguard, EAC, BattleEye, VAC, and FACEIT).

### Anti-Goals
- Blindly applying aggressive tweaks that break Windows Update, printing, or audio without explicit user consent.
- Non-reversible system destruction (every tweak must have an explicit revert action).

---

## 3. Architecture & Subsystems

```
- **Test Isolation:** Unit and integration tests must run in isolated mock/dry-run mode without mutating the host machine's live registry, BCD, or services.
- **Local Daemon Security:** When running elevated, the local HTTP API must prevent CSRF and DNS rebinding attacks by:
  1. Binding strictly to `127.0.0.1` (never `0.0.0.0`).
  2. Generating a cryptographically random per-process session token required via `X-Auth-Token` on all mutation endpoints.
  3. Enforcing strict `Host` and `Origin` header validation against `127.0.0.1:<port>` / `localhost:<port>`.
  4. Enforcing `Content-Type: application/json` on all state-altering requests.
┌─────────────────────────────────────────────────────────────┐
│                 Nova Optimizer Desktop UI                   │
│   (Dashboard, Modes, Catalog, Game Center, Cleaner, DNS,   │
│             Lab Bench, Aim Tools, History/Rollback)         │
└──────────────────────────────┬──────────────────────────────┘
                               │ HTTP / WebSocket REST API
┌──────────────────────────────┴──────────────────────────────┐
│                    Nova Optimizer Core                      │
├──────────────────────────────┬──────────────────────────────┤
│ Tweak & State Engine         │ Game Booster & Watcher       │
│ - 195 Catalog Definitions    │ - Active Process Detection   │
│ - Registry (HKCU/HKLM)       │ - Core Pinning & Priority    │
│ - Services, BCD, Tasks       │ - 0.5ms Timer Resolution     │
│ - Full Undo & Backups        │ - RAM Working Set Trim       │
├──────────────────────────────┼──────────────────────────────┤
│ System Cleaner               │ Network & DNS Engine         │
│ - DirectX / NVIDIA / AMD     │ - DNS Speed Benchmark       │
│ - User/System Temp           │ - 1-Click DNS Config         │
│ - Browser & App Caches       │ - Bufferbloat Diagnostics    │
├──────────────────────────────┼──────────────────────────────┤
│ Hardware & Health Monitor    │ Lab Benchmarking Engine      │
│ - WMI/CIM System Scan        │ - 15-Run Sample Collector    │
│ - Event Log Crash Analysis   │ - Welch's t-test (p < 0.05)  │
│ - WHEA / BSOD / TDR Checks   │ - Statistical Gain Proof     │
└──────────────────────────────┴──────────────────────────────┘
```

### 3.1 Tweak & State Engine
- **Catalog:** 195 tweaks organized by category and risk level (`basic`, `medium`, `high`).
- **Actions:**
  - `reg_set`: Set registry key/value (DWORD, QWORD, SZ, MULTI_SZ).
  - `svc`: Configure Windows services (`disabled`, `manual`, `auto`, `stop`).
  - `run`: Execute powercfg, bcdedit, or PowerShell commands.
  - `reg_set_iface`: Set network adapter registry parameters.
- **State Persistence:** Saved in `~/.nova_optimizer_state.json` recording original states and applied timestamps.

### 3.2 1-Click Modes
- **Gaming:** High performance power plan, disables background throttling, game mode, 0.5 ms timer, disables Xbox Game Bar.
- **Competitivo:** Adds low latency TCP settings, disables FSE, activates core affinities, disables MPO.
- **Ultimate:** Adds BCD dynamic tick disable, platform clock adjustments, deep service trimming.
- **Trabajo:** Balanced power plan, preserves office/search functionality, cleans caches.
- **Batería:** Power saver plan, restores background power throttling, enables idle states.
- **Restaurar (Factory):** Reverts all tweaks applied by any mode back to original Windows defaults.

### 3.3 Game Booster
- Background loop checking active processes every 2 seconds.
- Matches against known catalog of games (Steam, Epic, Riot, Roblox, etc.) or user-custom `.exe` list.
- Triggers on detection:
  - Process priority: Above Normal or High.
  - CPU Affinity: pins game to P-cores or non-core-0.
  - Timer: enforces 0.5 ms (`timeBeginPeriod(1)` / `NtSetTimerResolution(5000, 1)`).
  - Memory: triggers working set trim (`EmptyWorkingSet`).
  - Background apps: sets browser/Discord processes to Efficiency/Idle mode.
- Triggers on game exit: restores original priorities and timer resolution.

### 3.4 Deep Cleaner
- Targets:
  - User Temp (`%TEMP%`)
  - Windows Temp (`C:\Windows\Temp`)
  - DirectX Shader Cache (`%LOCALAPPDATA%\D3DSCache`)
  - NVIDIA Shader Cache (`%LOCALAPPDATA%\NVIDIA\DXCache`, `GLCache`, `%APPDATA%\NVIDIA\ComputeCache`)
  - AMD Shader Cache (`%LOCALAPPDATA%\AMD\DxCache`, `GLCache`)
  - Chrome, Edge, Brave, Firefox, Discord, Steam Web, Epic Games caches
  - Windows Crash Dumps & Minidumps

### 3.5 Network & DNS Benchmark
- Tests DNS query latency against Cloudflare (1.1.1.1), Google (8.8.8.8), Quad9 (9.9.9.9), OpenDNS (208.67.222.222), and AdGuard (94.140.14.14).
- Applies chosen DNS to all active network adapters via PowerShell / WMI.
- Flushes DNS resolver cache.

### 3.6 A/B Lab Benchmarking
- Measures CPU and timer latency across 15 iterations before optimization.
- Applies candidate tweak.
- Measures 15 iterations after optimization.
- Computes sample means $\bar{X}_1, \bar{X}_2$, variances $s_1^2, s_2^2$, degrees of freedom $df$, t-statistic $t$, and $p$-value via Welch's t-test.
- Displays: "Significant Gain ($p < 0.05$)" vs "No Significant Difference (Placebo)".

### 3.7 Health & Hardware Scanner
- WMI inspection: CPU cores/threads/speed, GPU model/driver version/date, RAM capacity and single vs dual channel detection, SSD vs HDD status, battery health.
- Event Log inspection:
  - BSOD (Event ID 1001)
  - WHEA Hardware Errors (Event IDs 1, 17, 18, 19)
  - GPU TDR driver resets (Event ID 4101)
  - Storage Controller bad blocks (Event ID 7)
- Conflict detection: Multiple active antivirus engines, conflicting overlays.

### 3.8 Aim & Warm-up Utilities
- Reaction Time Test (visual stimulus, millisecond timing).
- Target Aim Practice (flick & tracking accuracy).
- Sensitivity Converter (DPI + in-game sensitivity $\to$ cm/360° across Valorant, CS2, Fortnite, Apex, Overwatch).

---

## 4. UI & Technology Stack

- **Runtime & Engine:** Node.js (v24.18.1 / Bun 1.4.4) with native PowerShell / Windows registry and Win32 interop.
- **Frontend:** Clean, responsive, high-framerate dark-themed desktop GUI served via a high-performance local server with direct browser or native window integration.
- **Zero External Dependencies at Runtime:** Fully functional offline.
