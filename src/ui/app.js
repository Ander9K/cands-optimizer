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
const TAB_ICON = {
  dashboard: 'home', modes: 'zap', catalog: 'sliders', gamecenter: 'gamepad', cleaner: 'database',
  network: 'wifi', lab: 'flask', aim: 'crosshair', history: 'history'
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
  if (tab === 'gamecenter') loadGameCenter();
  if (tab === 'cleaner') resetCleaner();
  if (tab === 'network') loadNetTargets();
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
  const games = s.activeGames || 0;
  $('#pill-games').hidden = games === 0;
  $('#pill-games-text').textContent = `${games} juego${games === 1 ? '' : 's'} optimizado${games === 1 ? '' : 's'}`;
  updateModeLabel();
}

async function loadSystem() {
  const s = await api('/api/system');
  $('#pill-admin').hidden = s.isAdmin !== true;
  $('#pill-noadmin').hidden = s.isAdmin !== false;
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

function renderCatalog() {
  const box = $('#tweaks-container');
  const q = searchQuery.toLowerCase();
  const rows = allTweaks.filter((t) =>
    (currentCategory === 'all' || t.sec === currentCategory) &&
    (!onlyActive || t.isApplied) &&
    (!q || t.title.toLowerCase().includes(q) || (t.desc || '').toLowerCase().includes(q)));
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
        $('#catalog-count').textContent = catalogCountText(rows.length);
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
        <div class="item-desc">${escapeHtml(t.desc)}</div>
      </div>
      <label class="switch"><input type="checkbox" role="switch" aria-label="${escapeHtml(t.name)}" checked data-target-id="${escapeHtml(t.id)}" data-mb="${escapeHtml(t.mb)}"><span class="track"></span></label>`;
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
        showToast('No se pudo limpiar', res.error || 'Error desconocido', 'error');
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

function setNetBusy(activeSel, stoppable = false) {
  netRun.active = activeSel;
  NET_BUTTONS.forEach((sel) => { $(sel).disabled = activeSel !== null && !(sel === activeSel && stoppable); });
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
  if (!applied.length) { box.innerHTML = '<div class="empty-state">' + icon('history') + '<p><strong>No hay ajustes aplicados</strong></p><p class="muted">Windows está como lo dejó el fabricante.</p></div>'; return; }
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

/* ---------- boot ---------- */
setInterval(() => { fetch('/api/heartbeat').catch(() => {}); }, 2500);
setInterval(() => { if (!document.hidden) loadStatus(); }, 5000);

(async function init() {
  await loadProfiles();
  loadSystem();
  const fromHash = location.hash.slice(1);
  navigate(TABS[fromHash] ? fromHash : 'dashboard', { focus: false });
})();
