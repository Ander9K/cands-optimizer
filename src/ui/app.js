// Cands Optimizer — frontend
import { createWindowsTools } from './windows-tools.js';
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
  dashboard: 'Inicio', modes: 'Modos 1 clic', catalog: 'Ajustes de Windows', graphics: 'Gráficos y pantalla',
  gamecenter: 'Centro de juegos', cleaner: 'Limpieza', network: 'Red y DNS', lab: 'Laboratorio A/B',
  aim: 'Entrenamiento', startup: 'Inicio de Windows', tasks: 'Tareas programadas', services: 'Servicios',
  apps: 'Aplicaciones', tools: 'Herramientas', history: 'Mis cambios'
};
const MODE_ICON = { gaming: 'gamepad', competitive: 'crosshair', ultimate: 'rocket', work: 'briefcase', battery: 'battery' };
const TAB_ICON = {
  dashboard: 'home', modes: 'zap', catalog: 'sliders', graphics: 'gpu', gamecenter: 'gamepad', cleaner: 'database',
  network: 'wifi', lab: 'flask', aim: 'crosshair', startup: 'boot', tasks: 'calendar', services: 'activity',
  apps: 'apps', tools: 'gear', history: 'history'
};

let currentTab = 'dashboard';
let profiles = [];
let currentModeId = null;
let allTweaks = [];
let currentCategory = 'all';
let searchQuery = '';
let labBefore = null;
let onlyActive = false;

/* ---------- navigation ---------- */
// Keyboard and screen-reader users land on the page title after every navigation.
function focusHeading(tab) {
  const h = $(`#view-${tab} h1`);
  if (!h) return;
  h.tabIndex = -1;
  h.focus({ preventScroll: true });
}

function navigate(tab, { focus = true } = {}) {
  if (!TABS[tab]) return;
  if (equipmentDialog.open) equipmentDialog.close();
  windowsTools.closeDialogs();
  if (currentTab === 'aim' && tab !== 'aim') endAim(false);
  if (currentTab === 'network' && tab !== 'network') netRun.stop = true;
  currentTab = tab;

  $$('.view').forEach((v) => { v.hidden = v.id !== `view-${tab}`; });
  $$('.nav-item').forEach((b) => {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $('#crumb-current').textContent = TABS[tab];
  document.title = `${TABS[tab]} · Cands Optimizer`;
  if (location.hash !== `#${tab}`) history.replaceState(null, '', `#${tab}`);
  $('#content').scrollTop = 0;
  if (focus) focusHeading(tab);

  if (tab === 'dashboard') { loadStatus(); loadDiagnostics(); }
  if (tab === 'modes') renderModes();
  if (tab === 'catalog') loadCatalog();
  if (tab === 'graphics') loadGraphics();
  if (tab === 'gamecenter') loadGameCenter();
  if (tab === 'cleaner') resetCleaner();
  if (tab === 'network') { loadNetTargets(); loadNetworkOptimizers(); }
  if (tab === 'history') loadHistory();
  windowsTools.load(tab);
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

/* ---------- equipment ---------- */
const equipmentPanel = $('#equipment-panel');
const equipmentDialog = $('#equipment-dialog');
const equipmentOpen = $('#equipment-open');
const compactEquipment = matchMedia('(max-width: 1199px)');
equipmentOpen.addEventListener('click', () => {
  equipmentDialog.appendChild(equipmentPanel);
  $('#equipment-close').hidden = false;
  equipmentDialog.showModal();
});
$('#equipment-close').addEventListener('click', () => equipmentDialog.close());
equipmentDialog.addEventListener('close', () => {
  setMenu(false);
  $('#equipment-close').hidden = true;
  $('#workspace-body').appendChild(equipmentPanel);
});
compactEquipment.addEventListener('change', () => { if (equipmentDialog.open) equipmentDialog.close(); });

const rateFormat = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });
function trafficText(value) {
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value >= 1048576) return `${rateFormat.format(value / 1048576)} MiB/s`;
  if (value >= 1024) return `${rateFormat.format(value / 1024)} KiB/s`;
  return `${Math.round(value)} B/s`;
}

function renderTelemetry(data) {
  const fresh = Number.isFinite(data.sampledAt);
  const readings = { cpu: data.cpuPercent, memory: data.memoryPercent, gpu: data.gpu?.usagePercent };
  for (const [name, reading] of Object.entries(readings)) {
    const available = fresh && Number.isFinite(reading) && reading >= 0 && reading <= 100;
    $(`#equipment-${name}`).textContent = available ? `${reading} %` : '—';
    const bar = $(`#equipment-${name}-bar`);
    bar.style.width = available ? `${reading}%` : '0';
    bar.parentElement.classList.toggle('is-missing', !available);
  }
  $('#equipment-gpu').title = data.gpu?.name || 'Sensor NVIDIA no disponible';
  $('#equipment-temperature').textContent = fresh && Number.isFinite(data.gpu?.temperatureC) ? `${data.gpu.temperatureC} °C` : '—';
  $('#equipment-temperature').title = data.gpu?.name || 'Sensor NVIDIA no disponible';
  $('#equipment-download').textContent = fresh ? trafficText(data.downloadBps) : '—';
  $('#equipment-upload').textContent = fresh ? trafficText(data.uploadBps) : '—';
  $('#telemetry-status').textContent = document.hidden ? 'Lecturas en pausa' : fresh ? 'Lecturas locales · cada 5 s' : 'Lecturas no disponibles';
}

let telemetryTimer, telemetryBusy = false;
async function loadTelemetry() {
  if (document.hidden || telemetryBusy) return;
  telemetryBusy = true;
  try { renderTelemetry(await api('/api/telemetry')); }
  finally {
    telemetryBusy = false;
    clearTimeout(telemetryTimer);
    if (!document.hidden) telemetryTimer = setTimeout(loadTelemetry, 5000);
  }
}
document.addEventListener('visibilitychange', () => {
  clearTimeout(telemetryTimer);
  if (document.hidden) $('#telemetry-status').textContent = 'Lecturas en pausa';
  else loadTelemetry();
});

/* ---------- dashboard ---------- */
async function loadStatus() {
  const s = await api('/api/status');
  if (s.status !== 'online') return;
  currentModeId = s.currentMode ? s.currentMode.id : null;
  $('#stat-tweaks').textContent = `${s.appliedCount} de ${s.catalogCount}`;
  $('#stat-timer').textContent = s.timerBoosted ? '0.5 ms' : '1.0 ms';
  const games = s.activeGames || 0;
  $('#pill-games').hidden = games === 0;
  $('#pill-games-text').textContent = `${games} juego${games === 1 ? '' : 's'} optimizado${games === 1 ? '' : 's'}`;
  updateModeLabel();
}

async function loadSystem() {
  const s = await api('/api/system');
  $('#pill-admin').hidden = s.isAdmin !== true;
  $('#pill-noadmin').hidden = s.isAdmin !== false;
  windowsTools.setAdmin(s.isAdmin === true);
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

  $('#hw-cpu').textContent = hw.cpu?.name || 'CPU no disponible';
  $('#hw-gpu').textContent = hw.gpu?.name || 'GPU no disponible';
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
  $('#equipment-mode-description').textContent = p ? p.description : 'Sin perfil aplicado';
  if (modeMenu.hidden) buildModeMenu(); // never rebuild under the user's focus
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
    'Restaurar ajustes del catálogo',
    'Se desharán los ajustes del catálogo aplicados por Cands y se activará el plan equilibrado. No reinstala aplicaciones, restaura tareas eliminadas ni recupera archivos limpiados. Revisa esas operaciones en sus herramientas.',
    async () => {
      const res = await api('/api/profile/restore', 'POST');
      if (!res.success) showToast('Restauración incompleta', res.error || 'Revisa los ajustes pendientes antes de volver a intentarlo.', 'error');
      else showToast('Restauración completa', `${res.revertedCount} ajustes deshechos.`, 'success');
      await loadStatus();
      if (currentTab === 'catalog') loadCatalog();
      if (currentTab === 'modes') renderModes();
      if (currentTab === 'history') loadHistory();
      if (currentTab === 'network') loadNetworkOptimizers();
      if (currentTab === 'graphics') loadGraphics();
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
      btn.setAttribute('aria-label', `Activar modo ${p.name}`);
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
  if (!open) modeMenu.hidePopover();
  modeMenu.hidden = !open;
  modeTrigger.setAttribute('aria-expanded', String(open));
  if (open) {
    const rect = modeTrigger.getBoundingClientRect();
    modeMenu.style.right = `${Math.max(12, window.innerWidth - rect.right)}px`;
    modeMenu.style.bottom = `${Math.max(12, window.innerHeight - rect.top + 8)}px`;
    modeMenu.showPopover();
    $('button', modeMenu)?.focus();
  }
}

modeTrigger.addEventListener('click', () => setMenu(modeMenu.hidden));
modeMenu.addEventListener('click', (e) => {
  const item = e.target.closest('button[data-mode]');
  if (!item) return;
  setMenu(false);
  if (equipmentDialog.open) { equipmentDialog.close(); equipmentOpen.focus(); }
  else modeTrigger.focus();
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
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMenu(false); modeTrigger.focus(); }
  if (e.key === 'Tab') { setMenu(false); modeTrigger.focus(); }
});
document.addEventListener('click', (e) => {
  if (!modeMenu.hidden && !e.target.closest('#mode-dropdown')) setMenu(false);
});
window.addEventListener('resize', () => { if (!modeMenu.hidden) setMenu(false); });

/* ---------- graphics ---------- */
const GRAPHICS_ICONS = { perf_hags: 'gpu', perf_gamemode: 'gamepad', perf_gamedvr: 'play', priv_nvidia_telemetry: 'shield' };
let graphicsData = null, graphicsBusy = false, graphicsRequest = 0;

async function loadGraphics() {
  const request = ++graphicsRequest;
  $('#graphics-state').hidden = false;
  $('#graphics-message').textContent = 'Leyendo los ajustes…';
  $('#graphics-retry').hidden = true;
  const data = await api('/api/graphics');
  if (request !== graphicsRequest) return;
  if (!Array.isArray(data.tweaks)) {
    $('#graphics-content').hidden = true;
    $('#graphics-message').textContent = data.error || 'No se pudieron leer los ajustes.';
    $('#graphics-retry').hidden = false;
    return;
  }
  graphicsData = data;
  $('#graphics-state').hidden = true;
  $('#graphics-content').hidden = false;
  $('#graphics-gpu').textContent = data.gpu?.name || 'GPU no disponible';
  $('#graphics-driver').textContent = data.gpu?.driverVersion ? `Controlador ${data.gpu.driverVersion}` : 'Información del controlador no disponible';
  $('#graphics-panel').hidden = !data.canOpenPanel;
  $('#graphics-vendor-guide').textContent = data.canOpenPanel
    ? 'En NVIDIA, abre «Administrar la configuración 3D» y selecciona «Configuración de programa». Ajusta solo el juego que quieras probar.'
    : 'Abre la aplicación de tu fabricante desde Windows. La disponibilidad de cada opción depende de la GPU, el controlador y el juego.';
  renderGraphics();
}

function renderGraphics() {
  const applied = graphicsData.tweaks.filter((t) => t.isApplied);
  $('#graphics-change-count').textContent = applied.length;
  const tiles = $('#graphics-tiles');
  tiles.replaceChildren();
  for (const tweak of graphicsData.tweaks) {
    const tile = document.createElement('article');
    tile.className = `card graphics-tile${tweak.isApplied ? ' is-applied' : ''}`;
    tile.innerHTML = `<div class="graphics-tile-head">${icon(GRAPHICS_ICONS[tweak.id])}<label class="switch"><input id="graphics-${escapeHtml(tweak.id)}" type="checkbox" role="switch" aria-labelledby="title-${escapeHtml(tweak.id)}" aria-describedby="desc-${escapeHtml(tweak.id)}" ${tweak.isApplied ? 'checked' : ''} ${graphicsBusy ? 'disabled' : ''}><span class="track"></span></label></div>
      <h3 id="title-${escapeHtml(tweak.id)}">${escapeHtml(tweak.title)}</h3>
      <p id="desc-${escapeHtml(tweak.id)}">${escapeHtml(tweak.desc)}</p>
      <div class="graphics-tile-meta"><span class="${tweak.status === 'pending' ? 'warn' : tweak.isApplied ? 'applied' : ''}">${tweak.status === 'pending' ? 'Restauración pendiente' : tweak.isApplied ? 'Aplicado por Cands' : 'Sin aplicar en Cands'}</span>${tweak.restart === 'reboot' ? '<span class="warn">· Requiere reinicio</span>' : ''}</div>`;
    const input = $('input', tile);
    input.addEventListener('change', () => {
      const want = input.checked;
      input.checked = tweak.isApplied;
      confirmGraphicsChange(tweak, want);
    });
    tiles.appendChild(tile);
  }
  const changes = $('#graphics-applied');
  changes.innerHTML = applied.length ? '' : `<div class="empty-state">${icon('history')}<strong>Aún no has aplicado ajustes gráficos</strong><p class="muted">Solo aparecerán aquí los cambios guardados por Cands.</p></div>`;
  for (const tweak of applied) {
    const row = document.createElement('div');
    row.className = 'item';
    row.innerHTML = `<div class="item-main"><div class="item-title">${escapeHtml(tweak.title)}</div><p class="item-desc">${tweak.status === 'pending' ? 'La copia guardada se conserva. Vuelve a intentar restaurarla.' : 'Valores anteriores guardados para restaurar.'}</p></div><button class="btn btn-outline btn-sm" ${graphicsBusy ? 'disabled' : ''}>Deshacer</button>`;
    $('button', row).addEventListener('click', () => confirmGraphicsChange(tweak, false));
    changes.appendChild(row);
  }
}

function confirmGraphicsChange(tweak, want) {
  if (graphicsBusy) return;
  const details = want
    ? [tweak.desc, tweak.tip, ...(tweak.breaks || []).map((s) => `Puede afectar a: ${s}`), 'Se guardarán los valores anteriores. No se reiniciará el equipo automáticamente.'].filter(Boolean).join(' ')
    : 'Se restaurarán los valores guardados antes de aplicar este ajuste. Si requiere reiniciar, tendrás que hacerlo manualmente.';
  showConfirm(want ? `Aplicar: ${tweak.title}` : `Deshacer: ${tweak.title}`, details, async () => {
    graphicsBusy = true;
    renderGraphics();
    const res = await api(want ? '/api/tweak/apply' : '/api/tweak/revert', 'POST', { tweakId: tweak.id });
    graphicsBusy = false;
    showToast(res.success ? (want ? 'Ajuste aplicado' : 'Valores restaurados') : 'No se pudo completar el cambio',
      res.success ? (tweak.restart === 'reboot' ? 'Reinicia Windows para completar el cambio.' : tweak.title) : res.error || 'Prueba con permisos de administrador.',
      res.success ? 'success' : 'error');
    await loadStatus();
    if (currentTab === 'graphics') {
      await loadGraphics();
      if (document.activeElement === document.body) {
        const input = $(`#graphics-${tweak.id}`);
        const undo = $('#graphics-applied button');
        const target = input?.offsetParent ? input : undo?.offsetParent ? undo : $('[data-graphics-view][aria-pressed="true"]');
        target?.focus({ preventScroll: true });
      }
    }
  });
}

$$('[data-graphics-view]').forEach((button) => button.addEventListener('click', () => {
  $$('[data-graphics-view]').forEach((b) => {
    const selected = b === button;
    b.setAttribute('aria-pressed', String(selected));
    $(`#graphics-${b.dataset.graphicsView}`).hidden = !selected;
  });
}));
$('#graphics-retry').addEventListener('click', loadGraphics);
$('#graphics-panel').addEventListener('click', async () => {
  const button = $('#graphics-panel');
  button.disabled = true;
  const res = await api('/api/graphics/panel', 'POST');
  button.disabled = false;
  showToast(res.success ? 'Apertura solicitada' : 'Panel de NVIDIA no disponible',
    res.success ? 'El panel se abre en una ventana independiente.' : res.error || 'Comprueba que el panel esté instalado.', res.success ? 'info' : 'error');
});

/* ---------- catalog ---------- */
async function loadCatalog() {
  const data = await api('/api/catalog');
  allTweaks = data.catalog || [];
  $('#catalog-search').value = searchQuery;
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

function catalogCountText(shown) {
  const active = allTweaks.filter((t) => t.isApplied).length;
  return `${shown} de ${allTweaks.length} ajustes · ${active} activos`;
}

function resetCatalogFilters() {
  searchQuery = '';
  currentCategory = 'all';
  onlyActive = false;
  $('#catalog-only-active').checked = false;
  loadCatalog().then(() => $('#catalog-search').focus());
}

function catalogBadges(t) {
  return [
    `<span class="badge">${escapeHtml(catLabel(t.sec))}</span>`,
    t.restart === 'reboot' ? '<span class="badge warn">Reinicio</span>' : '',
    (t.profile === 'high' || t.profile === 'max') ? '<span class="badge">Avanzado</span>' : '',
    t.risk === 'Seguridad' ? '<span class="badge warn">Seguridad</span>' : ''
  ].join('');
}

async function changeCatalogChoice(group, select, selectedValue) {
  const members = allTweaks.filter((tweak) => tweak.choiceGroup === group);
  const active = members.find((tweak) => tweak.isApplied);
  const target = members.find((tweak) => tweak.choiceValue === selectedValue);
  if (active === target) return;
  select.disabled = true;

  const update = async (tweak, want) => api(want ? '/api/tweak/apply' : '/api/tweak/revert', 'POST', { tweakId: tweak.id });
  try {
    if (active) {
      const reverted = await update(active, false);
      if (!reverted.success) throw new Error(reverted.error || 'No se pudo restaurar el valor anterior.');
      active.isApplied = false;
    }
    if (target) {
      const applied = await update(target, true);
      if (!applied.success) throw new Error(applied.error || 'No se pudo aplicar la opción.');
      target.isApplied = true;
    }
    showToast(target ? 'Opción aplicada' : 'Valor original restaurado', target?.choiceLabel || active?.choiceTitle || 'Ajuste de Windows', target ? 'success' : 'info');
  } catch (error) {
    showToast('No se pudo cambiar la opción', error.message, 'error');
  } finally {
    await loadCatalog();
    await loadStatus();
  }
}

function renderChoiceGroup(group) {
  const members = allTweaks.filter((tweak) => tweak.choiceGroup === group);
  const active = members.find((tweak) => tweak.isApplied);
  const title = members[0].choiceTitle || members[0].title;
  const row = document.createElement('div');
  row.className = 'item catalog-choice-row';
  row.innerHTML = `
    <div class="item-main">
      <div class="item-title">${escapeHtml(title)}${catalogBadges(members[0])}</div>
      <p class="item-desc">${escapeHtml(members[0].desc || '')}</p>
      <p class="muted small">Al cambiar de opción, Cands restaura primero el valor original guardado.</p>
    </div>
    <label class="catalog-choice-control"><span class="sr-only">${escapeHtml(title)}</span>
      <select class="input" data-choice-group="${escapeHtml(group)}" aria-label="${escapeHtml(title)}">
        <option value="">Usar valor original</option>
        ${members.map((tweak) => `<option value="${escapeHtml(tweak.choiceValue)}">${escapeHtml(tweak.choiceLabel || tweak.title)}</option>`).join('')}
      </select>
    </label>`;
  const select = $('select', row);
  select.value = active?.choiceValue || '';
  select.addEventListener('change', () => {
    const target = members.find((tweak) => tweak.choiceValue === select.value);
    const selected = select.value;
    select.value = active?.choiceValue || '';
    const apply = () => changeCatalogChoice(group, select, selected);
    if (target?.requiresConfirmation) showConfirm(target.title, target.confirmText || 'Confirma esta modificación de Windows.', apply);
    else apply();
  });
  return row;
}

async function changeCatalogToggle(tweak, input, want) {
  const perform = async () => {
    input.disabled = true;
    const result = await api(want ? '/api/tweak/apply' : '/api/tweak/revert', 'POST', { tweakId: tweak.id });
    input.disabled = false;
    if (result.success) {
      tweak.isApplied = want;
      $('#catalog-count').textContent = catalogCountText($$('.item', $('#tweaks-container')).length);
      showToast(want ? 'Ajuste aplicado' : 'Ajuste revertido', tweak.title, want ? 'success' : 'info');
    } else {
      input.checked = !want;
      showToast('No se pudo cambiar el ajuste', result.error || 'Prueba a abrir la app como administrador.', 'error');
    }
    await loadStatus();
  };
  if (want && tweak.requiresConfirmation) {
    input.checked = tweak.isApplied;
    showConfirm(tweak.title, tweak.confirmText || 'Confirma esta modificación de Windows.', perform);
  } else perform();
}

function renderCatalog() {
  const box = $('#tweaks-container');
  const q = searchQuery.toLowerCase();
  const rows = allTweaks.filter((t) =>
    (currentCategory === 'all' || t.sec === currentCategory) &&
    (!onlyActive || t.isApplied) &&
    (!q || [t.title, t.desc, t.choiceTitle, t.choiceLabel].some((value) => (value || '').toLowerCase().includes(q))));
  $('#catalog-count').textContent = catalogCountText(rows.length);

  if (!rows.length) {
    const nothingActive = onlyActive && !q && currentCategory === 'all';
    const title = nothingActive ? 'Todavía no has activado ningún ajuste' : 'Ningún ajuste coincide';
    const hint = nothingActive ? 'Activa ajustes desde esta lista o aplica un modo 1 clic.' : 'Prueba con otra palabra o quita los filtros.';
    box.innerHTML = `<div class="empty-state">${icon('search')}<p><strong>${title}</strong></p><p class="muted">${hint}</p><button class="btn btn-outline btn-sm" id="catalog-reset">Quitar filtros</button></div>`;
    $('#catalog-reset').addEventListener('click', resetCatalogFilters);
    return;
  }
  box.innerHTML = '';
  const renderedGroups = new Set();
  rows.forEach((t) => {
    if (t.choiceGroup) {
      if (renderedGroups.has(t.choiceGroup)) return;
      renderedGroups.add(t.choiceGroup);
      box.appendChild(renderChoiceGroup(t.choiceGroup));
      return;
    }
    const row = document.createElement('div');
    row.className = 'item';
    row.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(t.title)}${catalogBadges(t)}</div>
        <div class="item-desc">${escapeHtml(t.desc)}</div>
      </div>
      <label class="switch"><input type="checkbox" role="switch" aria-label="${escapeHtml(t.title)}" ${t.isApplied ? 'checked' : ''}><span class="track"></span></label>`;
    const input = $('input', row);
    input.addEventListener('change', () => changeCatalogToggle(t, input, input.checked));
    box.appendChild(row);
  });
}

$('#catalog-search').addEventListener('input', (e) => { searchQuery = e.target.value.trim(); renderCatalog(); });
$('#catalog-only-active').addEventListener('change', (e) => { onlyActive = e.target.checked; renderCatalog(); });

/* ---------- game center ---------- */
function agoText(ts) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return 'hace unos segundos';
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  return `hace ${Math.floor(m / 60)} h ${m % 60} min`;
}

function whyNotOptimized(g, s) {
  if (!s.autoDetect) return 'La detección está desactivada.';
  if (!g.profiled && !s.autoOptimizeKnown) return 'La optimización automática está desactivada. Añade un perfil para optimizarlo siempre.';
  return '';
}

async function loadGameCenter() {
  const data = await api('/api/booster/status');
  if (!data.settings) { showToast('No se pudo leer el estado', data.error || 'Error desconocido', 'error'); return; }
  const s = data.settings;
  $$('[data-setting]').forEach((i) => { i.checked = Boolean(s[i.dataset.setting]); });
  $('#known-count').textContent = data.knownCount;

  const open = $('#open-games');
  open.innerHTML = data.detected.length ? '' : '<p class="empty-text">No se detecta ningún juego abierto. Si tu juego no aparece, ábrelo en primer plano y pulsa «Buscar otra vez», o elige su .exe arriba.</p>';
  data.detected.forEach((g) => {
    const row = document.createElement('div');
    row.className = 'item';
    row.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(g.name)}${g.profiled ? '<span class="badge">Perfil</span>' : ''}${g.optimized ? '<span class="badge ok">Optimizado</span>' : '<span class="badge">Sin optimizar</span>'}</div>
        <div class="item-desc">PID ${Number(g.pid)}${g.optimized ? '' : ` · ${escapeHtml(whyNotOptimized(g, s))}`}</div>
      </div>`;
    open.appendChild(row);
  });

  const sess = $('#sessions');
  sess.innerHTML = data.activeGames.length ? '' : '<p class="empty-text">Ningún juego optimizado está abierto ahora.</p>';
  data.activeGames.forEach((g) => {
    const tags = ['Prioridad alta', 'Núcleo 0 libre', 'Memoria liberada'];
    if (data.timerResolution === 0.5) tags.push('Temporizador 0,5 ms');
    const row = document.createElement('div');
    row.className = 'item';
    row.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(g.name)}<span class="badge ok">Activo</span></div>
        <div class="item-desc">Optimizado ${agoText(g.boostedAt)}</div>
        <div class="tags">${tags.map((t) => `<span class="badge">${t}</span>`).join('')}</div>
      </div>`;
    sess.appendChild(row);
  });

  const prof = $('#profiles');
  prof.innerHTML = data.customGames.length ? '' : '<p class="empty-text">Todavía no hay perfiles. Elige un .exe o escribe su nombre para añadir un juego: los de esta lista siempre se optimizan al abrirse, aunque desactives la optimización automática.</p>';
  data.customGames.forEach((name) => {
    const row = document.createElement('div');
    row.className = 'item';
    row.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(name)}</div>
        <div class="item-desc">Se optimiza siempre que se abra.</div>
      </div>
      <button class="icon-btn" aria-label="Quitar ${escapeHtml(name)}" title="Quitar">${icon('trash')}</button>`;
    $('button', row).addEventListener('click', async () => {
      const res = await api('/api/booster/game/remove', 'POST', { exe: name });
      if (res.success) { showToast('Perfil eliminado', name, 'info'); loadGameCenter(); }
      else showToast('No se pudo quitar', res.error || 'Error desconocido', 'error');
    });
    prof.appendChild(row);
  });
}

$$('[data-setting]').forEach((input) => input.addEventListener('change', async () => {
  const want = input.checked;
  input.disabled = true;
  const res = await api('/api/booster/settings', 'POST', { [input.dataset.setting]: want });
  input.disabled = false;
  if (!res.success) {
    input.checked = !want;
    showToast('No se pudo guardar el ajuste', res.error || 'Error desconocido', 'error');
    return;
  }
  loadGameCenter();
}));

$('#btn-rescan').addEventListener('click', async () => {
  const btn = $('#btn-rescan');
  btn.disabled = true;
  $('span', btn).textContent = 'Buscando…';
  await loadGameCenter();
  btn.disabled = false;
  $('span', btn).textContent = 'Buscar otra vez';
});

async function addGameProfile(name) {
  const res = await api('/api/booster/game', 'POST', { exe: name });
  if (res.success) {
    showToast('Perfil añadido', `${res.exe} se optimizará siempre que se abra.`, 'success');
    $('#custom-game-input').value = '';
    loadGameCenter();
    return;
  }
  const dup = /ya está/i.test(res.error || '');
  showToast(dup ? 'Ya está en la lista' : 'Ejecutable no válido', res.error || 'Debe terminar en .exe', dup ? 'info' : 'error');
  $('#custom-game-input').focus();
}

$('#add-game-form').addEventListener('submit', (e) => {
  e.preventDefault();
  addGameProfile($('#custom-game-input').value.trim());
});
$('#btn-pick-exe').addEventListener('click', () => $('#game-file').click());
$('#game-file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) addGameProfile(file.name); // the browser only exposes the file name, which is all we match on
});

/* ---------- cleaner ---------- */
const SHADER_IDS = ['dx_cache', 'nvidia_cache', 'amd_cache'];
const TEMP_IDS = ['user_temp', 'windows_temp', 'crash_dumps'];
const cleanerChecks = () => $$('#cleaner-targets-container input[type="checkbox"]');

function resetCleaner() {
  $('#cleaner-targets-container').innerHTML = '';
  $('#cleaner-empty').hidden = false;
  $('#cleaner-filters').hidden = true;
  $('#cleaner-total-space').textContent = 'Sin analizar';
  $('#btn-scan-cleaner').className = 'btn btn-light';
  const run = $('#btn-run-cleaner');
  run.className = 'btn btn-outline';
  run.disabled = true;
  run.textContent = 'Limpiar seleccionados';
}

function updateCleanerSelection() {
  const checked = cleanerChecks().filter((c) => c.checked);
  const mb = checked.reduce((sum, c) => sum + Number(c.dataset.mb || 0), 0);
  const run = $('#btn-run-cleaner');
  run.disabled = checked.length === 0;
  run.textContent = checked.length ? `Limpiar ${Math.round(mb * 10) / 10} MB` : 'Limpiar seleccionados';
}

$('#btn-scan-cleaner').addEventListener('click', async () => {
  const btn = $('#btn-scan-cleaner');
  btn.disabled = true; btn.textContent = 'Analizando…';
  const data = await api('/api/cleaner/scan', 'POST');
  btn.disabled = false; btn.textContent = 'Analizar espacio';
  if (!data.targets) { showToast('No se pudo analizar', data.error || 'Error desconocido', 'error'); return; }

  $('#cleaner-empty').hidden = true;
  $('#cleaner-total-space').textContent = `${data.totalMb} MB encontrados`;
  const box = $('#cleaner-targets-container');
  box.innerHTML = data.targets.length ? '' : '<p class="empty-text">No se encontró nada que limpiar. Tu equipo ya está al día.</p>';
  data.targets.forEach((t) => {
    const row = document.createElement('div');
    row.className = 'item';
    row.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(t.name)}<span class="badge">${escapeHtml(t.mb)} MB · ${t.files} archivos</span></div>
        <div class="item-desc">${escapeHtml(t.desc)}${t.warnings?.length ? `<p class="warn-text small">${t.warnings.map(escapeHtml).join(' ')}</p>` : ''}${t.skippedFiles ? `<p class="warn-text small">${t.skippedFiles} archivos no accesibles durante el análisis.</p>` : ''}</div>
      </div>
      <label class="switch"><input type="checkbox" role="switch" aria-label="${escapeHtml(t.name)}" ${t.recommended === false ? '' : 'checked'} data-target-id="${escapeHtml(t.id)}" data-mb="${escapeHtml(t.mb)}"><span class="track"></span></label>`;
    box.appendChild(row);
  });
  $('#cleaner-filters').hidden = data.targets.length === 0;
  $('#btn-scan-cleaner').className = 'btn btn-outline';
  $('#btn-run-cleaner').className = 'btn btn-light';
  updateCleanerSelection();
});

function selectCleaner(pred) {
  cleanerChecks().forEach((c) => { c.checked = pred(c.dataset.targetId); });
  updateCleanerSelection();
}
$('#cleaner-targets-container').addEventListener('change', updateCleanerSelection);
$('#btn-select-all-cleaner').addEventListener('click', () => selectCleaner(() => true));
$('#btn-select-shaders-cleaner').addEventListener('click', () => selectCleaner((id) => SHADER_IDS.includes(id)));
$('#btn-select-temp-cleaner').addEventListener('click', () => selectCleaner((id) => TEMP_IDS.includes(id)));

$('#btn-run-cleaner').addEventListener('click', () => {
  const checked = cleanerChecks().filter((c) => c.checked);
  if (!checked.length) return;
  const mb = Math.round(checked.reduce((sum, c) => sum + Number(c.dataset.mb || 0), 0) * 10) / 10;
  const n = checked.length;
  showConfirm(
    'Limpiar archivos',
    `Se eliminarán unos ${mb} MB de ${n} ${n === 1 ? 'ubicación' : 'ubicaciones'}. Los archivos en uso se omiten. Esta acción no se puede deshacer.`,
    async () => {
      const btn = $('#btn-run-cleaner');
      btn.disabled = true; btn.textContent = 'Limpiando…';
      const res = await api('/api/cleaner/clean', 'POST', { targetIds: checked.map((c) => c.dataset.targetId) });
      if (!res.success) {
        showToast(res.partial ? 'Limpieza parcial' : 'No se pudo limpiar', res.error || `${res.freedMb || 0} MB liberados; ${res.skippedFiles || 0} archivos omitidos. Revisa los resultados antes de repetir.`, 'error');
        updateCleanerSelection();
        return;
      }
      const skipped = res.inUseFiles ? ` ${res.inUseFiles} en uso omitidos.` : '';
      showToast('Limpieza completada', `${res.freedMb} MB liberados.${skipped}`, 'success');
      $('#btn-scan-cleaner').click();
    }
  );
});

/* ---------- network ---------- */
const NET_PACKETS = 40;
const NET_STABILITY_SECONDS = 60;
const netRun = { active: null, stop: false };
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
const setLabel = (btn, text) => { const s = $('span', btn); if (s) s.textContent = text; };
const NET_BUTTONS = ['#btn-ping', '#btn-stability', '#btn-bufferbloat', '#btn-audit', '#btn-benchmark-dns'];
let netOptimizerBusy = false;
let netOptimizerLoad = 0;

function optimizerButtonDisabled(button) {
  return netOptimizerBusy || netRun.active !== null || button.dataset.blocked === 'true';
}

async function loadNetworkOptimizers(focusId = null) {
  const sequence = ++netOptimizerLoad;
  const box = $('#net-optimizer-content');
  const detailsOpen = $('details', box)?.open || false;
  box.setAttribute('aria-busy', 'true');
  box.innerHTML = '<p class="muted">Cargando ajustes…</p>';
  const data = await api('/api/network/optimizers');
  if (sequence !== netOptimizerLoad) return;
  box.setAttribute('aria-busy', 'false');
  if (!Array.isArray(data.optimizers)) {
    box.innerHTML = `<p class="alert bad" role="alert">${escapeHtml(data.error || 'No se pudieron cargar los ajustes. Pulsa «Actualizar estado» para volver a intentarlo.')}</p>`;
    return;
  }
  if (!data.optimizers.length) {
    box.innerHTML = '<p class="empty-text">No hay ajustes de red disponibles en este catálogo.</p>';
    return;
  }
  box.innerHTML = '<div class="list" id="net-recommended"></div><details class="optimizer-details"><summary>Ajustes situacionales</summary><p class="muted note">Solo si resuelven un problema que has medido. Revisa sus efectos antes de aplicar.</p><div class="list" id="net-situational"></div></details>';
  $('details', box).open = detailsOpen;
  data.optimizers.forEach((t) => {
    const blocked = t.isApplied && !t.canRestore;
    const row = document.createElement('div');
    row.className = 'item optimizer-row';
    row.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(t.title)}${t.isApplied ? `<span class="badge ${t.restoreRequired ? 'warn' : 'ok'}">${t.restoreRequired ? 'Restauración pendiente' : 'Aplicado por Cands'}</span>` : ''}</div>
        <p class="item-desc">${escapeHtml(t.desc)}</p>
        <p class="muted note" id="optimizer-tip-${escapeHtml(t.id)}">${escapeHtml(t.tip || '')}</p>
        ${blocked ? '<p class="note optimizer-warning">Aplicado con una versión antigua, sin copia del valor anterior. No se puede recuperar ese valor desde la app.</p>' : ''}
      </div>
      <button class="btn btn-outline btn-sm optimizer-action" data-optimizer="${escapeHtml(t.id)}" data-blocked="${blocked}" aria-describedby="optimizer-tip-${escapeHtml(t.id)}" aria-label="${t.isApplied ? 'Deshacer' : 'Aplicar'} ${escapeHtml(t.title)}">${blocked ? 'Sin copia anterior' : t.isApplied ? 'Deshacer' : 'Aplicar'}</button>`;
    const button = $('button', row);
    button.disabled = optimizerButtonDisabled(button);
    button.addEventListener('click', () => {
      const run = () => changeNetworkOptimizer(t, button);
      if (!t.isApplied && t.group === 'situational') showConfirm(`Aplicar: ${t.title}`, `${t.desc} ${t.tip}`, run);
      else run();
    });
    $(t.group === 'recommended' ? '#net-recommended' : '#net-situational', box).appendChild(row);
    if (focusId === t.id && t.group !== 'recommended') $('details', box).open = true;
  });
  if (focusId && currentTab === 'network') $(`[data-optimizer="${focusId}"]`, box)?.focus();
}

async function changeNetworkOptimizer(tweak, button) {
  if (netOptimizerBusy || netRun.active !== null) {
    $('#net-optimizer-status').textContent = 'Espera a que termine la medición antes de cambiar ajustes.';
    return;
  }
  netOptimizerBusy = true;
  setNetBusy(null);
  const previousLabel = button.textContent;
  button.textContent = tweak.isApplied ? 'Restaurando…' : 'Aplicando…';
  $('#net-optimizer-status').textContent = '';
  try {
    const response = await api(tweak.isApplied ? '/api/tweak/revert' : '/api/tweak/apply', 'POST', { tweakId: tweak.id });
    if (!response.success) {
      button.textContent = previousLabel;
      $('#net-optimizer-status').textContent = response.error || 'No se pudo cambiar el ajuste. Abre la app como administrador.';
      if (response.restoreRequired) await loadNetworkOptimizers(tweak.id);
      return;
    }
    $('#net-optimizer-status').textContent = tweak.isApplied
      ? `${tweak.title}: se restauró el valor anterior.`
      : `${tweak.title}: aplicado. Compara ahora tus mediciones.`;
    await loadNetworkOptimizers(tweak.id);
    loadStatus();
  } finally {
    netOptimizerBusy = false;
    setNetBusy(null);
    if (currentTab === 'network') $(`[data-optimizer="${tweak.id}"]`)?.focus();
  }
}

$('#btn-refresh-optimizers').addEventListener('click', () => loadNetworkOptimizers());

function setNetBusy(activeSel, stoppable = false) {
  netRun.active = activeSel;
  NET_BUTTONS.forEach((sel) => { $(sel).disabled = netOptimizerBusy || (activeSel !== null && !(sel === activeSel && stoppable)); });
  $$('.optimizer-action').forEach((button) => { button.disabled = optimizerButtonDisabled(button); });
  $('#btn-refresh-optimizers').disabled = netOptimizerBusy || activeSel !== null;
}

async function loadNetTargets() {
  const sel = $('#net-target');
  if (sel.options.length) return;
  const data = await api('/api/network/targets');
  (data.targets || []).forEach((t) => sel.add(new Option(t.name, t.id)));
}

function niceCeil(v) {
  for (const s of [20, 50, 100, 200, 500, 1000, 2000]) if (v <= s) return s;
  return Math.ceil(v / 1000) * 1000;
}

function renderChart(el, samples, label, slots = 0) {
  const W = 1000, H = 160, L = 46, R = 10, T = 12, B = 20;
  const valid = samples.filter((s) => typeof s === 'number');
  const top = niceCeil(Math.max(20, ...valid));
  const n = Math.max(samples.length, slots);
  const x = (i) => L + (n <= 1 ? 0 : (i / (n - 1)) * (W - L - R));
  const y = (v) => T + (H - T - B) * (1 - Math.min(v, top) / top);
  const base = y(0);

  let svg = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const yy = y(top * f);
    const lab = f === 0 || f === 0.5 || f === 1 ? `<text class="axis" x="${L - 8}" y="${yy + 4}" text-anchor="end">${Math.round(top * f)}</text>` : '';
    return `<line class="g" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/>${lab}`;
  }).join('');

  // split into runs of consecutive received packets
  const runs = [];
  let cur = [];
  samples.forEach((s, i) => {
    if (typeof s === 'number') cur.push([x(i), y(s)]);
    else { if (cur.length) runs.push(cur); cur = []; svg += `<rect class="lost" x="${x(i) - 1.5}" y="${base - 9}" width="3" height="9" rx="1"/>`; }
  });
  if (cur.length) runs.push(cur);
  runs.forEach((r) => {
    if (r.length === 1) { svg += `<circle class="dot" cx="${r[0][0]}" cy="${r[0][1]}" r="3"/>`; return; }
    const pts = r.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`);
    svg += `<path class="area" d="M${r[0][0].toFixed(1)} ${base} L${pts.join(' L')} L${r[r.length - 1][0].toFixed(1)} ${base}Z"/>`;
    svg += `<path class="line" d="M${pts.join(' L')}"/>`;
  });

  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${svg}</svg>`;
  el.setAttribute('aria-label', label);
}

const fmt = (v, unit) => (v == null ? '—' : `${v}<small>${unit}</small>`);
function showPingStats(s) {
  $('#m-avg').innerHTML = fmt(s.avg, 'ms');
  $('#m-jitter').innerHTML = fmt(s.jitter, 'ms');
  $('#m-loss').innerHTML = s.sent ? fmt(s.lossPct, '%') : '—';
  $('#m-range').innerHTML = s.avg == null ? '—' : `${s.min} / ${s.max} / ${s.p95}<small>ms</small>`;
  $('#equipment-ping').textContent = s.avg == null ? 'Sin respuesta' : `${s.avg} ms · jitter ${s.jitter} ms`;
  $('#equipment-ping-note').textContent = `Última prueba · ${$('#net-target').selectedOptions[0]?.textContent || 'destino seleccionado'}`;
}

// Sequential single-packet probes so the chart and metrics update live.
async function runProbes({ total, intervalMs, chartEl, onStats }) {
  const providerId = $('#net-target').value;
  const samples = [];
  while (samples.length < total && !netRun.stop) {
    const t0 = performance.now();
    const res = await api('/api/network/ping', 'POST', { providerId, count: 1 });
    if (!res.samples) return { samples, error: res.error || 'Error desconocido' };
    samples.push(res.samples[0]);
    renderChart(chartEl, samples, `Latencia de ${samples.length} paquetes`, total);
    onStats(await api('/api/network/stats', 'POST', { samples }));
    const wait = intervalMs - (performance.now() - t0);
    if (wait > 0 && samples.length < total && !netRun.stop) await sleepMs(wait);
  }
  return { samples };
}

async function netTest(sel, idleLabel, busyLabel, job, stoppable = false) {
  if (netRun.active === sel) { netRun.stop = true; return; } // second click = stop
  const btn = $(sel);
  netRun.stop = false;
  setNetBusy(sel, stoppable);
  setLabel(btn, busyLabel);
  try { await job(); } finally {
    setNetBusy(null);
    setLabel(btn, idleLabel);
  }
}

$('#btn-ping').addEventListener('click', () => netTest('#btn-ping', `Medir ${NET_PACKETS} paquetes`, 'Detener', async () => {
  const { samples, error } = await runProbes({ total: NET_PACKETS, intervalMs: 100, chartEl: $('#ping-chart'), onStats: showPingStats });
  if (error) showToast('No se pudo medir', error, 'error');
  else if (samples.length && samples.every((s) => s === null)) showToast('Sin respuesta', 'Ningún paquete llegó al destino. Prueba con otro servidor o revisa tu conexión.', 'warning');
}, true));

$('#btn-stability').addEventListener('click', () => netTest('#btn-stability', 'Probar 60 s', 'Detener', async () => {
  const summary = $('#stab-summary');
  summary.textContent = 'Midiendo…';
  let last = null;
  const { samples, error } = await runProbes({
    total: NET_STABILITY_SECONDS, intervalMs: 1000, chartEl: $('#stab-chart'),
    onStats: (s) => {
      last = s;
      const lost = s.sent - s.received;
      summary.textContent = `${s.sent}/${NET_STABILITY_SECONDS} s · ${s.peaks} picos · ${lost} pérdidas · ${s.outages} cortes · ping medio ${s.avg ?? '—'} ms · p95 ${s.p95 ?? '—'} ms`;
    }
  });
  if (error) { summary.textContent = ''; showToast('No se pudo medir', error, 'error'); return; }
  if (last && samples.length === NET_STABILITY_SECONDS) {
    const ok = last.outages === 0 && last.lossPct < 1 && last.peaks <= 2;
    showToast(ok ? 'Conexión estable' : 'Conexión con problemas', ok ? 'Sin cortes ni pérdidas relevantes en un minuto.' : `${last.outages} cortes, ${last.lossPct} % de pérdida, ${last.peaks} picos.`, ok ? 'success' : 'warning');
  }
}, true));

$('#btn-bufferbloat').addEventListener('click', () => netTest('#btn-bufferbloat', 'Probar', 'Midiendo…', async () => {
  const box = $('#bb-result');
  box.innerHTML = '<p class="muted">Midiendo ping en reposo y bajo descarga. Tarda unos 20 segundos.</p>';
  const r = await api('/api/network/bufferbloat', 'POST', { providerId: $('#net-target').value });
  if (!r.success) { box.innerHTML = ''; showToast('No se pudo medir', r.error || 'Error desconocido', 'error'); return; }
  const poor = r.grade === 'D' || r.grade === 'F';
  const advice = r.grade === 'A+' || r.grade === 'A' ? 'Tu conexión aguanta bien cuando la red está ocupada.'
    : r.grade === 'B' ? 'Se nota algo si alguien descarga mientras juegas.'
    : 'Si tu ping se dispara cuando alguien descarga, activa «QoS» o «Smart Queue» en tu router: no se puede hacer desde Windows.';
  box.innerHTML = `
    <div class="grade-row">
      <div class="grade${poor ? ' poor' : ''}" aria-label="Nota ${escapeHtml(r.grade)}">${escapeHtml(r.grade)}</div>
      <div>
        <p class="mono">En reposo <strong>${r.idleAvg} ms</strong> · con descarga <strong>${r.loadedAvg} ms</strong> · <strong>${r.increaseMs > 0 ? '+' : ''}${r.increaseMs} ms</strong></p>
        <p class="mono">Descarga generada ≈ <strong>${r.mbps} Mbps</strong></p>
        <p class="muted">${advice}</p>
      </div>
    </div>`;
}));

$('#btn-audit').addEventListener('click', () => netTest('#btn-audit', 'Auditar', 'Revisando…', async () => {
  const r = await api('/api/network/audit', 'POST', {});
  if (!r.findings) { showToast('No se pudo auditar', r.error || 'Error desconocido', 'error'); return; }
  const ICON = { ok: 'check', info: 'info', warn: 'alert', bad: 'alert' };
  $('#audit-results').innerHTML = r.findings.map((f) =>
    `<div class="alert ${f.level}">${icon(ICON[f.level] || 'info')}<div>${escapeHtml(f.text)}</div></div>`).join('');
}));

$('#btn-benchmark-dns').addEventListener('click', () => netTest('#btn-benchmark-dns', 'Medir', 'Midiendo…', async () => {
  const data = await api('/api/network/dns/benchmark');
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
      else showToast('No se pudo cambiar el DNS', res.error || 'Abre la app como administrador.', 'error');
    });
    box.appendChild(row);
  });
}));

$('#btn-flush-dns').addEventListener('click', async () => {
  const res = await api('/api/network/dns/flush', 'POST');
  if (res.success) showToast('Caché DNS vaciada', 'La caché del cliente DNS de Windows se ha limpiado.', 'success');
  else showToast('No se pudo vaciar la caché', res.error || 'Error desconocido', 'error');
});

renderChart($('#ping-chart'), [], 'Gráfica de latencia por paquete. Sin datos todavía.');
renderChart($('#stab-chart'), [], 'Gráfica de estabilidad. Sin datos todavía.');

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
$('#sens-form').addEventListener('submit', async (e) => {
  e.preventDefault();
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
  $('#btn-full-restore').disabled = applied.length === 0;
  if (!applied.length) { box.innerHTML = '<div class="empty-state">' + icon('history') + '<p><strong>No hay ajustes del catálogo registrados</strong></p><p class="muted">Cands no tiene cambios del catálogo pendientes de deshacer.</p></div>'; return; }
  box.innerHTML = '';
  applied.forEach((t) => {
    const row = document.createElement('div');
    row.className = 'item';
    row.innerHTML = `
      <div class="item-main">
        <div class="item-title">${escapeHtml(t.title)}<span class="badge">${escapeHtml(catLabel(t.sec))}</span>${t.restart === 'reboot' ? '<span class="badge warn">Reinicio</span>' : ''}</div>
        <div class="item-desc">${escapeHtml(t.desc)}</div>
      </div>
      <button class="btn btn-outline btn-sm" aria-label="Deshacer ${escapeHtml(t.title)}">${icon('undo', 'ic-sm')}Deshacer</button>`;
    $('button', row).addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const index = $$('button', box).indexOf(btn);
      btn.disabled = true;
      const res = await api('/api/tweak/revert', 'POST', { tweakId: t.id });
      if (!res.success) { btn.disabled = false; showToast('No se pudo revertir', res.error || 'Error desconocido', 'error'); return; }
      showToast('Ajuste revertido', t.title, 'info');
      loadStatus();
      await loadHistory();
      // The focused row is gone: land on its neighbour instead of <body>.
      const left = $$('button', box);
      (left[Math.min(index, left.length - 1)] || $('#h-history')).focus();
    });
    box.appendChild(row);
  });
}

$('#btn-full-restore').addEventListener('click', restoreDefaults);

/* ---------- command palette (Ctrl+K) ---------- */
const pal = { dialog: $('#palette'), input: $('#palette-input'), list: $('#palette-list'), status: $('#palette-status'), results: [], index: 0 };
const plain = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function showTweak(t) {
  searchQuery = t.title;
  currentCategory = 'all';
  onlyActive = false;
  $('#catalog-only-active').checked = false;
  navigate('catalog');
}

function paletteResults(query) {
  const q = plain(query.trim());
  const pages = Object.entries(TABS)
    .filter(([, label]) => !q || plain(label).includes(q))
    .map(([id, label]) => ({ kind: 'Sección', icon: TAB_ICON[id], label, run: () => navigate(id) }));
  // Title matches first; description-only matches fill the rest.
  const byTitle = q ? allTweaks.filter((t) => plain(t.title).includes(q)) : [];
  const byDesc = q ? allTweaks.filter((t) => !plain(t.title).includes(q) && plain(t.desc).includes(q)) : [];
  const tweaks = [...byTitle, ...byDesc].slice(0, 30)
    .map((t) => ({ kind: catLabel(t.sec), icon: 'sliders', label: t.title, run: () => showTweak(t) }));
  return [...pages, ...tweaks];
}

function selectPalette(i) {
  pal.index = i;
  $$('li', pal.list).forEach((li, n) => li.setAttribute('aria-selected', String(n === i)));
  pal.input.setAttribute('aria-activedescendant', pal.results.length ? `pal-${i}` : '');
  $(`#pal-${i}`, pal.list)?.scrollIntoView({ block: 'nearest' });
}

function renderPalette() {
  const raw = pal.input.value.trim();
  pal.results = paletteResults(raw);
  pal.list.innerHTML = pal.results.map((r, i) =>
    `<li role="option" id="pal-${i}" aria-selected="false" data-i="${i}">${icon(r.icon)}<span class="opt-main">${escapeHtml(r.label)}</span><span class="opt-kind">${escapeHtml(r.kind)}</span></li>`).join('');
  selectPalette(0);
  const n = pal.results.length;
  pal.status.textContent = n
    ? `${n} resultado${n === 1 ? '' : 's'}. Usa las flechas y pulsa Intro para abrir.`
    : `Sin resultados para «${raw}». Prueba con el nombre de una sección o de un ajuste.`;
}

function runPalette(i) {
  const r = pal.results[i];
  if (!r) return;
  pal.dialog.close(); // returns focus to the trigger first, then the action moves it to the page title
  r.run();
}

async function openPalette() {
  if (pal.dialog.open) return;
  pal.input.value = '';
  pal.dialog.showModal();
  renderPalette();
  if (!allTweaks.length) {
    const data = await api('/api/catalog');
    allTweaks = data.catalog || [];
    if (pal.dialog.open && pal.input.value) renderPalette();
  }
}

pal.input.addEventListener('input', renderPalette);
pal.input.addEventListener('keydown', (e) => {
  const n = pal.results.length;
  if (e.key === 'ArrowDown') { e.preventDefault(); if (n) selectPalette((pal.index + 1) % n); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); if (n) selectPalette((pal.index - 1 + n) % n); }
  else if (e.key === 'Enter') { e.preventDefault(); runPalette(pal.index); }
});
pal.list.addEventListener('click', (e) => {
  const li = e.target.closest('li[data-i]');
  if (li) runPalette(Number(li.dataset.i));
});
pal.dialog.addEventListener('click', (e) => { if (e.target === pal.dialog) pal.dialog.close(); }); // backdrop
$('#palette-open').addEventListener('click', openPalette);
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'k') return;
  e.preventDefault();
  if (!$('#confirm-modal').hidden) return;
  if (pal.dialog.open) pal.dialog.close(); else openPalette();
});
$('#skip-link').addEventListener('click', () => focusHeading(currentTab));

const windowsTools = createWindowsTools({
  api, icon, escapeHtml, showToast, showConfirm, navigate, focusHeading, currentTab: () => currentTab
});

const updateButton = $('#update-check');
const updateApi = window.cands?.updates;
if (!window.cands?.desktop || !updateApi) {
  updateButton.hidden = true;
} else {
  let updateState = { state: 'idle', version: null, percent: null };
  let promptedVersion = null;
  const busyUpdateStates = new Set(['checking', 'available', 'downloading', 'installing']);

  function renderUpdateStatus(status) {
    if (!status || typeof status.state !== 'string') return;
    updateState = status;
    const version = status.version ? ` ${status.version}` : '';
    const labels = {
      idle: 'Buscar actualizaciones',
      checking: 'Comprobando…',
      available: `Descargando${version}`,
      downloading: `Descargando ${status.percent ?? 0} %`,
      downloaded: `Instalar${version}`,
      installing: 'Reiniciando…',
      current: 'Buscar actualizaciones',
      error: 'Reintentar actualización',
      disabled: ''
    };
    const label = labels[status.state] || 'Buscar actualizaciones';
    $('span', updateButton).textContent = label;
    updateButton.setAttribute('aria-label', label);
    updateButton.title = label;
    updateButton.disabled = busyUpdateStates.has(status.state);
    updateButton.hidden = status.state === 'disabled';

    if (status.state === 'available' && status.version) {
      showToast('Actualización encontrada', `Descargando la versión ${status.version}.`, 'info');
    }
    if (status.state === 'downloaded' && status.version && promptedVersion !== status.version) {
      promptedVersion = status.version;
      showConfirm(
        'Actualización lista',
        `La versión ${status.version} se instalará al cerrar Cands. ¿Quieres reiniciar e instalarla ahora?`,
        async () => {
          try {
            if (!await updateApi.install()) showToast('No se pudo instalar', 'Cands seguirá abierto; vuelve a intentarlo más tarde.', 'error');
          } catch {
            showToast('No se pudo instalar', 'Cands seguirá abierto; vuelve a intentarlo más tarde.', 'error');
          }
        }
      );
    }
  }

  updateApi.onStatus(renderUpdateStatus);
  updateApi.getStatus().then(renderUpdateStatus).catch(() => { updateButton.hidden = true; });
  updateButton.addEventListener('click', async () => {
    if (updateState.state === 'downloaded') {
      renderUpdateStatus(updateState);
      return;
    }
    updateButton.disabled = true;
    try {
      const result = await updateApi.check();
      if (result.state === 'current') showToast('Cands está actualizado', 'No hay una versión nueva disponible.', 'success');
      else if (result.state === 'error') showToast('No se pudo comprobar', 'Revisa tu conexión e inténtalo de nuevo.', 'warning');
      renderUpdateStatus(result);
    } catch {
      updateButton.disabled = false;
      showToast('No se pudo comprobar', 'Revisa tu conexión e inténtalo de nuevo.', 'warning');
    }
  });
}

/* ---------- boot ---------- */
setInterval(() => { fetch('/api/heartbeat').catch(() => {}); }, 2500);
setInterval(() => { if (!document.hidden) loadStatus(); }, 5000);

(async function init() {
  await loadProfiles();
  loadSystem();
  loadTelemetry();
  const fromHash = location.hash.slice(1);
  navigate(TABS[fromHash] ? fromHash : 'dashboard', { focus: false });
})();
