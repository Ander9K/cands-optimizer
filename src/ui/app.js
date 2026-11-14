// Cands Optimizer — frontend
const token = window.__NOVA_TOKEN__ || '';

/* ---------- helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (m) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]
  ));
}

function icon(name, extra = '') {
  return `<svg class="ic ${extra}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

async function api(path, method = 'GET', body = null) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Auth-Token': token },
      body: body ? JSON.stringify(body) : undefined
    });
  } catch {
    return { success: false, error: 'No se pudo contactar con el motor de Cands Optimizer.' };
  }
  let data = {};
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    return { ...data, success: false, error: data.error || `Error ${res.status}` };
  }
  return data;
}

/* ---------- toasts & confirm ---------- */
const TOAST_ICON = { success: 'check', error: 'x-circle', warning: 'alert', info: 'info' };

function showToast(title, message, type = 'info') {
  const box = $('#toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${icon(TOAST_ICON[type] || 'info')}<div><strong>${escapeHtml(title)}</strong><span>${escapeHtml(message)}</span></div>`;
  box.appendChild(el);
  const ttl = type === 'error' || type === 'warning' ? 6500 : 3500;
  setTimeout(() => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 220);
  }, ttl);
}

function showConfirm(title, message, onConfirm) {
  const modal = $('#confirm-modal');
  const ok = $('#modal-btn-confirm');
  const cancel = $('#modal-btn-cancel');
  const previous = document.activeElement;
  $('#modal-title').textContent = title;
  $('#modal-message').textContent = message;
  modal.hidden = false;
  cancel.focus();

  const close = () => {
    modal.hidden = true;
    document.removeEventListener('keydown', onKey, true);
    ok.onclick = cancel.onclick = null;
    if (previous && previous.focus) previous.focus();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.key === 'Tab') {
      e.preventDefault();
      (document.activeElement === cancel ? ok : cancel).focus();
    }
  };
  document.addEventListener('keydown', onKey, true);
  cancel.onclick = close;
  ok.onclick = () => { close(); onConfirm && onConfirm(); };
}

/* ---------- state ---------- */
const TABS = {
  dashboard: 'Inicio', modes: 'Modos 1 clic', catalog: 'Catálogo de tweaks', gamecenter: 'Centro de juegos',
  cleaner: 'Limpieza profunda', network: 'Red y DNS', lab: 'Laboratorio A/B', aim: 'Puntería y calentamiento',
  history: 'Historial y restaurar'
};
const MODE_ICON = { gaming: 'gamepad', competitive: 'crosshair', ultimate: 'rocket', work: 'briefcase', battery: 'battery' };

let currentTab = 'dashboard';
let profiles = [];
let currentModeId = null;
let allTweaks = [];
let currentCategory = 'all';
let searchQuery = '';
let labBefore = null;

/* ---------- navigation ---------- */
function navigate(tab) {
  if (!TABS[tab]) return;
  if (currentTab === 'aim' && tab !== 'aim') endAim(false);
  currentTab = tab;

  $$('.view').forEach((v) => { v.hidden = v.id !== `view-${tab}`; });
  $$('.nav-item').forEach((b) => {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $('#crumb-current').textContent = TABS[tab];
  if (location.hash !== `#${tab}`) history.replaceState(null, '', `#${tab}`);
  const content = $('#content');
  content.scrollTop = 0;
  content.focus({ preventScroll: true });

  if (tab === 'dashboard') { loadStatus(); loadDiagnostics(); }
  if (tab === 'modes') renderModes();
  if (tab === 'catalog') loadCatalog();
  if (tab === 'gamecenter') loadGameCenter();
  if (tab === 'cleaner') $('#cleaner-targets-container').innerHTML = '';
  if (tab === 'history') loadHistory();
}

$$('.nav-item').forEach((btn) => {
  btn.setAttribute('aria-label', $('span', btn).textContent);
  btn.addEventListener('click', () => navigate(btn.dataset.tab));
});
document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-goto]');
  if (go) navigate(go.dataset.goto);
});
window.addEventListener('hashchange', () => {
  const h = location.hash.slice(1);
  if (TABS[h] && h !== currentTab) navigate(h);
});

/* ---------- dashboard ---------- */
async function loadStatus() {
  const s = await api('/api/status');
  if (s.status !== 'online') return;
  currentModeId = s.currentMode ? s.currentMode.id : null;
  $('#stat-tweaks').textContent = `${s.appliedCount} de ${s.catalogCount}`;
  $('#stat-timer').textContent = s.timerBoosted ? '0.5 ms' : '1.0 ms';
  updateModeLabel();
}

const RING_C = 326.7;
const CAT_LABEL = {
  all: 'Todos', sistema: 'Sistema', rendimiento: 'Rendimiento', cpu: 'CPU', latencia: 'Latencia',
  servicios: 'Servicios', privacidad: 'Privacidad', registro: 'Registro', personalizacion: 'Personalización',
  seguridad: 'Seguridad', input: 'Entrada', kernel: 'Kernel', almacenamiento: 'Almacenamiento',
  tareas: 'Tareas', riesgo: 'Riesgo'
};
const catLabel = (c) => CAT_LABEL[c] || c;

function setHealth(score, bad) {
  const arc = $('#health-arc');
  const offset = RING_C * (1 - score / 100);
  if (!arc.dataset.ready) {
    // first paint: no animation from empty
    arc.style.transition = 'none';
    arc.style.strokeDashoffset = offset;
    arc.getBoundingClientRect();
    arc.style.transition = '';
    arc.dataset.ready = '1';
  } else {
    arc.style.strokeDashoffset = offset;
  }
  arc.classList.toggle('warn', score < 85 && score >= 70);
  arc.classList.toggle('bad', score < 70);
  $('#health-pct').textContent = `${score} %`;
  $('#health-ring').setAttribute('aria-label', `Salud del sistema: ${score} por ciento`);
  const title = score >= 85 ? 'Estado excelente' : score >= 70 ? 'Estado bueno' : 'Requiere atención';
  $('#hero-title').textContent = title;
  $('#hero-sub').textContent = bad === 0 ? 'Sin conflictos ni errores graves' : `${bad} aviso${bad === 1 ? '' : 's'} por revisar`;
}

async function loadDiagnostics() {
  const diag = await api('/api/diagnostics');
  const hw = diag.hardware;
  if (!hw) return;

  $('#hw-cpu').textContent = hw.cpu?.name || '–';
  $('#hw-gpu').textContent = hw.gpu?.name || '–';
  const disk = hw.disks && hw.disks[0];
  $('#hw-disk').textContent = disk ? `${disk.mediaType || 'Disco'} · ${disk.sizeGB || '–'} GB` : '–';
  $('#stat-ram').textContent = hw.totalRamGB ? `${hw.totalRamGB} GB` : '–';

  const alerts = [];
  let score = 95;
  (hw.recommendations || []).forEach((r) => { score -= 10; alerts.push({ level: 'warn', text: r }); });
  if (diag.conflicts?.hasOverlayConflict) {
    score -= 15;
    alerts.push({ level: 'bad', text: `${diag.conflicts.warning} (${diag.conflicts.overlays.join(', ')})` });
  }
  const logs = diag.eventLogs;
  if (logs && (logs.bsodCount > 0 || logs.tdrCount > 0)) {
    score -= 15;
    alerts.push({ level: 'bad', text: `${logs.bsodCount} pantallazos azules y ${logs.tdrCount} reinicios del controlador gráfico en los últimos 14 días.` });
  }
  score = Math.max(40, Math.min(100, score));
  setHealth(score, alerts.length);

  const box = $('#diag-alerts');
  box.hidden = alerts.length === 0;
  box.innerHTML = alerts.map((a) =>
    `<div class="alert ${a.level}">${icon('alert')}<div>${escapeHtml(a.text)}</div></div>`).join('');
}

/* ---------- profiles / modes ---------- */
async function loadProfiles() {
  const data = await api('/api/profiles');
  profiles = data.profiles || [];
  currentModeId = data.currentMode ? data.currentMode.id : null;
  updateModeLabel();
  buildModeMenu();
}

function updateModeLabel() {
  const p = profiles.find((x) => x.id === currentModeId);
  $('#mode-label').textContent = p ? `Modo ${p.name}` : 'Modo estándar';
  buildModeMenu();
}

async function applyProfile(p, btn) {
  if (btn) btn.disabled = true;
  const res = await api('/api/profile/apply', 'POST', { profileId: p.id });
  if (btn) btn.disabled = false;
  if (!res.success) {
    showToast('No se pudo aplicar el modo', res.error || 'Error desconocido', 'error');
    return;
  }
  if (res.appliedCount < p.tweakCount) {
    showToast(`Modo ${p.name} aplicado en parte`, `${res.appliedCount} de ${p.tweakCount} ajustes. Algunos necesitan permisos de administrador.`, 'warning');
  } else {
    showToast(`Modo ${p.name} activado`, `${res.appliedCount} ajustes aplicados.`, 'success');
  }
  await loadStatus();
  if (currentTab === 'modes') renderModes();
}

function restoreDefaults() {
  showConfirm(
    'Restaurar estado original',
    'Se deshacerán todos los ajustes aplicados por Cands Optimizer y se restaurará el plan de energía equilibrado.',
    async () => {
      const res = await api('/api/profile/restore', 'POST');
      if (!res.success) { showToast('No se pudo restaurar', res.error || 'Error desconocido', 'error'); return; }
      showToast('Restauración completa', `${res.revertedCount} ajustes deshechos.`, 'success');
      await loadStatus();
      if (currentTab === 'catalog') loadCatalog();
      if (currentTab === 'modes') renderModes();
      if (currentTab === 'history') loadHistory();
    }
  );
}

function renderModes() {
  const box = $('#modes-container');
  box.innerHTML = '';
  profiles.forEach((p) => {
    const active = p.id === currentModeId;
    const card = document.createElement('div');
    card.className = `card mode${active ? ' active' : ''}`;
    card.innerHTML = `
      <div class="mode-head"><span class="qi">${icon(MODE_ICON[p.id] || 'zap')}</span>${active ? '<span class="badge ok">Activo</span>' : ''}</div>
      <h3>${escapeHtml(p.name)}</h3>
      <p>${escapeHtml(p.description)}</p>
      <span class="mono">${p.tweakCount} ajustes</span>
      <button class="btn ${active ? 'btn-outline' : 'btn-light'}" ${active ? 'disabled' : ''}>${active ? 'Modo actual' : 'Activar'}</button>`;
    if (!active) {
      const btn = $('button', card);
      btn.addEventListener('click', () => applyProfile(p, btn));
    }
    box.appendChild(card);
  });
}

/* Mode dropdown */
const modeTrigger = $('#mode-trigger');
const modeMenu = $('#mode-menu');

function buildModeMenu() {
  const items = [`<button role="menuitemradio" aria-checked="${currentModeId === null}" data-mode="">${icon('layers')}Modo estándar${icon('check', 'ic-sm check')}</button>`, '<hr>'];
  profiles.forEach((p) => {
    items.push(`<button role="menuitemradio" aria-checked="${p.id === currentModeId}" data-mode="${escapeHtml(p.id)}">${icon(MODE_ICON[p.id] || 'zap')}${escapeHtml(p.name)}${icon('check', 'ic-sm check')}</button>`);
  });
  modeMenu.innerHTML = items.join('');
}

function setMenu(open) {
  modeMenu.hidden = !open;
  modeTrigger.setAttribute('aria-expanded', String(open));
  if (open) $('button', modeMenu)?.focus();
}

modeTrigger.addEventListener('click', () => setMenu(modeMenu.hidden));
modeMenu.addEventListener('click', (e) => {
  const item = e.target.closest('button[data-mode]');
  if (!item) return;
  setMenu(false);
  modeTrigger.focus();
  const id = item.dataset.mode;
  if (id === (currentModeId || '')) return;
  if (!id) restoreDefaults();
  else applyProfile(profiles.find((p) => p.id === id));
});
modeMenu.addEventListener('keydown', (e) => {
  const items = $$('button', modeMenu);
  const i = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  if (e.key === 'Escape') { setMenu(false); modeTrigger.focus(); }
});
document.addEventListener('click', (e) => {
  if (!modeMenu.hidden && !e.target.closest('#mode-dropdown')) setMenu(false);
});

/* ---------- catalog ---------- */
async function loadCatalog() {
  const data = await api('/api/catalog');
  allTweaks = data.catalog || [];
  const cats = ['all', ...Array.from(new Set(allTweaks.map((t) => t.sec))).filter(Boolean)];
  const pills = $('#category-pills');
  pills.innerHTML = '';
  cats.forEach((cat) => {
    const count = cat === 'all' ? allTweaks.length : allTweaks.filter((t) => t.sec === cat).length;
    const b = document.createElement('button');
    b.className = 'pill';
    b.setAttribute('aria-pressed', String(cat === currentCategory));
    b.innerHTML = `${escapeHtml(catLabel(cat))} <small>${count}</small>`;
    b.addEventListener('click', () => {
      currentCategory = cat;
      $$('.pill', pills).forEach((p) => p.setAttribute('aria-pressed', String(p === b)));
      renderCatalog();
    });
    pills.appendChild(b);
  });
  renderCatalog();
}

function renderCatalog() {
  const box = $('#tweaks-container');
  const q = searchQuery.toLowerCase();
  const rows = allTweaks.filter((t) =>
    (currentCategory === 'all' || t.sec === currentCategory) &&
    (!q || t.title.toLowerCase().includes(q) || (t.desc || '').toLowerCase().includes(q)));

  if (!rows.length) { box.innerHTML = '<div class="empty">No hay ajustes que coincidan.</div>'; return; }
  box.innerHTML = '';
  rows.forEach((t) => {
    const row = document.createElement('div');
    row.className = 'item';
    const badges = [
      `<span class="badge">${escapeHtml(catLabel(t.sec))}</span>`,
      t.restart === 'reboot' ? '<span class="badge warn">Reinicio</span>' : '',
      (t.profile === 'high' || t.profile === 'max') ? '<span class="badge">Avanzado</span>' : ''
    ].join('');
    row.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(t.title)}${badges}</div>
        <div class="item-desc">${escapeHtml(t.desc)}</div>
      </div>
      <label class="switch"><input type="checkbox" role="switch" aria-label="${escapeHtml(t.title)}" ${t.isApplied ? 'checked' : ''}><span class="track"></span></label>`;
    const input = $('input', row);
    input.addEventListener('change', async () => {
      const want = input.checked;
      input.disabled = true;
      const res = await api(want ? '/api/tweak/apply' : '/api/tweak/revert', 'POST', { tweakId: t.id });
      input.disabled = false;
      if (res.success) {
        t.isApplied = want;
        showToast(want ? 'Ajuste aplicado' : 'Ajuste revertido', t.title, want ? 'success' : 'info');
      } else {
        input.checked = !want;
        showToast('No se pudo cambiar el ajuste', res.error || 'Prueba a abrir la app como administrador.', 'error');
      }
      loadStatus();
    });
    box.appendChild(row);
  });
}

$('#catalog-search').addEventListener('input', (e) => { searchQuery = e.target.value.trim(); renderCatalog(); });

/* ---------- game center ---------- */
async function loadGameCenter() {
  const data = await api('/api/booster/status');
  const list = $('#active-games-list');
  const badge = $('#booster-badge');
  const games = data.activeGames || [];
  if (games.length) {
    badge.textContent = `Optimizando ${games.length}`;
    badge.className = 'badge ok';
    list.innerHTML = games.map((g) =>
      `<div class="alert ok">${icon('check')}<div><strong>${escapeHtml(g.name)}</strong> — prioridad alta, temporizador 0.5 ms y memoria liberada.</div></div>`).join('');
  } else {
    badge.textContent = 'En espera';
    badge.className = 'badge';
    list.innerHTML = '<div class="empty">No hay ningún juego en ejecución. Al abrir uno reconocido se optimizará solo.</div>';
  }
}

$('#add-game-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#custom-game-input');
  const res = await api('/api/booster/game', 'POST', { exe: input.value.trim() });
  if (res.success) {
    showToast('Juego añadido', `${res.exe} se optimizará cuando se abra.`, 'success');
    input.value = '';
  } else {
    showToast('Ejecutable no válido', res.error || 'Debe terminar en .exe', 'error');
    input.focus();
  }
});

/* ---------- cleaner ---------- */
const SHADER_IDS = ['dx_cache', 'nvidia_cache', 'amd_cache'];
const TEMP_IDS = ['user_temp', 'windows_temp', 'crash_dumps'];

$('#btn-scan-cleaner').addEventListener('click', async () => {
  const btn = $('#btn-scan-cleaner');
  btn.disabled = true; btn.textContent = 'Analizando…';
  const data = await api('/api/cleaner/scan', 'POST');
  btn.disabled = false; btn.textContent = 'Analizar espacio';
  if (!data.targets) { showToast('No se pudo analizar', data.error || 'Error desconocido', 'error'); return; }

  $('#cleaner-total-space').textContent = `${data.totalMb} MB encontrados`;
  const box = $('#cleaner-targets-container');
  box.innerHTML = '';
  data.targets.forEach((t) => {
    const row = document.createElement('div');
    row.className = 'item';
    row.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(t.name)}<span class="badge">${escapeHtml(t.mb)} MB · ${t.files} archivos</span></div>
        <div class="item-desc">${escapeHtml(t.desc)}</div>
      </div>
      <label class="switch"><input type="checkbox" role="switch" aria-label="${escapeHtml(t.name)}" checked data-target-id="${escapeHtml(t.id)}"><span class="track"></span></label>`;
    box.appendChild(row);
  });
});

function selectCleaner(pred) {
  $$('#cleaner-targets-container input[type="checkbox"]').forEach((c) => { c.checked = pred(c.dataset.targetId); });
}
$('#btn-select-all-cleaner').addEventListener('click', () => selectCleaner(() => true));
$('#btn-select-shaders-cleaner').addEventListener('click', () => selectCleaner((id) => SHADER_IDS.includes(id)));
$('#btn-select-temp-cleaner').addEventListener('click', () => selectCleaner((id) => TEMP_IDS.includes(id)));

$('#btn-run-cleaner').addEventListener('click', async () => {
  const ids = $$('#cleaner-targets-container input:checked').map((c) => c.dataset.targetId);
  if (!ids.length) { showToast('Nada seleccionado', 'Analiza el espacio y marca qué limpiar.', 'warning'); return; }
  const btn = $('#btn-run-cleaner');
  btn.disabled = true; btn.textContent = 'Limpiando…';
  const res = await api('/api/cleaner/clean', 'POST', { targetIds: ids });
  btn.disabled = false; btn.textContent = 'Limpiar seleccionados';
  if (!res.success) { showToast('No se pudo limpiar', res.error || 'Error desconocido', 'error'); return; }
  const skipped = res.inUseFiles ? ` ${res.inUseFiles} en uso omitidos.` : '';
  showToast('Limpieza completada', `${res.freedMb} MB liberados.${skipped}`, 'success');
  $('#btn-scan-cleaner').click();
});

/* ---------- network ---------- */
$('#btn-benchmark-dns').addEventListener('click', async () => {
  const btn = $('#btn-benchmark-dns');
  btn.disabled = true; btn.textContent = 'Midiendo…';
  const data = await api('/api/network/dns/benchmark');
  btn.disabled = false; btn.textContent = 'Medir latencia DNS';
  if (!data.results) { showToast('No se pudo medir', data.error || 'Error desconocido', 'error'); return; }

  const box = $('#dns-results-container');
  box.innerHTML = '';
  data.results.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'item';
    row.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(p.name)}${i === 0 ? '<span class="badge ok">Más rápido</span>' : ''}</div>
        <div class="item-desc mono">${escapeHtml(p.primary)} · ${escapeHtml(p.secondary)}</div>
      </div>
      <strong class="mono">${p.latencyMs} ms</strong>
      <button class="btn btn-outline btn-sm">Aplicar</button>`;
    $('button', row).addEventListener('click', async () => {
      const res = await api('/api/network/dns/apply', 'POST', { providerId: p.id });
      if (res.success) showToast('DNS cambiado', `Ahora usas ${p.name}.`, 'success');
      else showToast('No se pudo cambiar el DNS', res.error || 'Prueba a abrir la app como administrador.', 'error');
    });
    box.appendChild(row);
  });
});

$('#btn-flush-dns').addEventListener('click', async () => {
  const res = await api('/api/network/dns/flush', 'POST');
  if (res.success) showToast('Caché DNS vaciada', 'La caché del cliente DNS de Windows se ha limpiado.', 'success');
  else showToast('No se pudo vaciar la caché', res.error || 'Error desconocido', 'error');
});

/* ---------- lab ---------- */
const avg = (a) => (a.reduce((x, y) => x + y, 0) / a.length).toFixed(2);

async function labMeasure(which) {
  const btn = $(which === 'before' ? '#btn-lab-measure-before' : '#btn-lab-measure-after');
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = 'Midiendo…';
  const res = await api('/api/lab/benchmark', 'POST', { iterations: 15 });
  btn.disabled = false; btn.textContent = label;
  if (!res.batch) { showToast('Medición fallida', res.error || 'Error desconocido', 'error'); return null; }
  $(which === 'before' ? '#lab-stats-before' : '#lab-stats-after').innerHTML =
    `Media <strong>${avg(res.batch)} ms</strong> · 15 pasadas`;
  return res.batch;
}

$('#btn-lab-measure-before').addEventListener('click', async () => {
  const batch = await labMeasure('before');
  if (batch) { labBefore = batch; showToast('Referencia guardada', `Media ${avg(batch)} ms.`, 'info'); }
});

$('#btn-lab-measure-after').addEventListener('click', async () => {
  if (!labBefore) { showToast('Falta el paso 1', 'Primero mide el estado antes del cambio.', 'warning'); return; }
  const after = await labMeasure('after');
  if (!after) return;
  const cmp = await api('/api/lab/compare', 'POST', { batchBefore: labBefore, batchAfter: after });
  if (cmp.error) { showToast('No se pudo comparar', cmp.error, 'error'); return; }
  const color = cmp.verdict === 'significant_gain' ? 'var(--ok)' : cmp.verdict === 'significant_regression' ? 'var(--bad)' : 'var(--text)';
  $('#lab-verdict-text').innerHTML = `
    <p style="font-size:19px;font-weight:600;color:${color};margin-bottom:8px">${escapeHtml(cmp.verdictText)}</p>
    <p class="mono">Antes <strong>${cmp.meanBefore} ms</strong> · Después <strong>${cmp.meanAfter} ms</strong> · Cambio <strong>${cmp.pctChange} %</strong> · p = <strong>${cmp.pValue}</strong> · t = <strong>${cmp.tStatistic}</strong></p>`;
});

/* ---------- aim: sensitivity converter ---------- */
$('#btn-convert-sens').addEventListener('click', async () => {
  const res = await api('/api/aim/convert', 'POST', {
    fromGame: $('#sens-from-game').value, toGame: $('#sens-to-game').value,
    sens: $('#sens-value').value, dpi: $('#sens-dpi').value
  });
  if (res.error) { showToast('No se pudo convertir', res.error, 'error'); return; }
  $('#sens-res-val').textContent = res.targetSens;
  $('#sens-res-cm').textContent = `${res.cm360} cm`;
});

/* ---------- aim: reaction ---------- */
const reactionBox = $('#reaction-box');
const reactionText = $('#reaction-text');
let reactionState = 'idle';
let reactionTimer = null;
let reactionStart = 0;
const setReaction = (cls, text) => { reactionBox.className = `reaction ${cls}`; reactionText.textContent = text; };

reactionBox.addEventListener('click', () => {
  if (reactionState === 'idle') {
    reactionState = 'waiting';
    setReaction('waiting', 'Espera al verde…');
    reactionTimer = setTimeout(() => {
      reactionState = 'ready';
      setReaction('ready', '¡Ahora!');
      reactionStart = performance.now();
    }, 1500 + Math.random() * 3000);
  } else if (reactionState === 'waiting') {
    clearTimeout(reactionTimer);
    reactionState = 'idle';
    setReaction('too-soon', 'Demasiado pronto. Haz clic para reintentar');
  } else {
    const ms = Math.round(performance.now() - reactionStart);
    reactionState = 'idle';
    setReaction('idle', `${ms} ms · Haz clic para repetir`);
    $('#reaction-stats').textContent = `Último: ${ms} ms`;
  }
});

/* ---------- aim: target trainer ---------- */
const canvas = $('#aim-canvas');
const ctx = canvas.getContext('2d');
let aimActive = false, aimTime = 30, aimHits = 0, aimClicks = 0, aimTarget = null, aimTimer = null;
let audioCtx = null;

function blip(freq, dur) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = freq; g.gain.setValueAtTime(0.08, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    o.connect(g); g.connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + dur);
  } catch { /* audio unavailable */ }
}

function drawAim() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = 'rgba(255,255,255,.05)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= canvas.width; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke(); }
  for (let y = 0; y <= canvas.height; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke(); }
  if (!aimTarget) return;
  const { x, y, r } = aimTarget;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = '#f5f5f5'; ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, r * 0.62, 0, Math.PI * 2); ctx.fillStyle = '#121212'; ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, r * 0.28, 0, Math.PI * 2); ctx.fillStyle = '#f5f5f5'; ctx.fill();
}

function spawnTarget() {
  const r = 24;
  aimTarget = { x: r + Math.random() * (canvas.width - 2 * r), y: r + Math.random() * (canvas.height - 2 * r), r };
  drawAim();
}

function endAim(report) {
  clearInterval(aimTimer);
  const wasActive = aimActive;
  aimActive = false;
  aimTarget = null;
  drawAim();
  $('#aim-start-overlay').hidden = false;
  if (wasActive && report) {
    const acc = aimClicks ? Math.round((aimHits / aimClicks) * 100) : 0;
    showToast('Entrenamiento terminado', `${aimHits} aciertos · ${acc} % de precisión.`, 'success');
  }
}

$('#btn-start-aim').addEventListener('click', () => {
  $('#aim-start-overlay').hidden = true;
  aimActive = true; aimTime = 30; aimHits = 0; aimClicks = 0;
  $('#aim-game-stats').textContent = '30 s · 0 aciertos';
  spawnTarget();
  aimTimer = setInterval(() => {
    aimTime -= 1;
    const acc = aimClicks ? Math.round((aimHits / aimClicks) * 100) : 100;
    $('#aim-game-stats').textContent = `${aimTime} s · ${aimHits} aciertos · ${acc} %`;
    if (aimTime <= 0) endAim(true);
  }, 1000);
});

canvas.addEventListener('mousedown', (e) => {
  if (!aimActive || !aimTarget) return;
  const rect = canvas.getBoundingClientRect();
  const x = (e.clientX - rect.left) * (canvas.width / rect.width);
  const y = (e.clientY - rect.top) * (canvas.height / rect.height);
  aimClicks += 1;
  if (Math.hypot(x - aimTarget.x, y - aimTarget.y) <= aimTarget.r) { aimHits += 1; blip(900, 0.06); spawnTarget(); }
  else blip(180, 0.08);
});
drawAim();

/* ---------- history ---------- */
async function loadHistory() {
  const data = await api('/api/catalog');
  allTweaks = data.catalog || allTweaks;
  const applied = allTweaks.filter((t) => t.isApplied);
  const box = $('#history-log-container');
  if (!applied.length) { box.innerHTML = '<div class="empty">No hay ajustes aplicados. Windows está como lo dejó el fabricante.</div>'; return; }
  box.innerHTML = '';
  applied.forEach((t) => {
    const row = document.createElement('div');
    row.className = 'item';
    row.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(t.title)}<span class="badge">${escapeHtml(catLabel(t.sec))}</span>${t.restart === 'reboot' ? '<span class="badge warn">Reinicio</span>' : ''}</div>
        <div class="item-desc">${escapeHtml(t.desc)}</div>
      </div>
      <button class="btn btn-outline btn-sm">${icon('undo', 'ic-sm')}Deshacer</button>`;
    $('button', row).addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      const res = await api('/api/tweak/revert', 'POST', { tweakId: t.id });
      if (res.success) { showToast('Ajuste revertido', t.title, 'info'); loadHistory(); loadStatus(); }
      else { e.currentTarget.disabled = false; showToast('No se pudo revertir', res.error || 'Error desconocido', 'error'); }
    });
    box.appendChild(row);
  });
}

$('#btn-full-restore').addEventListener('click', restoreDefaults);

/* ---------- boot ---------- */
setInterval(() => { fetch('/api/heartbeat').catch(() => {}); }, 2500);
setInterval(() => { if (!document.hidden && currentTab === 'dashboard') loadStatus(); }, 4000);

(async function init() {
  await loadProfiles();
  const fromHash = location.hash.slice(1);
  navigate(TABS[fromHash] ? fromHash : 'dashboard');
})();
