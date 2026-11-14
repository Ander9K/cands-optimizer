// Cands Optimizer Frontend Application

const token = window.__NOVA_TOKEN__ || '';

function escapeHtml(str) {
  if (typeof str !== 'string') return String(str ?? '');
  return str.replace(/[&<>"']/g, (m) => {
    switch (m) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      case "'": return '&#39;';
      default: return m;
    }
  });
}
// Toast System (Replaces browser alert)
function showToast(title, message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  const icon = type === 'success' ? '✅' : (type === 'error' ? '🛑' : 'ℹ️');

  toast.innerHTML = `
    <span style="font-size:20px;">${icon}</span>
    <div style="display:flex; flex-direction:column; gap:2px;">
      <strong style="font-size:13.5px;">${title}</strong>
      <span style="font-size:12.5px; color:var(--text-muted);">${message}</span>
    </div>
  `;

  container.appendChild(toast);

  setTimeout(() => {
    toast.style.transition = 'opacity 0.3s, transform 0.3s';
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(60px)';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// Modal Dialog System (Replaces browser confirm)
function showConfirm(title, message, onConfirm) {
  const modal = document.getElementById('confirm-modal');
  const titleEl = document.getElementById('modal-title');
  const msgEl = document.getElementById('modal-message');
  const btnConfirm = document.getElementById('modal-btn-confirm');
  const btnCancel = document.getElementById('modal-btn-cancel');

  titleEl.textContent = title;
  msgEl.textContent = message;
  modal.classList.add('open');

  const cleanup = () => {
    modal.classList.remove('open');
    btnConfirm.onclick = null;
    btnCancel.onclick = null;
  };

  btnCancel.onclick = () => cleanup();
  btnConfirm.onclick = () => {
    cleanup();
    if (typeof onConfirm === 'function') onConfirm();
  };
}

// Audio Synth Feedback (Web Audio API)
const audioCtx = (typeof window.AudioContext !== 'undefined' || typeof window.webkitAudioContext !== 'undefined')
  ? new (window.AudioContext || window.webkitAudioContext)()
  : null;

function playTone(freq, type = 'sine', duration = 0.1) {
  if (!audioCtx) return;
  try {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    gain.gain.setValueAtTime(0.12, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  } catch {}
}

// HTTP helper with auth headers
async function api(path, method = 'GET', body = null) {
  const options = {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Auth-Token': token
    }
  };
  if (body) {
    options.body = JSON.stringify(body);
  }
  const res = await fetch(path, options);
  return res.json();
}

// Global State
let allTweaks = [];
let currentCategory = 'all';
let searchQuery = '';
let labBeforeData = null;
let labAfterData = null;

// Tab Navigation
document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-view').forEach(v => v.classList.remove('active'));

    btn.classList.add('active');
    const tabId = btn.getAttribute('data-tab');
    const targetView = document.getElementById(`view-${tabId}`);
    if (targetView) targetView.classList.add('active');

    // Update topbar title
    document.getElementById('page-title').innerHTML = btn.innerHTML;

    // Trigger tab-specific loads
    if (tabId === 'catalog') renderCatalog();
    if (tabId === 'modes') loadModes();
    if (tabId === 'gamecenter') loadGameCenter();
    if (tabId === 'cleaner') loadCleaner();
  });
});

// 1. Status & Telemetry Gauges
async function loadStatus() {
  try {
    const status = await api('/api/status');
    const applied = status.appliedCount || 0;
    const total = status.catalogCount || 229;

    document.getElementById('stat-applied-tweaks').textContent = applied;
    document.getElementById('badge-total-tweaks').textContent = total;

    // Mode in Topbar
    if (status.currentMode) {
      document.getElementById('topbar-current-mode').textContent = `Modo: ${status.currentMode.id.toUpperCase()}`;
    } else {
      document.getElementById('topbar-current-mode').textContent = 'Modo: Estándar';
    }

    // Timer status
    const timerText = status.timerBoosted ? 'Temporizador: 0.5 ms (Turbo)' : 'Temporizador: 1.0 ms';
    document.getElementById('global-timer-status').textContent = timerText;

    // Update Telemetry SVG Gauges (Circumference = 2 * PI * 30 = 188.5)
    const C = 188.5;

    // 1) Tweaks Gauge
    const tweaksPct = Math.min(1, applied / total);
    const tweaksOffset = C * (1 - tweaksPct);
    const tweaksCircle = document.getElementById('gauge-tweaks-circle');
    if (tweaksCircle) tweaksCircle.style.strokeDashoffset = tweaksOffset;
    document.getElementById('gauge-tweaks-val').textContent = applied;

    // 2) Timer Gauge
    const timerCircle = document.getElementById('gauge-timer-circle');
    if (timerCircle) {
      if (status.timerBoosted) {
        timerCircle.style.strokeDashoffset = 0; // 100% full turbo
        document.getElementById('gauge-timer-val').textContent = '0.5ms';
        document.getElementById('gauge-timer-desc').textContent = 'Turbo Gaming';
      } else {
        timerCircle.style.strokeDashoffset = C * 0.5; // 50%
        document.getElementById('gauge-timer-val').textContent = '1.0ms';
        document.getElementById('gauge-timer-desc').textContent = 'Estándar';
      }
    }
  } catch (e) {
    console.error('Failed to load status:', e);
  }
}

async function loadDiagnostics() {
  try {
    const diag = await api('/api/diagnostics');
    const hw = diag.hardware;
    if (hw) {
      document.getElementById('hw-cpu-name').textContent = hw.cpu?.name || 'CPU';
      document.getElementById('hw-cpu-cores').textContent = `${hw.cpu?.cores || '-'} núcleos / ${hw.cpu?.threads || '-'} hilos`;
      document.getElementById('hw-gpu-name').textContent = hw.gpu?.name || 'GPU';
      document.getElementById('hw-gpu-driver').textContent = `Driver: ${hw.gpu?.driverVersion || '-'}`;
      document.getElementById('hw-ram-total').textContent = `${hw.totalRamGB || '-'} GB`;
      document.getElementById('hw-ram-channel').textContent = hw.ramChannels || '-';
      const disk = hw.disks && hw.disks[0];
      if (disk) {
        document.getElementById('hw-disk-name').textContent = disk.model || 'Disco Principal';
        document.getElementById('hw-disk-type').textContent = `${disk.mediaType || 'SSD'} - ${disk.sizeGB || '-'} GB`;
      }
    }
    const alertsBox = document.getElementById('diagnostics-alerts');
    alertsBox.innerHTML = '';

    let healthScore = 95;

    if (hw.recommendations && hw.recommendations.length > 0) {
      hw.recommendations.forEach(r => {
        healthScore -= 10;
        const div = document.createElement('div');
        div.className = 'alert alert-warning';
        div.innerHTML = `<span>⚠️</span> <div>${r}</div>`;
        alertsBox.appendChild(div);
      });
    }

    if (diag.conflicts && diag.conflicts.hasOverlayConflict) {
      healthScore -= 15;
      const div = document.createElement('div');
      div.className = 'alert alert-danger';
      div.innerHTML = `<span>🛑</span> <div>${diag.conflicts.warning} (${diag.conflicts.overlays.join(', ')})</div>`;
      alertsBox.appendChild(div);
    }

    const logs = diag.eventLogs;
    if (logs && (logs.bsodCount > 0 || logs.tdrCount > 0)) {
      healthScore -= 15;
      const div = document.createElement('div');
      div.className = 'alert alert-danger';
      div.innerHTML = `<span>⚠️</span> <div>Se detectaron ${logs.bsodCount} pantallazos azules (BSOD) y ${logs.tdrCount} reinicios de GPU (TDR) en los últimos 14 días.</div>`;
      alertsBox.appendChild(div);
    }

    if (alertsBox.children.length === 0) {
      alertsBox.innerHTML = '<div class="alert alert-success"><span>✅</span> <div>Todo en orden. Tu PC tiene buena salud, sin conflictos de software ni errores graves registrados.</div></div>';
    }

    // Health Score Gauge
    healthScore = Math.max(40, Math.min(100, healthScore));
    const C = 188.5;
    const healthOffset = C * (1 - (healthScore / 100));
    const healthCircle = document.getElementById('gauge-health-circle');
    if (healthCircle) healthCircle.style.strokeDashoffset = healthOffset;
    document.getElementById('gauge-health-val').textContent = `${healthScore}%`;
    document.getElementById('gauge-health-desc').textContent = healthScore >= 85 ? 'Excelente' : (healthScore >= 70 ? 'Bueno' : 'Requiere Atención');
  } catch (e) {
    console.error('Failed to load diagnostics:', e);
  }
}

// 2. 1-Click Modes
const MODE_ICONS = {
  gaming: { icon: '🎮', style: 'gaming' },
  competitive: { icon: '🎯', style: 'competitive' },
  ultimate: { icon: '🚀', style: 'ultimate' },
  work: { icon: '💼', style: 'work' },
  battery: { icon: '🔋', style: 'battery' }
};

async function loadModes() {
  const container = document.getElementById('modes-container');
  container.innerHTML = '<p class="text-muted">Cargando perfiles...</p>';

  const data = await api('/api/profiles');
  const currentModeId = data.currentMode?.id;

  container.innerHTML = '';
  data.profiles.forEach(p => {
    const meta = MODE_ICONS[p.id] || { icon: '⚡', style: 'gaming' };
    const card = document.createElement('div');
    card.className = `mode-card ${currentModeId === p.id ? 'active-mode' : ''}`;
    card.innerHTML = `
      <div>
        <div class="mode-badge-strip">
          <div class="mode-icon ${meta.style}">${meta.icon}</div>
          ${currentModeId === p.id ? '<span class="badge badge-success">Activo Ahora</span>' : '<span class="badge badge-mode">Listo</span>'}
        </div>
        <h3>${escapeHtml(p.name)}</h3>
        <p>${escapeHtml(p.description)}</p>
        <div class="text-muted" style="font-size:12px; margin-bottom:18px;">✨ Incluye ${p.tweakCount} ajustes de latencia y sistema</div>
      </div>
      <button class="btn ${currentModeId === p.id ? 'btn-secondary' : 'btn-primary'}" data-profile="${p.id}">
        ${currentModeId === p.id ? 'Modo Actual' : 'Activar ' + p.name}
      </button>
    `;

    const btn = card.querySelector('button');
    if (currentModeId !== p.id) {
      btn.addEventListener('click', async () => {
        btn.textContent = 'Aplicando...';
        playTone(587, 'sine', 0.1);
        await api('/api/profile/apply', 'POST', { profileId: p.id });
        playTone(880, 'sine', 0.2);
        showToast('Perfil Activado', `Modo ${p.name} aplicado con éxito.`, 'success');
        await loadModes();
        await loadStatus();
      });
    }

    container.appendChild(card);
  });
}

// 3. Tweaks Catalog
async function loadCatalog() {
  const data = await api('/api/catalog');
  allTweaks = data.catalog || [];

  // Dynamic category pills
  const uniqueCats = Array.from(new Set(allTweaks.map(t => t.sec))).filter(Boolean);
  const categories = ['all', ...uniqueCats];
  const pillsBox = document.getElementById('category-pills');
  pillsBox.innerHTML = '';

  categories.forEach(cat => {
    const count = cat === 'all' ? allTweaks.length : allTweaks.filter(t => t.sec === cat).length;
    const btn = document.createElement('button');
    btn.className = `pill ${cat === currentCategory ? 'active' : ''}`;
    btn.innerHTML = `${cat.charAt(0).toUpperCase() + cat.slice(1)} <span style="opacity:0.7; font-size:10px;">${count}</span>`;
    btn.addEventListener('click', () => {
      document.querySelectorAll('.pill').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      currentCategory = cat;
      renderCatalog();
    });
    pillsBox.appendChild(btn);
  });

  renderCatalog();
}

function renderCatalog() {
  const container = document.getElementById('tweaks-container');
  container.innerHTML = '';

  const filtered = allTweaks.filter(t => {
    const matchesCat = currentCategory === 'all' || t.sec === currentCategory;
    const matchesSearch = !searchQuery ||
      t.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      t.desc.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCat && matchesSearch;
  });

  if (filtered.length === 0) {
    container.innerHTML = '<p class="text-muted" style="padding:20px; text-align:center;">No se encontraron ajustes con los filtros seleccionados.</p>';
    return;
  }

  filtered.forEach(tweak => {
    const item = document.createElement('div');
    item.className = 'tweak-item';
    item.innerHTML = `
      <div class="tweak-info">
        <div class="tweak-title-row">
          <span class="tweak-title">${escapeHtml(tweak.title)}</span>
          <span class="badge badge-mode">${escapeHtml(tweak.sec)}</span>
          ${tweak.restart === 'reboot' ? '<span class="badge badge-warning">Reinicio</span>' : ''}
          ${tweak.profile === 'basic' ? '<span class="badge badge-success">Seguro</span>' : '<span class="badge badge-primary">Avanzado</span>'}
        </div>
        <div class="tweak-desc">${escapeHtml(tweak.desc)}</div>
      </div>
      <label class="switch">
        <input type="checkbox" ${tweak.isApplied ? 'checked' : ''} data-id="${tweak.id}">
        <span class="slider"></span>
      </label>
    `;

    const checkbox = item.querySelector('input');
    checkbox.addEventListener('change', async () => {
      playTone(checkbox.checked ? 600 : 400, 'sine', 0.08);
      if (checkbox.checked) {
        const res = await api('/api/tweak/apply', 'POST', { tweakId: tweak.id });
        if (res.success) {
          tweak.isApplied = true;
          showToast('Ajuste Aplicado', tweak.title, 'success');
        } else {
          checkbox.checked = false;
          showToast('Error', res.error || 'No se pudo aplicar', 'error');
        }
      } else {
        const res = await api('/api/tweak/revert', 'POST', { tweakId: tweak.id });
        if (res.success) {
          tweak.isApplied = false;
          showToast('Ajuste Revertido', tweak.title, 'info');
        }
      }
      await loadStatus();
    });

    container.appendChild(item);
  });
}

document.getElementById('catalog-search')?.addEventListener('input', (e) => {
  searchQuery = e.target.value.trim();
  renderCatalog();
});

// 4. Game Center
async function loadGameCenter() {
  const data = await api('/api/booster/status');
  const box = document.getElementById('active-games-list');
  const badge = document.getElementById('booster-badge');

  if (data.activeGames && data.activeGames.length > 0) {
    badge.textContent = `Optimizando (${data.activeGames.length})`;
    badge.className = 'badge badge-success';
    box.innerHTML = '';
    data.activeGames.forEach(g => {
      const div = document.createElement('div');
      div.className = 'alert alert-success';
      div.innerHTML = `<span>🚀</span> <div><strong>${escapeHtml(g.name)}</strong> activo — Prioridad Alta asignada, Temporizador persistente 0.5ms y Memoria RAM liberada.</div>`;
      box.appendChild(div);
    });
  } else {
    badge.textContent = 'En espera';
    badge.className = 'badge badge-mode';
    box.innerHTML = '<p class="text-muted">No hay juegos en ejecución detectados actualmente. Al abrir un juego reconocido (Roblox, Valorant, CS2, Fortnite, etc.) se optimizará automáticamente.</p>';
  }
}

document.getElementById('btn-add-game')?.addEventListener('click', async () => {
  const input = document.getElementById('custom-game-input');
  const exe = input.value.trim();
  if (exe && exe.toLowerCase().endsWith('.exe')) {
    showToast('Juego Registrado', `${exe} añadido al catálogo de auto-booster.`, 'success');
    input.value = '';
    loadGameCenter();
  } else {
    showToast('Nombre Inválido', 'Introduce un ejecutable terminado en .exe', 'error');
  }
});

// 5. Deep Cleaner
async function loadCleaner() {
  const container = document.getElementById('cleaner-targets-container');
  container.innerHTML = '<p class="text-muted" style="padding:20px; text-align:center;">Pulsa "Analizar Espacio" para calcular archivos temporales y cachés de sombreadores.</p>';
}

document.getElementById('btn-scan-cleaner')?.addEventListener('click', async () => {
  const btn = document.getElementById('btn-scan-cleaner');
  btn.textContent = 'Analizando...';
  playTone(520, 'sine', 0.1);
  const data = await api('/api/cleaner/scan', 'POST');
  btn.textContent = 'Analizar Espacio';

  document.getElementById('cleaner-total-space').textContent = `Espacio encontrado: ${data.totalMb} MB`;

  const container = document.getElementById('cleaner-targets-container');
  container.innerHTML = '';

  data.targets.forEach(t => {
    const row = document.createElement('div');
    row.className = 'tweak-item';
    row.innerHTML = `
      <div class="tweak-info">
        <div class="tweak-title-row">
          <span class="tweak-title">${escapeHtml(t.name)}</span>
          <span class="badge badge-primary">${t.mb} MB (${t.files} archivos)</span>
        </div>
        <div class="tweak-desc">${escapeHtml(t.desc)}</div>
      </div>
      <label class="switch">
        <input type="checkbox" checked data-target-id="${t.id}" data-category="${t.id.includes('cache') ? 'shader' : 'temp'}">
        <span class="slider"></span>
      </label>
    `;
    container.appendChild(row);
  });
});

document.getElementById('btn-select-all-cleaner')?.addEventListener('click', () => {
  document.querySelectorAll('#cleaner-targets-container input[type="checkbox"]').forEach(c => c.checked = true);
});

document.getElementById('btn-select-shaders-cleaner')?.addEventListener('click', () => {
  document.querySelectorAll('#cleaner-targets-container input[type="checkbox"]').forEach(c => {
    const id = c.getAttribute('data-target-id') || '';
    c.checked = id.includes('cache') || id.includes('dx') || id.includes('nvidia') || id.includes('amd');
  });
});

document.getElementById('btn-select-temp-cleaner')?.addEventListener('click', () => {
  document.querySelectorAll('#cleaner-targets-container input[type="checkbox"]').forEach(c => {
    const id = c.getAttribute('data-target-id') || '';
    c.checked = id.includes('temp') || id.includes('crash');
  });
});

document.getElementById('btn-run-cleaner')?.addEventListener('click', async () => {
  const checkboxes = document.querySelectorAll('#cleaner-targets-container input[type="checkbox"]:checked');
  const ids = Array.from(checkboxes).map(c => c.getAttribute('data-target-id'));

  if (ids.length === 0) {
    showToast('Selección Vacía', 'Selecciona al menos un elemento para limpiar.', 'warning');
    return;
  }

  const btn = document.getElementById('btn-run-cleaner');
  btn.textContent = 'Limpiando...';
  const res = await api('/api/cleaner/clean', 'POST', { targetIds: ids });
  btn.textContent = 'Limpiar Elementos Marcados';

  playTone(800, 'sine', 0.25);
  showToast('Limpieza Exitosa', `${res.freedMb} MB liberados (${res.deletedFiles} archivos eliminados).`, 'success');
  document.getElementById('btn-scan-cleaner').click();
});

// 6. Network & DNS
document.getElementById('btn-benchmark-dns')?.addEventListener('click', async () => {
  const btn = document.getElementById('btn-benchmark-dns');
  btn.textContent = 'Midiendo...';
  playTone(440, 'sine', 0.1);
  const data = await api('/api/network/dns/benchmark');
  btn.textContent = 'Medir Latencia DNS';

  const container = document.getElementById('dns-results-container');
  container.innerHTML = '';

  data.results.forEach((p, idx) => {
    const card = document.createElement('div');
    card.className = 'card';
    card.style.display = 'flex';
    card.style.justifyContent = 'space-between';
    card.style.alignItems = 'center';
    card.style.marginBottom = '12px';
    card.innerHTML = `
      <div>
        <div style="font-weight:800; font-size:15px; display:flex; align-items:center; gap:8px;">
          ${p.name} ${idx === 0 ? '<span class="badge badge-success">Más Rápido</span>' : ''}
        </div>
        <div class="text-muted" style="font-size:12px; margin-top:4px;">Primario: ${p.primary} | Secundario: ${p.secondary}</div>
      </div>
      <div style="display:flex; align-items:center; gap:18px;">
        <span style="font-size:20px; font-weight:800; font-family:var(--font-mono); color:${p.latencyMs < 20 ? 'var(--accent-emerald)' : 'var(--accent-amber)'};">${p.latencyMs} ms</span>
        <button class="btn btn-secondary btn-sm" data-dns-id="${p.id}">Aplicar</button>
      </div>
    `;

    card.querySelector('button').addEventListener('click', async () => {
      await api('/api/network/dns/apply', 'POST', { providerId: p.id });
      playTone(700, 'sine', 0.15);
      showToast('DNS Cambiado', `Servidor DNS cambiado a ${p.name}`, 'success');
    });

    container.appendChild(card);
  });
});

document.getElementById('btn-flush-dns')?.addEventListener('click', async () => {
  await api('/api/network/dns/flush', 'POST');
  playTone(600, 'sine', 0.15);
  showToast('Caché Vaciada', 'Caché DNS de Windows vaciada exitosamente.', 'success');
});

// 7. Lab Mode A/B
document.getElementById('btn-lab-measure-before')?.addEventListener('click', async () => {
  const btn = document.getElementById('btn-lab-measure-before');
  btn.textContent = 'Midiendo 15 pasadas...';
  playTone(400, 'sine', 0.1);
  const res = await api('/api/lab/benchmark', 'POST', { iterations: 15 });
  btn.textContent = 'Medir ANTES (15 pasadas)';
  labBeforeData = res.batch;

  const avg = (labBeforeData.reduce((a, b) => a + b, 0) / labBeforeData.length).toFixed(2);
  document.getElementById('lab-stats-before').innerHTML = `
    <strong>Media:</strong> ${avg} ms<br>
    <div style="font-size:11px; color:var(--text-dim); margin-top:4px;">Pasadas: [${labBeforeData.slice(0, 5).join(', ')}...]</div>
  `;
  showToast('Medición Completada', `Referencia base: ${avg} ms`, 'info');
});

document.getElementById('btn-lab-measure-after')?.addEventListener('click', async () => {
  if (!labBeforeData) {
    showToast('Falta Paso 1', 'Primero ejecuta la medición ANTES.', 'warning');
    return;
  }

  const btn = document.getElementById('btn-lab-measure-after');
  btn.textContent = 'Midiendo 15 pasadas...';
  playTone(500, 'sine', 0.1);
  const res = await api('/api/lab/benchmark', 'POST', { iterations: 15 });
  btn.textContent = 'Medir DESPUÉS (15 pasadas)';
  labAfterData = res.batch;

  const avg = (labAfterData.reduce((a, b) => a + b, 0) / labAfterData.length).toFixed(2);
  document.getElementById('lab-stats-after').innerHTML = `
    <strong>Media:</strong> ${avg} ms<br>
    <div style="font-size:11px; color:var(--text-dim); margin-top:4px;">Pasadas: [${labAfterData.slice(0, 5).join(', ')}...]</div>
  `;

  // Compare
  const cmp = await api('/api/lab/compare', 'POST', {
    batchBefore: labBeforeData,
    batchAfter: labAfterData
  });

  const verdictText = document.getElementById('lab-verdict-text');
  playTone(cmp.isSignificant ? 880 : 300, 'sine', 0.2);

  verdictText.innerHTML = `
    <h4 style="color:${cmp.isSignificant ? 'var(--accent-emerald)' : 'var(--text-muted)'}; font-size:19px; margin-bottom:10px;">${cmp.verdictText}</h4>
    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px; font-family:var(--font-mono); font-size:13px;">
      <div><strong>Media Antes:</strong> ${cmp.meanBefore} ms</div>
      <div><strong>Media Después:</strong> ${cmp.meanAfter} ms</div>
      <div><strong>Variación:</strong> ${cmp.pctChange}%</div>
      <div><strong>Valor p:</strong> ${cmp.pValue} (${cmp.pValue < 0.05 ? 'Significativo' : 'Ruido'})</div>
    </div>
  `;
});

// 8. Aim Trainer & Reaction Test
// 8.1 Sensitivity Converter
document.getElementById('btn-convert-sens')?.addEventListener('click', async () => {
  const fromGame = document.getElementById('sens-from-game').value;
  const toGame = document.getElementById('sens-to-game').value;
  const sens = document.getElementById('sens-value').value;
  const dpi = document.getElementById('sens-dpi').value;

  const res = await api('/api/aim/convert', 'POST', { fromGame, toGame, sens, dpi });
  document.getElementById('sens-res-val').textContent = res.targetSens;
  document.getElementById('sens-res-cm').textContent = `${res.cm360} cm`;
  playTone(700, 'sine', 0.05);
});

// 8.2 Reaction Time Test
let reactionState = 'idle';
let reactionTimer = null;
let reactionStart = 0;

const reactionBox = document.getElementById('reaction-box');
const reactionText = document.getElementById('reaction-text');

reactionBox?.addEventListener('click', () => {
  if (reactionState === 'idle') {
    reactionState = 'waiting';
    reactionBox.className = 'reaction-box waiting';
    reactionText.textContent = 'Espera al color VERDE...';
    playTone(300, 'sine', 0.05);

    const delay = 1500 + Math.random() * 3000;
    reactionTimer = setTimeout(() => {
      reactionState = 'ready';
      reactionBox.className = 'reaction-box ready';
      reactionText.textContent = '¡¡CLIC AHORA!!';
      playTone(900, 'sine', 0.12);
      reactionStart = performance.now();
    }, delay);
  } else if (reactionState === 'waiting') {
    clearTimeout(reactionTimer);
    reactionState = 'idle';
    reactionBox.className = 'reaction-box too-soon';
    reactionText.textContent = '¡Demasiado pronto! Haz clic para reintentar';
    playTone(200, 'sawtooth', 0.15);
  } else if (reactionState === 'ready') {
    const elapsed = Math.round(performance.now() - reactionStart);
    reactionState = 'idle';
    reactionBox.className = 'reaction-box';
    reactionText.textContent = `${elapsed} ms — Haz clic para repetir`;
    document.getElementById('reaction-stats').textContent = `Último tiempo: ${elapsed} ms`;
    playTone(800, 'sine', 0.1);
  }
});

// 8.3 Interactive Aim Target Flick Canvas Game
const canvas = document.getElementById('aim-canvas');
const ctx = canvas?.getContext('2d');
let aimGameActive = false;
let aimGameTime = 30;
let aimScore = 0;
let aimTotalClicks = 0;
let aimTarget = null;
let aimTimer = null;

function spawnTarget() {
  if (!canvas) return;
  const radius = 22;
  const x = radius + Math.random() * (canvas.width - radius * 2);
  const y = radius + Math.random() * (canvas.height - radius * 2);
  aimTarget = { x, y, r: radius, born: Date.now() };
}

function drawAimCanvas() {
  if (!canvas || !ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Background grid
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
  ctx.lineWidth = 1;
  for (let x = 0; x < canvas.width; x += 40) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
  }
  for (let y = 0; y < canvas.height; y += 40) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
  }

  // Target
  if (aimTarget) {
    // Outer glow
    ctx.beginPath();
    ctx.arc(aimTarget.x, aimTarget.y, aimTarget.r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(6, 182, 212, 0.25)';
    ctx.fill();

    // Outer ring
    ctx.beginPath();
    ctx.arc(aimTarget.x, aimTarget.y, aimTarget.r, 0, Math.PI * 2);
    ctx.strokeStyle = '#06b6d4';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Inner Bullseye
    ctx.beginPath();
    ctx.arc(aimTarget.x, aimTarget.y, aimTarget.r * 0.4, 0, Math.PI * 2);
    ctx.fillStyle = '#f43f5e';
    ctx.fill();
  }

  if (aimGameActive) {
    requestAnimationFrame(drawAimCanvas);
  }
}

document.getElementById('btn-start-aim')?.addEventListener('click', () => {
  document.getElementById('aim-start-overlay').style.display = 'none';
  aimGameActive = true;
  aimGameTime = 30;
  aimScore = 0;
  aimTotalClicks = 0;
  spawnTarget();
  drawAimCanvas();

  aimTimer = setInterval(() => {
    aimGameTime--;
    const acc = aimTotalClicks > 0 ? Math.round((aimScore / aimTotalClicks) * 100) : 100;
    document.getElementById('aim-game-stats').textContent = `Tiempo: ${aimGameTime}s | Aciertos: ${aimScore} | Precisión: ${acc}%`;

    if (aimGameTime <= 0) {
      clearInterval(aimTimer);
      aimGameActive = false;
      aimTarget = null;
      document.getElementById('aim-start-overlay').style.display = 'flex';
      playTone(600, 'sine', 0.3);
      showToast('Entrenamiento Completado', `Aciertos: ${aimScore} | Precisión: ${acc}%`, 'success');
    }
  }, 1000);
});

canvas?.addEventListener('mousedown', (e) => {
  if (!aimGameActive || !aimTarget) return;
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  const clickX = (e.clientX - rect.left) * scaleX;
  const clickY = (e.clientY - rect.top) * scaleY;

  aimTotalClicks++;
  const dist = Math.sqrt(Math.pow(clickX - aimTarget.x, 2) + Math.pow(clickY - aimTarget.y, 2));

  if (dist <= aimTarget.r) {
    aimScore++;
    playTone(950, 'sine', 0.06);
    spawnTarget();
  } else {
    playTone(180, 'sawtooth', 0.08);
  }
});

// 9. Full Factory Restore with Custom Modal Dialog
document.getElementById('btn-quick-restore')?.addEventListener('click', () => {
  showConfirm(
    'Restaurar de Fábrica',
    '¿Estás seguro de que deseas revertir todos los cambios de Windows a su valor original de fábrica? Esta acción no se puede deshacer.',
    async () => {
      const res = await api('/api/profile/restore', 'POST');
      showToast('Restauración Completa', `${res.revertedCount} ajustes devueltos a su estado original.`, 'success');
      setTimeout(() => location.reload(), 1500);
    }
  );
});

document.getElementById('btn-full-restore')?.addEventListener('click', () => {
  showConfirm(
    'Restaurar de Fábrica',
    '¿Estás seguro de que deseas revertir todos los cambios de Windows a su valor original de fábrica? Esta acción no se puede deshacer.',
    async () => {
      const res = await api('/api/profile/restore', 'POST');
      showToast('Restauración Completa', `${res.revertedCount} ajustes devueltos a su estado original.`, 'success');
      setTimeout(() => location.reload(), 1500);
    }
  );
});

// Keep-alive heartbeat & clean shutdown
setInterval(() => {
  fetch('/api/heartbeat').catch(() => {});
}, 2500);



// Initial boot
loadStatus();
loadDiagnostics();
loadCatalog();
setInterval(loadStatus, 4000);
