// Independent Windows management UI. Native identities are data, never commands.
export function createWindowsTools({ api, icon, escapeHtml: esc, showToast, showConfirm, navigate, currentTab, focusHeading }) {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const data = { startup: null, tasks: null, services: null, apps: null, powerPlans: null };
  const requests = { startup: 0, tasks: 0, services: 0, apps: 0, tools: 0, history: 0, info: 0 };
  const selectedApps = new Set();
  const number = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });
  let busy = false, admin = false, batch = false, cancelBatch = false, recycle = null;
  let batchResults = [];

  const utility = (id, label) => `<button class="btn btn-ghost btn-sm" data-win-utility="${id}">${label}</button>`;
  const search = (page, label) => `<div class="field grow"><label class="sr-only" for="${page}-search">${label}</label><input id="${page}-search" type="search" class="input" placeholder="${label}…" autocomplete="off"></div>`;
  const refresh = (page) => `<button class="btn btn-outline" data-win-refresh="${page}" aria-label="Actualizar lista">${icon('refresh', 'ic-sm')}</button>`;
  const listShell = (page) => `<p class="tool-load-state" id="${page}-state" role="status"></p><div class="tool-notices" id="${page}-notices"></div><p class="muted result-count" id="${page}-count" role="status"></p><div class="list" id="${page}-list"></div>`;

  $('#startup-workspace').innerHTML = `<div class="toolbar">${search('startup', 'Buscar programa, editor o comando')}<select id="startup-kind" class="input" aria-label="Origen del inicio"><option value="all">Todos los orígenes</option><option value="registry">Registro</option><option value="folder">Carpetas de inicio</option><option value="uwp">Aplicaciones empaquetadas</option><option value="task">Tareas de arranque</option></select>${refresh('startup')}</div><div class="row-between wrap tool-context"><p class="muted small">Se guardan los valores anteriores. Los estados desconocidos o por directiva son de solo lectura.</p>${utility('startupSettings', 'Abrir inicio de Windows')}</div>${listShell('startup')}`;
  $('#tasks-workspace').innerHTML = `<div class="toolbar">${search('tasks', 'Buscar tarea, ruta o autor')}<label class="check-chip"><input id="tasks-hide-microsoft" type="checkbox" checked><span>Ocultar Microsoft</span></label>${refresh('tasks')}</div><div class="row-between wrap tool-context"><p class="muted small">Ejecutar o detener puede tener efectos que no se deshacen. Una copia XML no guarda contraseñas.</p>${utility('taskScheduler', 'Abrir programador')}</div>${listShell('tasks')}`;
  $('#services-workspace').innerHTML = `<p class="tool-caution">${icon('alert')}Cambiar el tipo de inicio puede afectar Windows, actualizaciones, dispositivos o aplicaciones. Cands no inicia ni detiene servicios y conserva el estado original para restaurarlo.</p><div class="toolbar">${search('services', 'Buscar servicio o nombre interno')}${refresh('services')}</div>${listShell('services')}`;
  $('#apps-workspace').innerHTML = `<p class="tool-caution">${icon('alert')}Desinstalar puede eliminar datos. No hay restauración automática ni garantía de reinstalación.</p><div class="toolbar">${search('apps', 'Buscar aplicación, paquete o editor')}${refresh('apps')}${utility('settings', 'Configuración de Windows')}</div><div class="card app-selection"><div class="row wrap"><label class="check-chip"><input id="apps-select-visible" type="checkbox" data-win-mutator><span>Seleccionar visibles</span></label><span class="muted small" id="apps-selection-count">Ninguna seleccionada</span><button class="btn btn-danger" id="apps-remove" data-win-mutator disabled>Desinstalar seleccionadas</button><button class="btn btn-outline" id="apps-cancel" hidden>Cancelar siguientes</button></div><label class="provision-choice"><input type="checkbox" id="apps-provisioned" data-win-mutator disabled><span>Retirar también paquetes preinstalados coincidentes para futuros usuarios<small>Opcional, requiere administrador. No desinstala aplicaciones de otros usuarios existentes.</small></span></label></div>${listShell('apps')}<section id="apps-outcomes" hidden aria-labelledby="apps-outcomes-heading"><h2 class="section-title" id="apps-outcomes-heading">Resultados de desinstalación</h2><p class="muted small" id="apps-progress" role="status"></p><div class="list" id="apps-operations"></div></section>`;
  const utilities = [['settings', 'gear', 'Configuración', 'Preferencias de Windows'], ['taskManager', 'activity', 'Administrador de tareas', 'Procesos y recursos'], ['controlPanel', 'sliders', 'Panel de control', 'Herramientas clásicas'], ['diskCleanup', 'disk', 'Limpieza de disco', 'Selector nativo de archivos'], ['storageSettings', 'database', 'Almacenamiento', 'Uso del disco y limpieza'], ['taskScheduler', 'calendar', 'Programador de tareas', 'Consola de Windows']];
  $('#tools-workspace').innerHTML = `<div class="windows-utilities">${utilities.map(([id, glyph, title, desc]) => `<button class="card utility-card" data-win-utility="${id}">${icon(glyph)}<strong>${title}</strong><span>${desc}</span></button>`).join('')}</div><section class="card power-plan-card" aria-labelledby="power-plans-heading"><div class="panel-head"><div><p class="page-kicker">PLANES YA INSTALADOS</p><h2 class="card-title" id="power-plans-heading">Planes de energía</h2></div><span class="badge" id="power-plans-active">Consultando Windows…</span></div><p class="muted tool-note">Elige un plan que ya exista en Windows. Cands guarda el plan activo antes de cambiarlo; no importa planes externos ni promete más FPS.</p><p id="power-plans-state" class="tool-load-state" role="status"></p><label class="field power-plan-select"><span>Plan instalado</span><select class="input" id="power-plan-select" data-win-mutator aria-label="Seleccionar plan de energía"><option value="">Consultando…</option></select></label><div class="row wrap"><button class="btn btn-light" id="power-plan-activate" data-win-mutator disabled>Activar plan</button><button class="btn btn-outline" id="power-plan-restore" data-win-mutator disabled>Restaurar plan anterior</button></div><p id="power-plan-recovery" class="muted small tool-note" role="status"></p></section><section class="card tool-caution" aria-label="Límites de optimización segura"><div><strong>Ajustes que dependen del hardware</strong><p>Las opciones de GPU y ahorro de energía USB dependen del fabricante, controlador y dispositivo. Cands no escribe flags de GPU ni desactiva ahorro de USB automáticamente. Para caché de Windows Update o Windows.old, usa Almacenamiento o Limpieza de disco: no se borran carpetas de mantenimiento a la fuerza.</p></div></section><div class="section-head"><h2 class="section-title">Protección y espacio</h2><button class="btn btn-ghost btn-sm" data-win-refresh="tools">${icon('refresh', 'ic-sm')}Actualizar</button></div><div class="stack-lg"><section class="card" aria-labelledby="tools-restore-heading"><div class="panel-head"><h3 class="card-title" id="tools-restore-heading">Puntos de restauración</h3>${utility('restoreUi', 'Abrir recuperación')}</div><p class="muted tool-note">Complementan las copias de ajustes; no recuperan necesariamente archivos borrados ni datos de aplicaciones. Windows puede exigir permisos, protección activa o un intervalo entre puntos. Cands no cambia esas políticas.</p><div class="toolbar"><div class="field grow"><label class="sr-only" for="tools-restore-description">Descripción del punto</label><input class="input" id="tools-restore-description" maxlength="64" value="Antes de cambiar ajustes de Cands" data-win-mutator></div><button class="btn btn-outline" id="tools-create-restore" data-win-mutator>Crear punto</button></div><p id="tools-restore-state" class="tool-load-state" role="status"></p><div id="tools-restore-list" class="restore-points"></div></section><section class="card" aria-labelledby="tools-recycle-heading"><div class="panel-head"><h3 class="card-title" id="tools-recycle-heading">Papelera de reciclaje</h3><span class="badge" id="tools-recycle-summary">Sin consultar</span></div><p class="muted tool-note">Contenido del usuario actual en las unidades accesibles. Vaciarlo es irreversible desde Cands; no borra carpetas de otros usuarios.</p><button class="btn btn-danger" id="tools-empty-recycle" data-win-mutator disabled>Vaciar papelera…</button></section></div>`;

  const taskDialog = document.createElement('dialog');
  taskDialog.id = 'windows-task-dialog'; taskDialog.className = 'tool-dialog';
  taskDialog.setAttribute('aria-labelledby', 'windows-task-title');
  taskDialog.innerHTML = '<div class="tool-dialog-content"><p class="page-kicker">DETALLES DE LA TAREA</p><h2 id="windows-task-title" class="card-title"></h2><div id="windows-task-body"></div><div class="row wrap tool-dialog-actions" id="windows-task-actions"></div><form method="dialog" class="row end"><button class="btn btn-outline">Cerrar</button></form></div>';
  document.body.appendChild(taskDialog);

  const plain = (value) => String(value || '').toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  function bytes(value) {
    if (!Number.isFinite(value) || value < 0) return '—';
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
    return `${number.format(value)} ${units[unit]}`;
  }
  function date(value) {
    if (value == null) return 'No disponible';
    const wmi = typeof value === 'string' && /^\/Date\((-?\d+)(?:[+-]\d+)?\)\/$/.exec(value);
    const parsed = new Date(wmi ? Number(wmi[1]) : value);
    return Number.isFinite(parsed.getTime()) ? parsed.toLocaleString('es-ES') : 'No disponible';
  }
  function state(page, message, error = false) {
    const element = $(`#${page}-state`);
    element.textContent = message; element.hidden = !message; element.classList.toggle('error-text', error);
    element.setAttribute('role', error ? 'alert' : 'status');
    element.setAttribute('aria-live', error ? 'assertive' : 'polite');
  }
  function notices(page, warnings) {
    $(`#${page}-notices`).innerHTML = (Array.isArray(warnings) ? warnings : []).map((warning) => `<p class="tool-caution">${icon('info', 'ic-sm')}<span>${esc(warning)}</span></p>`).join('');
  }
  const empty = (message) => `<div class="empty-state">${icon('list-check')}<p>${esc(message)}</p></div>`;
  function visibleItems(page) {
    const query = plain($(`#${page}-search`).value.trim());
    return (data[page]?.items || []).filter((item) => {
      if (query && !plain([item.name, item.displayName, item.id, item.publisher, item.author, item.command, item.startupType, item.startMode, item.status].join(' ')).includes(query)) return false;
      if (page === 'startup' && $('#startup-kind').value !== 'all' && item.kind !== $('#startup-kind').value) return false;
      return !(page === 'tasks' && $('#tasks-hide-microsoft').checked && /^\\Microsoft\\/i.test(item.id) && !item.canRestore && !item.pending && !item.missing);
    });
  }
  function actionButton(tool, action, id, label, { danger = false, unavailable = false } = {}) {
    return `<button class="btn ${danger ? 'btn-danger' : 'btn-outline'} btn-sm" data-win-tool="${tool}" data-win-action="${action}" data-win-id="${esc(id)}" data-win-mutator data-unavailable="${unavailable}" ${busy || unavailable ? 'disabled' : ''}>${label}</button>`;
  }
  function status(item) {
    if (item.pending) return '<span class="badge warn">Revisar restauración</span>';
    if (item.missing) return `<span class="badge warn">${item.state === 'Deleted' ? 'Eliminada' : 'Entrada no encontrada'}</span>`;
    if (item.state === 'Running') return '<span class="badge ok">En ejecución</span>';
    return `<span class="badge">${item.enabled === true ? 'Activado' : item.enabled === false ? 'Desactivado' : 'Estado no disponible'}</span>`;
  }
  function toggle(tool, item) {
    if (typeof item.enabled !== 'boolean') return '';
    const unavailable = !item.canToggle || item.pending || item.missing;
    return `<label class="switch" title="${unavailable ? 'Estado de solo lectura o pendiente de restaurar' : 'Cambiar el estado guardando el valor anterior'}"><input type="checkbox" role="switch" aria-label="Activar ${esc(item.name)}" data-win-toggle="${tool}" data-win-id="${esc(item.id)}" data-win-mutator data-unavailable="${!!unavailable}" ${item.enabled ? 'checked' : ''} ${busy || unavailable ? 'disabled' : ''}><span class="track"></span></label>`;
  }
  function renderServices(items) {
    const labels = { automatic: 'Automático', delayed: 'Automático (inicio retrasado)', manual: 'Manual', disabled: 'Deshabilitado' };
    $('#services-list').innerHTML = items.length ? items.map((item) => {
      const unavailable = !admin || !item.canChange || item.pending || item.missing || !item.startupType;
      const badge = item.pending ? '<span class="badge warn">Restauración pendiente</span>' : item.missing ? '<span class="badge warn">No encontrado</span>' : item.status === 'Running' ? '<span class="badge ok">En ejecución</span>' : `<span class="badge">${esc(item.status || 'Estado desconocido')}</span>`;
      const options = item.startupType
        ? [['automatic', 'Automático'], ['delayed', 'Automático (inicio retrasado)'], ['manual', 'Manual'], ['disabled', 'Deshabilitado']].map(([value, text]) => `<option value="${value}" ${item.startupType === value ? 'selected' : ''}>${text}</option>`).join('')
        : '<option value="">Solo lectura</option>';
      return `<article class="item tool-row service-row"><div class="item-main"><div class="item-title">${esc(item.displayName || item.name)}${badge}</div><p class="item-desc tool-path">${esc(item.name)} · Inicio: ${esc(labels[item.startupType] || item.startMode || 'No disponible')}</p>${item.missing ? '<p class="muted small">El servicio ya no aparece en Windows. La copia original se conserva.</p>' : ''}</div><label class="service-startup-control"><span class="sr-only">Tipo de inicio de ${esc(item.displayName || item.name)}</span><select class="input" data-service-startup data-service-id="${esc(item.name)}" data-win-mutator data-unavailable="${unavailable}" aria-label="Tipo de inicio de ${esc(item.displayName || item.name)}" ${busy || unavailable ? 'disabled' : ''}>${options}</select></label><div class="tool-row-actions">${item.canRestore ? actionButton('services', 'restore', item.name, 'Restaurar original') : ''}</div></article>`;
    }).join('') : empty('No se encontraron servicios con esta búsqueda.');
  }

  function renderPowerPlans(result = data.powerPlans) {
    const status = $('#power-plans-state');
    const active = $('#power-plans-active');
    const select = $('#power-plan-select');
    data.powerPlans = result;
    if (!result || !Array.isArray(result.items)) {
      status.textContent = result?.error || 'No se pudo consultar los planes de energía. Usa Actualizar para volver a intentar.';
      status.classList.add('error-text');
      status.setAttribute('role', 'alert');
      active.textContent = 'No disponible';
      select.innerHTML = '<option value="">Inventario no disponible</option>';
      select.disabled = true;
      $('#power-plan-activate').disabled = true;
      $('#power-plan-restore').disabled = true;
      $('#power-plan-recovery').textContent = '';
      return;
    }
    const current = result.items.find((plan) => plan.guid.toLowerCase() === result.activeGuid?.toLowerCase());
    active.textContent = current?.name || 'Plan activo no disponible';
    const previous = select.value;
    select.innerHTML = result.items.map((plan) => `<option value="${esc(plan.guid)}">${esc(plan.name)}${plan.active ? ' · Activo' : ''}</option>`).join('');
    select.value = result.items.some((plan) => plan.guid === previous) ? previous : current?.guid || '';
    const pendingRecovery = result.recovery?.status === 'pending';
    select.disabled = busy || pendingRecovery || !result.items.length;
    const selected = result.items.find((plan) => plan.guid === select.value);
    $('#power-plan-activate').disabled = busy || pendingRecovery || !selected || selected.guid.toLowerCase() === result.activeGuid?.toLowerCase();
    $('#power-plan-restore').disabled = busy || !result.recovery;
    $('#power-plan-recovery').textContent = result.recovery
      ? `${result.recovery.status === 'pending' ? 'Restauración pendiente' : 'Copia original guardada'} · ${result.recovery.guid || 'Plan original no disponible'}`
      : 'Aún no se ha cambiado ningún plan desde Cands.';
    status.textContent = `${result.items.length} plan${result.items.length === 1 ? '' : 'es'} instalado${result.items.length === 1 ? '' : 's'}.`;
    status.classList.remove('error-text');
    status.setAttribute('role', 'status');
  }

  function renderList(page) {
    const items = visibleItems(page);
    $(`#${page}-count`).textContent = `${items.length} de ${data[page].items.length} entradas · estado a la última consulta`;
    if (page === 'apps') { renderApps(items); return; }
    if (page === 'services') { renderServices(items); return; }
    $(`#${page}-list`).innerHTML = items.length ? items.map((item) => `<article class="item tool-row"><div class="item-main"><div class="item-title">${esc(item.name)}${status(item)}</div><p class="item-desc tool-path">${esc(page === 'startup' ? [item.source, item.publisher].filter(Boolean).join(' · ') : item.folder || item.id)}</p>${page === 'startup' && item.command ? `<details class="tool-command"><summary>Comando de inicio</summary><p>${esc(item.command)}</p></details>` : ''}${item.recoveryError ? `<p class="error-text small">${esc(item.recoveryError)}</p>` : ''}</div><div class="tool-row-actions">${item.canRestore ? actionButton(page, 'restore', item.id, 'Restaurar', { unavailable: page === 'services' && !admin }) : ''}${page === 'tasks' ? `<button class="btn btn-ghost btn-sm" data-win-tool="tasks" data-win-action="details" data-win-id="${esc(item.id)}" aria-label="Ver detalles de ${esc(item.name)}">Detalles</button>` : item.kind === 'task' ? `<button class="btn btn-ghost btn-sm" data-win-tool="tasks" data-win-action="locate" data-win-id="${esc(item.taskId)}">Ver tarea</button>` : item.canReveal ? actionButton('startup', 'reveal', item.id, 'Ubicación') : ''}${toggle(page, item)}</div></article>`).join('') : empty('No hay entradas que coincidan. Prueba a cambiar la búsqueda o los filtros.');
  }
  async function loadList(page) {
    const request = ++requests[page];
    state(page, 'Consultando Windows…');
    const result = await api(`/api/windows/${page}`);
    if (request !== requests[page]) return;
    if (!Array.isArray(result.items)) {
      data[page] = null; $(`#${page}-list`).replaceChildren(); $(`#${page}-count`).textContent = '';
      if (page === 'apps') { selectedApps.clear(); updateSelection(); }
      state(page, result.error || 'No se pudo obtener el inventario. Usa Actualizar para volver a intentar.', true); return;
    }
    data[page] = result;
    state(page, ''); notices(page, result.warnings);
    if (page === 'apps') {
      const eligible = new Set(result.items.filter((item) => item.canRemove).map((item) => item.id));
      for (const id of selectedApps) if (!eligible.has(id)) selectedApps.delete(id);
    }
    renderList(page);
  }

  function blockedApps() { return new Set((data.apps?.operations || []).filter((operation) => ['pending', 'partial'].includes(operation.status)).map((operation) => operation.id)); }
  function renderApps(items) {
    const blocked = blockedApps();
    for (const id of blocked) selectedApps.delete(id);
    $('#apps-list').innerHTML = items.length ? items.map((item) => {
      const unavailable = !item.canRemove || blocked.has(item.id);
      return `<article class="item tool-row app-row"><label class="app-check"><input type="checkbox" aria-label="Seleccionar ${esc(item.displayName || item.name)}" data-win-app="${esc(item.id)}" data-win-mutator data-unavailable="${unavailable}" ${selectedApps.has(item.id) ? 'checked' : ''} ${busy || unavailable ? 'disabled' : ''}></label><div class="item-main"><div class="item-title">${esc(item.displayName || item.name)}<span class="badge ${unavailable ? '' : 'warn'}">${item.protectedReason ? 'Protegida' : blocked.has(item.id) ? 'Revisar resultado' : 'Revisar antes de quitar'}</span></div><p class="item-desc tool-path">${esc(item.version || '')} · ${esc(item.publisher || 'Editor no disponible')}</p>${item.protectedReason ? `<p class="muted small">${esc(item.protectedReason)}</p>` : ''}<details class="tool-package-details"><summary>Identidad del paquete</summary><p class="tool-path">${esc(item.id)}</p><p class="tool-path">${esc(item.location || 'Ubicación no disponible')}</p></details></div></article>`;
    }).join('') : empty('No hay paquetes que coincidan con la búsqueda.');
    updateSelection(); renderOperations();
  }
  function updateSelection() {
    $('#apps-selection-count').textContent = selectedApps.size ? `${selectedApps.size} seleccionada${selectedApps.size === 1 ? '' : 's'}` : 'Ninguna seleccionada';
    $('#apps-remove').disabled = busy || selectedApps.size === 0;
    $('#apps-provisioned').disabled = busy || !admin;
    $('#apps-provisioned').title = admin ? '' : 'Abre Cands como administrador para cambiar el aprovisionamiento.';
    const blocked = blockedApps();
    const visible = data.apps ? visibleItems('apps').filter((item) => item.canRemove && !blocked.has(item.id)) : [];
    $('#apps-select-visible').checked = visible.length > 0 && visible.every((item) => selectedApps.has(item.id));
    $('#apps-select-visible').indeterminate = !$('#apps-select-visible').checked && visible.some((item) => selectedApps.has(item.id));
    $('#apps-select-visible').disabled = busy || !visible.length;
  }
  function renderOperations() {
    const operations = new Map((data.apps?.operations || []).map((operation) => [operation.id, operation]));
    for (const result of batchResults) operations.set(result.id, result);
    $('#apps-outcomes').hidden = !operations.size && !batch;
    $('#apps-operations').innerHTML = [...operations.values()].reverse().map((operation) => {
      const uncertain = ['pending', 'partial'].includes(operation.status);
      const label = operation.status === 'pending' ? 'Resultado pendiente de comprobar' : operation.status === 'partial' ? 'Resultado parcial' : operation.verification ? 'Estado comprobado' : operation.success ? 'Eliminación confirmada' : 'No completada';
      const userStatus = operation.verification ? (operation.verification.currentUser.present ? 'El paquete original sigue instalado.' : 'El paquete original ya no figura como instalado.') : { removed: 'Eliminación confirmada', failed: 'No se eliminó', unknown: 'Resultado no confirmado', notAttempted: 'No iniciada', pending: 'Sin confirmar' }[operation.currentUser?.status];
      return `<article class="item tool-row"><div class="item-main"><div class="item-title">${esc(operation.label || operation.item?.displayName || operation.id)}<span class="badge ${uncertain ? 'warn' : ''}">${label}</span></div><p class="item-desc">${esc(operation.message || operation.error || (operation.removeProvisioned ? 'Alcance solicitado: usuario actual y aprovisionamiento para futuros usuarios.' : 'Alcance solicitado: usuario actual.'))}</p>${userStatus ? `<p class="muted small">Usuario actual: ${esc(userStatus)}</p>` : ''}</div><div class="tool-row-actions">${uncertain ? actionButton('apps', 'reconcile', operation.id, 'Comprobar resultado') : ''}${actionButton('apps', 'store', operation.id, 'Buscar en Store')}</div></article>`;
    }).join('');
  }
  function setBusy(value) {
    busy = value;
    $$('[data-win-mutator]').forEach((control) => { control.disabled = value || control.dataset.unavailable === 'true'; });
    updateSelection();
    if (data.powerPlans) renderPowerPlans(data.powerPlans);
    $('#tools-empty-recycle').disabled = value || !recycle || recycle.count < 1;
  }
  function closeDialogs() { if (taskDialog.open) taskDialog.close(); }
  function confirm(title, message, callback) { closeDialogs(); showConfirm(title, message, callback); }
  async function action(tool, operation, id, extra = {}) {
    return api('/api/windows/action', 'POST', { tool, action: operation, id, ...extra });
  }
  async function change(tool, operation, id, extra = {}) {
    if (busy) return;
    const page = currentTab(); setBusy(true);
    try {
      const result = await action(tool, operation, id, { confirmed: true, ...extra });
      showToast(result.success ? 'Operación completada' : 'No se pudo completar', result.error || result.warning || result.message || (result.restoreRequired ? 'La copia se conserva. Revisa la restauración.' : 'Estado actualizado; revisa la lista.'), result.success ? result.warning ? 'warning' : 'success' : 'error');
      if (['startup', 'tasks', 'apps', 'services'].includes(tool)) {
        if (tool === 'apps') batchResults = batchResults.filter((entry) => entry.id !== id);
        await loadList(tool);
      } else if (tool === 'maintenance') {
        await loadTools();
        if (operation === 'createRestorePoint' && !result.success) {
          $('#tools-restore-state').textContent = result.error || 'Windows no confirmó un punto nuevo.';
          $('#tools-restore-state').classList.add('error-text');
        }
      } else if (tool === 'powerPlans') {
        await loadTools();
      }
      if (page === 'startup' && tool === 'tasks') await loadList('startup');
    } finally {
      setBusy(false);
      if (page === currentTab() && document.activeElement === document.body) {
        const target = $$('[data-win-id]').find((control) => control.dataset.winId === id && control.offsetParent && !control.disabled);
        if (target) target.focus({ preventScroll: true }); else focusHeading(page);
      }
    }
  }
  async function removeApps() {
    const items = (data.apps?.items || []).filter((item) => selectedApps.has(item.id) && item.canRemove && !blockedApps().has(item.id));
    if (!items.length || busy) return;
    const removeProvisioned = $('#apps-provisioned').checked && admin;
    confirm('Desinstalar aplicaciones', `Se quitarán ${items.length} paquetes del usuario actual: ${items.map((item) => item.displayName || item.name).join(', ')}. Puede perderse información de las aplicaciones. No hay deshacer automático.${removeProvisioned ? ' También se retirarán los paquetes aprovisionados coincidentes para FUTUROS usuarios.' : ' No se cambiará el aprovisionamiento de futuros usuarios.'}`, async () => {
      if (busy) return;
      batch = true; cancelBatch = false; batchResults = []; setBusy(true);
      $('#apps-cancel').hidden = false; $('#apps-cancel').disabled = false; $('#apps-cancel').textContent = 'Cancelar siguientes';
      try {
        for (const [index, item] of items.entries()) {
          if (cancelBatch) break;
          $('#apps-outcomes').hidden = false;
          $('#apps-progress').textContent = `Procesando ${index + 1} de ${items.length}: ${item.displayName || item.name}. La operación en curso no se interrumpe.`;
          const result = await action('apps', 'remove', item.id, { confirmed: true, removeProvisioned });
          batchResults.push({ ...(result.operation || {}), id: item.id, label: item.displayName || item.name, success: result.success === true, status: result.operation?.status || (result.pending ? 'pending' : result.partial ? 'partial' : 'done'), error: result.error, removeProvisioned });
          renderOperations();
          if (result.success) selectedApps.delete(item.id);
        }
        await loadList('apps');
        const successes = batchResults.filter((entry) => entry.success).length;
        $('#apps-progress').textContent = `${successes} eliminación${successes === 1 ? '' : 'es'} confirmada${successes === 1 ? '' : 's'}; ${batchResults.length - successes} con incidencias; ${items.length - batchResults.length} sin iniciar.`;
      } finally {
        batch = false; $('#apps-cancel').hidden = true; setBusy(false);
        if (currentTab() === 'apps' && (document.activeElement === document.body || document.activeElement.id === 'apps-cancel')) focusHeading('apps');
      }
    });
  }

  async function taskDetails(id) {
    const result = await api(`/api/windows/task?id=${encodeURIComponent(id)}`);
    if (!result.item) { showToast('No se pudieron leer los detalles', result.error || 'Actualiza la lista.', 'error'); return; }
    if (currentTab() !== 'tasks') return;
    const item = result.item;
    $('#windows-task-title').textContent = item.name;
    const content = (values) => (Array.isArray(values) ? values : []).map((value) => esc(typeof value === 'string' ? value : JSON.stringify(value, null, 2))).join('\n') || 'No disponible';
    $('#windows-task-body').innerHTML = `<p class="tool-path mono">${esc(item.id)}</p><p class="muted tool-note">${esc(item.description || 'Sin descripción registrada.')}</p>${status(item)}<dl class="system-facts"><div><dt>Autor</dt><dd>${esc(item.author || 'No disponible')}</dd></div><div><dt>Cuenta / grupo</dt><dd>${esc(result.principal?.userId || result.principal?.groupId || 'No disponible')}</dd></div></dl><h3 class="tool-detail-heading">Acciones registradas</h3><pre class="tool-code">${content(item.actions)}</pre><h3 class="tool-detail-heading">Desencadenadores</h3><pre class="tool-code">${content(item.triggers)}</pre>${item.needsCredentials ? '<p class="tool-caution">El XML no contiene las contraseñas. Si borras esta tarea, puede necesitar credenciales para volver a registrarla.</p>' : ''}${item.recoveryError ? `<p class="error-text small">${esc(item.recoveryError)}</p>` : ''}`;
    $('#windows-task-actions').innerHTML = `<button class="btn btn-outline btn-sm" data-win-tool="tasks" data-win-action="export" data-win-id="${esc(id)}">Exportar XML</button>${item.canRestore ? actionButton('tasks', 'restore', id, 'Restaurar copia') : ''}${item.canRun ? actionButton('tasks', 'run', id, 'Ejecutar') : ''}${item.canStop ? actionButton('tasks', 'stop', id, 'Detener') : ''}${item.canDelete ? actionButton('tasks', 'delete', id, 'Eliminar tarea', { danger: true }) : ''}`;
    taskDialog.showModal();
  }
  async function exportTask(id) {
    const result = await api(`/api/windows/task/export?id=${encodeURIComponent(id)}`);
    if (typeof result.xml !== 'string') { showToast('No se pudo exportar', result.error || 'No hay XML disponible.', 'error'); return; }
    const url = URL.createObjectURL(new Blob([result.xml], { type: 'application/xml' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = result.fileName || 'tarea.xml';
    anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (result.needsCredentials) showToast('XML exportado sin contraseñas', 'La importación puede requerir las credenciales originales.', 'warning');
  }
  async function loadTools() {
    const request = ++requests.tools;
    const restoreState = $('#tools-restore-state');
    const recycleSummary = $('#tools-recycle-summary');
    restoreState.textContent = 'Consultando puntos de restauración…';
    restoreState.setAttribute('role', 'status');
    restoreState.setAttribute('aria-live', 'polite');
    recycleSummary.textContent = 'Consultando papelera…';
    recycleSummary.setAttribute('role', 'status');
    recycleSummary.setAttribute('aria-live', 'polite');
    $('#power-plans-state').textContent = 'Consultando planes instalados…';
    $('#power-plans-state').setAttribute('role', 'status');
    $('#power-plans-state').classList.remove('error-text');
    $('#power-plans-state').setAttribute('aria-live', 'polite');
    recycle = null; $('#tools-empty-recycle').disabled = true;
    const [points, bin, plans] = await Promise.all([api('/api/windows/restore-points'), api('/api/windows/recycle-bin'), api('/api/windows/power-plans')]);
    if (request !== requests.tools) return;
    const restoreAvailable = Array.isArray(points.items);
    restoreState.textContent = restoreAvailable ? '' : points.error || 'No se pudo consultar la protección del sistema.';
    restoreState.classList.toggle('error-text', !restoreAvailable);
    restoreState.setAttribute('role', restoreAvailable ? 'status' : 'alert');
    restoreState.setAttribute('aria-live', restoreAvailable ? 'polite' : 'assertive');
    $('#tools-restore-list').innerHTML = restoreAvailable ? points.items.length ? [...points.items].sort((a, b) => Number(b.id) - Number(a.id)).map((point) => `<div class="restore-point"><strong>${esc(point.description)}</strong><span>${esc(date(point.createdAt))} · #${esc(point.id)}</span></div>`).join('') : '<p class="muted small">No hay puntos disponibles. Si la protección está desactivada, revísala desde Windows.</p>' : '';
    if (Number.isFinite(bin.count) && Number.isFinite(bin.bytes)) { recycle = bin; recycleSummary.textContent = `${bin.count} elementos · ${bytes(bin.bytes)}`; }
    else recycleSummary.textContent = bin.error || 'Lectura no disponible';
    $('#tools-empty-recycle').disabled = busy || !recycle || recycle.count < 1;
    renderPowerPlans(plans);
  }
  async function loadInfo() {
    const request = ++requests.info;
    $('#windows-info').innerHTML = '<p class="muted">Consultando Windows y unidades locales…</p>';
    const info = await api('/api/windows/info');
    if (request !== requests.info) return;
    if (!info.system || !Array.isArray(info.volumes)) { $('#windows-info').innerHTML = `<p class="error-text">${esc(info.error || 'No se pudo obtener información del sistema.')}</p>`; return; }
    const system = info.system;
    const uptime = Number.isFinite(system.uptimeSeconds) ? `${Math.floor(system.uptimeSeconds / 86400)} d ${Math.floor(system.uptimeSeconds / 3600) % 24} h ${Math.floor(system.uptimeSeconds / 60) % 60} min` : 'No disponible';
    $('#windows-info').innerHTML = `<dl class="system-facts"><div><dt>Windows</dt><dd>${esc(system.caption || 'No disponible')}</dd></div><div><dt>Versión / compilación</dt><dd>${esc(system.version || '—')} / ${esc(system.build || '—')} · ${esc(system.architecture || '—')}</dd></div><div><dt>Instalación</dt><dd>${esc(date(system.installedAt))}</dd></div><div><dt>Último arranque</dt><dd>${esc(date(system.lastBootAt))}</dd></div><div><dt>Tiempo activo al consultar</dt><dd>${esc(uptime)}</dd></div><div><dt>Plan de energía</dt><dd>${esc(info.powerPlan?.name || info.powerPlan?.id || 'No disponible')}</dd></div></dl><div class="volume-list">${info.volumes.map((volume) => `<div class="volume-row"><div>${icon('disk')}<strong>${esc(volume.id)} ${esc(volume.label || '')}</strong><span>${esc(volume.fileSystem || '—')}</span></div><p>${bytes(volume.freeBytes)} libres de ${bytes(volume.totalBytes)}</p><button class="btn btn-ghost btn-sm" data-win-volume="${esc(volume.id)}" aria-label="Abrir unidad ${esc(volume.id)}">Abrir</button></div>`).join('') || '<p class="muted small">No se encontraron unidades locales.</p>'}</div>${(info.warnings || []).map((warning) => `<p class="error-text small">${esc(warning)}</p>`).join('')}`;
  }
  async function loadChanges() {
    const request = ++requests.history;
    const result = await api('/api/windows/changes');
    if (request !== requests.history) return;
    const names = { startup: 'Inicio de Windows', task: 'Tareas programadas', apps: 'Aplicaciones', service: 'Servicios', powerPlan: 'Planes de energía' };
    const destinations = { startup: 'startup', task: 'tasks', apps: 'apps', service: 'services', powerPlan: 'tools' };
    $('#windows-changes').innerHTML = Array.isArray(result.changes) ? result.changes.length ? result.changes.map((change) => `<article class="item tool-row"><div class="item-main"><div class="item-title">${esc(change.label || change.id)}<span class="badge ${['pending', 'partial'].includes(change.status) ? 'warn' : ''}">${esc({ pending: 'Revisar resultado', partial: 'Parcial', applied: 'Copia guardada', deleted: 'Tarea eliminada', done: 'Finalizada' }[change.status] || change.status)}</span></div><p class="item-desc">${esc(names[change.kind] || change.kind)} · ${esc(date(change.updatedAt))}</p></div><button class="btn btn-outline btn-sm" data-goto="${destinations[change.kind] || 'tools'}">Revisar</button></article>`).join('') : empty('No hay operaciones de herramientas registradas.') : `<p class="error-text">${esc(result.error || 'No se pudo leer el historial de herramientas.')}</p>`;
  }

  document.addEventListener('click', async (event) => {
    const refreshButton = event.target.closest('[data-win-refresh]');
    if (refreshButton) { const page = refreshButton.dataset.winRefresh; if (page === 'tools') loadTools(); else loadList(page); return; }
    const utilityButton = event.target.closest('[data-win-utility]');
    const volumeButton = event.target.closest('[data-win-volume]');
    if (utilityButton || volumeButton) {
      const button = utilityButton || volumeButton; button.disabled = true;
      const result = await action(utilityButton ? 'utility' : 'volume', 'open', utilityButton ? button.dataset.winUtility : button.dataset.winVolume);
      button.disabled = false;
      showToast(result.success ? 'Apertura solicitada' : 'No se pudo abrir', result.success ? 'La herramienta se abre en una ventana de Windows.' : result.error || 'Windows rechazó la solicitud.', result.success ? 'info' : 'error'); return;
    }
    if (event.target.closest('#power-plan-activate')) {
      const guid = $('#power-plan-select').value;
      const plan = data.powerPlans?.items.find((item) => item.guid === guid);
      if (!plan || plan.active) return;
      confirm(`Activar plan: ${plan.name}`, 'Cambiar el plan modifica el equilibrio entre rendimiento y consumo. Cands guarda el plan que estaba activo y no promete más FPS ni importa planes externos.', () => change('powerPlans', 'activate', plan.guid));
      return;
    }
    if (event.target.closest('#power-plan-restore')) {
      if (!data.powerPlans?.recovery) return;
      confirm('Restaurar plan de energía anterior', 'Se activará el plan guardado antes del primer cambio realizado desde Cands. La copia se conserva si Windows no confirma la restauración.', () => change('powerPlans', 'restore', ''));
      return;
    }
    const button = event.target.closest('[data-win-action]');
    if (!button) return;
    const { winTool: tool, winAction: operation, winId: id } = button.dataset;
    if (operation === 'refresh-info') { loadInfo(); return; }
    if (operation === 'details') { taskDetails(id); return; }
    if (operation === 'export') { exportTask(id); return; }
    if (operation === 'locate') { $('#tasks-search').value = id; $('#tasks-hide-microsoft').checked = false; navigate('tasks'); return; }
    if (operation === 'reconcile') { await change(tool, operation, id); return; }
    if (operation === 'reveal' || operation === 'store') {
      button.disabled = true;
      const result = await action(tool, operation, id);
      button.disabled = busy || button.dataset.unavailable === 'true';
      showToast(result.success ? 'Apertura solicitada' : 'No se pudo abrir', result.success ? 'Se abre una ventana independiente de Windows.' : result.error || 'Windows rechazó la solicitud.', result.success ? 'info' : 'error');
      return;
    }
    const messages = {
      restore: 'Se recuperará el estado original guardado por Cands. La copia se conserva si Windows no confirma la restauración.',
      run: 'Se ejecutarán los programas registrados con los permisos de esta tarea. Sus efectos pueden cambiar archivos o el sistema y no se revierten desde Cands.',
      stop: 'Se solicitará detener la tarea. Su programa podría dejar trabajo sin terminar. Los efectos anteriores no se revierten.',
      delete: 'Se eliminará la tarea. Cands guarda XML y metadatos, pero no contraseñas: algunas tareas no se pueden restaurar automáticamente. Exporta el XML si necesitas una copia independiente.'
    };
    const label = tool === 'startup' ? data.startup?.items.find((item) => item.id === id)?.name || id : tool === 'services' ? data.services?.items.find((item) => item.name === id)?.displayName || id : id;
    if (messages[operation]) confirm(`${{ restore: 'Restaurar copia', run: 'Ejecutar tarea', stop: 'Detener tarea', delete: 'Eliminar tarea' }[operation]}: ${label}`, messages[operation], () => change(tool, operation, id));
  });
  document.addEventListener('change', (event) => {
    const input = event.target;
    if (input.matches('[data-win-toggle]')) {
      const tool = input.dataset.winToggle, id = input.dataset.winId;
      const item = data[tool]?.items.find((entry) => entry.id === id);
      if (!item) return;
      const enabled = input.checked; input.checked = item.enabled;
      confirm(`${enabled ? 'Activar' : 'Desactivar'}: ${item.name}`, 'Se guardará el estado anterior antes del cambio. No se ejecutará el programa al cambiar esta opción.', () => change(tool, 'set', id, { enabled }));
    } else if (input.matches('[data-service-startup]')) {
      const id = input.dataset.serviceId;
      const item = data.services?.items.find((entry) => entry.name === id);
      if (!item) return;
      const startupType = input.value;
      input.value = item.startupType || '';
      if (!startupType || startupType === item.startupType) return;
      const labels = { automatic: 'Automático', delayed: 'Automático (inicio retrasado)', manual: 'Manual', disabled: 'Deshabilitado' };
      confirm(`Cambiar inicio: ${item.displayName || item.name}`, `El servicio pasará a ${labels[startupType]}. Puede afectar funciones de Windows, dispositivos, actualizaciones o aplicaciones. Se guardará el estado original y no se iniciará ni detendrá el proceso.`, () => change('services', 'setStartupType', id, { startupType }));
    } else if (input.matches('[data-win-app]')) {
      if (input.checked) selectedApps.add(input.dataset.winApp); else selectedApps.delete(input.dataset.winApp);
      updateSelection();
    }
  });
  for (const page of ['startup', 'tasks', 'services', 'apps']) $(`#${page}-search`).addEventListener('input', () => { if (data[page]) renderList(page); });
  $('#startup-kind').addEventListener('change', () => { if (data.startup) renderList('startup'); });
  $('#tasks-hide-microsoft').addEventListener('change', () => { if (data.tasks) renderList('tasks'); });
  $('#apps-select-visible').addEventListener('change', (event) => {
    const blocked = blockedApps();
    for (const item of visibleItems('apps').filter((entry) => entry.canRemove && !blocked.has(entry.id))) {
      if (event.target.checked) selectedApps.add(item.id); else selectedApps.delete(item.id);
    }
    renderList('apps');
  });
  $('#power-plan-select').addEventListener('change', () => {
    const plan = data.powerPlans?.items.find((item) => item.guid === $('#power-plan-select').value);
    $('#power-plan-activate').disabled = busy || !plan || plan.guid.toLowerCase() === data.powerPlans?.activeGuid?.toLowerCase();
  });
  $('#apps-remove').addEventListener('click', removeApps);
  $('#apps-cancel').addEventListener('click', () => { cancelBatch = true; $('#apps-cancel').disabled = true; $('#apps-cancel').textContent = 'Esperando la operación actual…'; });
  $('#tools-create-restore').addEventListener('click', () => {
    const description = $('#tools-restore-description').value.trim();
    if (!description) { $('#tools-restore-description').focus(); return; }
    confirm('Crear punto de restauración', 'Windows puede tardar. No se habilitará protección ni se cambiarán límites automáticamente. Un punto no garantiza recuperar archivos o datos desinstalados.', () => {
      $('#tools-restore-state').textContent = 'Creando punto de restauración. Esperando confirmación de Windows…';
      return change('maintenance', 'createRestorePoint', '', { description });
    });
  });
  $('#tools-empty-recycle').addEventListener('click', () => {
    if (!recycle || recycle.count < 1) return;
    confirm('Vaciar papelera de reciclaje', `Se vaciará el contenido actual de la papelera del usuario en las unidades accesibles. Última consulta: ${recycle.count} elementos (${bytes(recycle.bytes)}). No se puede deshacer desde Cands.`, () => change('maintenance', 'emptyRecycleBin', ''));
  });

  return {
    load(page) {
      if (Object.hasOwn(data, page)) return loadList(page);
      if (page === 'tools') return loadTools();
      if (page === 'dashboard') return loadInfo();
      if (page === 'history') return loadChanges();
    },
    setAdmin(value) {
      admin = value;
      updateSelection();
      if (data.services) renderList('services');
    },
    closeDialogs
  };
}
