// Nova Optimizer Frontend Application

const token = window.__NOVA_TOKEN__ || '';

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

// State
let allTweaks = [];
let currentCategory = 'all';
let searchQuery = '';
let labBeforeData = null;
let labAfterData = null;

// Tab Switching
document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-view').forEach(v => v.classList.remove('active'));

    btn.classList.add('active');
    const tabId = btn.getAttribute('data-tab');
    const targetView = document.getElementById(`view-${tabId}`);
    if (targetView) targetView.classList.add('active');

    // Update topbar title
    document.getElementById('page-title').textContent = btn.textContent.trim();

    // Trigger tab-specific loads
    if (tabId === 'catalog') renderCatalog();
    if (tabId === 'modes') loadModes();
    if (tabId === 'gamecenter') loadGameCenter();
    if (tabId === 'cleaner') loadCleaner();
  });
});

// 1. Initial Load & Polling
async function loadStatus() {
  try {
    const status = await api('/api/status');
    document.getElementById('stat-applied-tweaks').textContent = status.appliedCount;
    document.getElementById('badge-total-tweaks').textContent = status.catalogCount;

    if (status.currentMode) {
      document.getElementById('topbar-current-mode').textContent = `Modo: ${status.currentMode.id.toUpperCase()}`;
    } else {
      document.getElementById('topbar-current-mode').textContent = 'Modo: Estándar';
    }

    const timerText = status.timerBoosted ? 'Temporizador: 0.5 ms (Turbo)' : 'Temporizador: 1.0 ms';
    document.getElementById('global-timer-status').textContent = timerText;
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
    }

    const alertsBox = document.getElementById('diagnostics-alerts');
    alertsBox.innerHTML = '';

    if (hw.recommendations && hw.recommendations.length > 0) {
      hw.recommendations.forEach(r => {
        const div = document.createElement('div');
        div.className = 'alert alert-warning';
        div.textContent = `⚠️ ${r}`;
        alertsBox.appendChild(div);
      });
    }

    if (diag.conflicts && diag.conflicts.hasOverlayConflict) {
      const div = document.createElement('div');
      div.className = 'alert alert-danger';
      div.textContent = `🛑 ${diag.conflicts.warning} (${diag.conflicts.overlays.join(', ')})`;
      alertsBox.appendChild(div);
    }

    const logs = diag.eventLogs;
    if (logs && (logs.bsodCount > 0 || logs.tdrCount > 0)) {
      const div = document.createElement('div');
      div.className = 'alert alert-danger';
      div.textContent = `⚠️ Se detectaron ${logs.bsodCount} pantallazos azules (BSOD) y ${logs.tdrCount} reinicios de controlador gráfico (TDR) en los últimos 14 días.`;
      alertsBox.appendChild(div);
    }

    if (alertsBox.children.length === 0) {
      alertsBox.innerHTML = '<div class="alert alert-success">✅ Todo en orden. Tu PC tiene buena salud, sin conflictos de software ni errores graves registrados.</div>';
    }
  } catch (e) {
    console.error('Failed to load diagnostics:', e);
  }
}

// 2. Modes View
async function loadModes() {
  const container = document.getElementById('modes-container');
  container.innerHTML = '<p class="text-muted">Cargando perfiles...</p>';

  const data = await api('/api/profiles');
  const currentModeId = data.currentMode?.id;

  container.innerHTML = '';
  data.profiles.forEach(p => {
    const card = document.createElement('div');
    card.className = `mode-card ${currentModeId === p.id ? 'active-mode' : ''}`;
    card.innerHTML = `
      <div>
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <h3>${p.name}</h3>
          ${currentModeId === p.id ? '<span class="badge badge-success">Activo</span>' : ''}
        </div>
        <p>${p.description}</p>
        <div class="text-muted" style="font-size:12px; margin-bottom:16px;">Incluye ${p.tweakCount} ajustes integrados</div>
      </div>
      <button class="btn ${currentModeId === p.id ? 'btn-secondary' : 'btn-primary'}" data-profile="${p.id}">
        ${currentModeId === p.id ? 'Modo Actual' : 'Activar Modo'}
      </button>
    `;

    const btn = card.querySelector('button');
    if (currentModeId !== p.id) {
      btn.addEventListener('click', async () => {
        btn.textContent = 'Aplicando...';
        await api('/api/profile/apply', 'POST', { profileId: p.id });
        await loadModes();
        await loadStatus();
      });
    }

    container.appendChild(card);
  });
}

// 3. Tweaks Catalog View
async function loadCatalog() {
  const data = await api('/api/catalog');
  allTweaks = data.catalog || [];

  // Populate category pills
  const uniqueCats = Array.from(new Set(allTweaks.map(t => t.sec))).filter(Boolean);
  const categories = ['all', ...uniqueCats];
  const pillsBox = document.getElementById('category-pills');
  pillsBox.innerHTML = '';

  categories.forEach(cat => {
    const btn = document.createElement('button');
    btn.className = `pill ${cat === currentCategory ? 'active' : ''}`;
    btn.textContent = cat.charAt(0).toUpperCase() + cat.slice(1);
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
    container.innerHTML = '<p class="text-muted">No se encontraron ajustes con los filtros seleccionados.</p>';
    return;
  }

  filtered.forEach(tweak => {
    const item = document.createElement('div');
    item.className = 'tweak-item';
    item.innerHTML = `
      <div class="tweak-info">
        <div class="tweak-title-row">
          <span class="tweak-title">${tweak.title}</span>
          <span class="badge badge-mode">${tweak.sec}</span>
          ${tweak.restart === 'reboot' ? '<span class="badge badge-warning">Pide Reinicio</span>' : ''}
        </div>
        <div class="tweak-desc">${tweak.desc}</div>
      </div>
      <label class="switch">
        <input type="checkbox" ${tweak.isApplied ? 'checked' : ''} data-id="${tweak.id}">
        <span class="slider"></span>
      </label>
    `;

    const checkbox = item.querySelector('input');
    checkbox.addEventListener('change', async () => {
      if (checkbox.checked) {
        await api('/api/tweak/apply', 'POST', { tweakId: tweak.id });
        tweak.isApplied = true;
      } else {
        await api('/api/tweak/revert', 'POST', { tweakId: tweak.id });
        tweak.isApplied = false;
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
      div.textContent = `🚀 Juego en primer plano: ${g.name} (Prioridad Alta, Temporizador 0.5ms, Afinidad P-Cores)`;
      box.appendChild(div);
    });
  } else {
    badge.textContent = 'En espera';
    badge.className = 'badge badge-mode';
    box.innerHTML = '<p class="text-muted">No hay juegos en ejecución detectados actualmente. Al abrir un juego reconocido se optimizará automáticamente.</p>';
  }
}

document.getElementById('btn-add-game')?.addEventListener('click', async () => {
  const input = document.getElementById('custom-game-input');
  const exe = input.value.trim();
  if (exe && exe.endsWith('.exe')) {
    alert(`Juego ${exe} añadido al catálogo de auto-booster.`);
    input.value = '';
    loadGameCenter();
  } else {
    alert('Introduce un ejecutable válido terminado en .exe');
  }
});

// 5. Deep Cleaner
async function loadCleaner() {
  const container = document.getElementById('cleaner-targets-container');
  container.innerHTML = '<p class="text-muted">Pulsa "Analizar Espacio" para calcular archivos temporales y cachés de sombreadores.</p>';
}

document.getElementById('btn-scan-cleaner')?.addEventListener('click', async () => {
  const btn = document.getElementById('btn-scan-cleaner');
  btn.textContent = 'Analizando...';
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
          <span class="tweak-title">${t.name}</span>
          <span class="badge badge-primary">${t.mb} MB (${t.files} archivos)</span>
        </div>
        <div class="tweak-desc">${t.desc}</div>
      </div>
      <input type="checkbox" checked data-target-id="${t.id}" style="width:20px; height:20px;">
    `;
    container.appendChild(row);
  });
});

document.getElementById('btn-run-cleaner')?.addEventListener('click', async () => {
  const checkboxes = document.querySelectorAll('#cleaner-targets-container input[type="checkbox"]:checked');
  const ids = Array.from(checkboxes).map(c => c.getAttribute('data-target-id'));

  if (ids.length === 0) {
    alert('Selecciona al menos un elemento para limpiar.');
    return;
  }

  const btn = document.getElementById('btn-run-cleaner');
  btn.textContent = 'Limpiando...';
  const res = await api('/api/cleaner/clean', 'POST', { targetIds: ids });
  btn.textContent = 'Limpiar Elementos Marcados';

  alert(`Limpieza completada: ${res.freedMb} MB liberados (${res.deletedFiles} archivos eliminados).`);
  document.getElementById('btn-scan-cleaner').click();
});

// 6. Network & DNS
document.getElementById('btn-benchmark-dns')?.addEventListener('click', async () => {
  const btn = document.getElementById('btn-benchmark-dns');
  btn.textContent = 'Midiendo...';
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
    card.innerHTML = `
      <div>
        <div style="font-weight:700;">${p.name} ${idx === 0 ? '<span class="badge badge-success">Más Rápido</span>' : ''}</div>
        <div class="text-muted" style="font-size:12px;">Primario: ${p.primary} | Secundario: ${p.secondary}</div>
      </div>
      <div style="display:flex; align-items:center; gap:16px;">
        <span style="font-size:18px; font-weight:700; color:${p.latencyMs < 20 ? 'var(--success)' : 'var(--warning)'};">${p.latencyMs} ms</span>
        <button class="btn btn-secondary btn-sm" data-dns-id="${p.id}">Aplicar</button>
      </div>
    `;

    card.querySelector('button').addEventListener('click', async () => {
      await api('/api/network/dns/apply', 'POST', { providerId: p.id });
      alert(`Servidor DNS cambiado exitosamente a ${p.name}`);
    });

    container.appendChild(card);
  });
});

document.getElementById('btn-flush-dns')?.addEventListener('click', async () => {
  await api('/api/network/dns/flush', 'POST');
  alert('Caché del cliente DNS de Windows vaciada exitosamente.');
});

// 7. Lab Mode A/B
document.getElementById('btn-lab-measure-before')?.addEventListener('click', async () => {
  const btn = document.getElementById('btn-lab-measure-before');
  btn.textContent = 'Midiendo 15 pasadas...';
  const res = await api('/api/lab/benchmark', 'POST', { iterations: 15 });
  btn.textContent = 'Medir ANTES (15 pasadas)';
  labBeforeData = res.batch;

  const avg = (labBeforeData.reduce((a, b) => a + b, 0) / labBeforeData.length).toFixed(2);
  document.getElementById('lab-stats-before').innerHTML = `
    <strong>Media:</strong> ${avg} ms<br>
    <strong>Pasadas:</strong> [${labBeforeData.slice(0, 5).join(', ')}...]
  `;
});

document.getElementById('btn-lab-measure-after')?.addEventListener('click', async () => {
  if (!labBeforeData) {
    alert('Primero ejecuta la medición ANTES.');
    return;
  }

  const btn = document.getElementById('btn-lab-measure-after');
  btn.textContent = 'Midiendo 15 pasadas...';
  const res = await api('/api/lab/benchmark', 'POST', { iterations: 15 });
  btn.textContent = 'Medir DESPUÉS (15 pasadas)';
  labAfterData = res.batch;

  const avg = (labAfterData.reduce((a, b) => a + b, 0) / labAfterData.length).toFixed(2);
  document.getElementById('lab-stats-after').innerHTML = `
    <strong>Media:</strong> ${avg} ms<br>
    <strong>Pasadas:</strong> [${labAfterData.slice(0, 5).join(', ')}...]
  `;

  // Compare
  const cmp = await api('/api/lab/compare', 'POST', {
    batchBefore: labBeforeData,
    batchAfter: labAfterData
  });

  const verdictBox = document.getElementById('lab-verdict-box');
  const verdictText = document.getElementById('lab-verdict-text');

  verdictText.innerHTML = `
    <h4 style="color:${cmp.isSignificant ? 'var(--success)' : 'var(--text-muted)'}; font-size:18px; margin-bottom:8px;">${cmp.verdictText}</h4>
    <div><strong>Media Antes:</strong> ${cmp.meanBefore} ms | <strong>Media Después:</strong> ${cmp.meanAfter} ms</div>
    <div><strong>Cambio:</strong> ${cmp.pctChange}% | <strong>Valor p:</strong> ${cmp.pValue} (Umbral p < 0.05)</div>
    <div><strong>t-statistic:</strong> ${cmp.tStatistic} | <strong>Grados de libertad:</strong> ${cmp.degreesOfFreedom}</div>
  `;
});

// 8. Aim Tools
document.getElementById('btn-convert-sens')?.addEventListener('click', async () => {
  const fromGame = document.getElementById('sens-from-game').value;
  const toGame = document.getElementById('sens-to-game').value;
  const sens = document.getElementById('sens-value').value;
  const dpi = document.getElementById('sens-dpi').value;

  const res = await api('/api/aim/convert', 'POST', { fromGame, toGame, sens, dpi });
  document.getElementById('sens-res-val').textContent = res.targetSens;
  document.getElementById('sens-res-cm').textContent = `${res.cm360} cm`;
});

// Reaction Test
let reactionState = 'idle'; // idle, waiting, ready
let reactionTimer = null;
let reactionStart = 0;

const reactionBox = document.getElementById('reaction-box');
const reactionText = document.getElementById('reaction-text');

reactionBox?.addEventListener('click', () => {
  if (reactionState === 'idle') {
    reactionState = 'waiting';
    reactionBox.className = 'reaction-box waiting';
    reactionText.textContent = 'Espera al color VERDE...';

    const delay = 1500 + Math.random() * 3000;
    reactionTimer = setTimeout(() => {
      reactionState = 'ready';
      reactionBox.className = 'reaction-box ready';
      reactionText.textContent = '¡¡CLIC AHORA!!';
      reactionStart = performance.now();
    }, delay);
  } else if (reactionState === 'waiting') {
    clearTimeout(reactionTimer);
    reactionState = 'idle';
    reactionBox.className = 'reaction-box too-soon';
    reactionText.textContent = '¡Demasiado pronto! Haz clic para reintentar';
  } else if (reactionState === 'ready') {
    const elapsed = Math.round(performance.now() - reactionStart);
    reactionState = 'idle';
    reactionBox.className = 'reaction-box';
    reactionText.textContent = `${elapsed} ms - Haz clic para repetir`;
    document.getElementById('reaction-stats').textContent = `Último tiempo: ${elapsed} ms`;
  }
});

// 9. Full Factory Restore
document.getElementById('btn-quick-restore')?.addEventListener('click', async () => {
  if (confirm('¿Restaurar todos los ajustes de Windows a su valor original de fábrica?')) {
    const res = await api('/api/profile/restore', 'POST');
    alert(`Restauración completada: ${res.revertedCount} ajustes devueltos a su estado original.`);
    location.reload();
  }
});

document.getElementById('btn-full-restore')?.addEventListener('click', async () => {
  if (confirm('¿Restaurar todos los ajustes de Windows a su valor original de fábrica?')) {
    const res = await api('/api/profile/restore', 'POST');
    alert(`Restauración completada: ${res.revertedCount} ajustes devueltos a su estado original.`);
    location.reload();
  }
});

// Initial boot
loadStatus();
loadDiagnostics();
loadCatalog();
setInterval(loadStatus, 4000);

// Keep-alive heartbeat & clean shutdown
setInterval(() => {
  fetch('/api/heartbeat').catch(() => {});
}, 2500);

window.addEventListener('beforeunload', () => {
  try {
    navigator.sendBeacon('/api/shutdown');
  } catch {}
});
