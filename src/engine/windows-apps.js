import { runWindowsScript } from './windows-native.js';
import { WindowsToolJournal } from './windows-tool-journal.js';
import { openStorePackage } from './windows-utilities.js';

// A denylist of Windows infrastructure, not a claim that other packages are safe.
const infrastructure = /^(?:Microsoft\.(?:WindowsStore|StorePurchaseApp|DesktopAppInstaller|SecHealthUI|AAD\.BrokerPlugin|AccountsControl|LockApp|Windows\.(?:ShellExperienceHost|StartMenuExperienceHost|CloudExperienceHost|SecHealthUI|Apprep\.ChxApp|AssignedAccessLockApp|CapturePicker|ContentDeliveryManager|CredDialogHost|OOBENetworkCaptivePortal|OOBENetworkConnectionFlow|ParentalControls|PeopleExperienceHost|PinningConfirmationDialog|SecureAssessmentBrowser|XGpuEjectDialog))|MicrosoftWindows\.(?:Client\..+|UndockedDevKit)|Windows\.(?:SecHealthUI|PrintDialog)|Microsoft\.Win32WebViewHost)$/i;
const dataWarning = 'La desinstalación puede eliminar datos de la aplicación. Microsoft Store solo permite solicitar una reinstalación; no garantiza recuperar datos, dependencias ni disponibilidad.';

function validateId(id) {
  if (typeof id !== 'string' || !id || id.length > 512 || /[\0\r\n]/.test(id)) throw new Error('Identidad de paquete no válida.');
}

function protect(item) {
  let protectedReason = item.protectedReason;
  if (item.isFramework) protectedReason = 'Framework compartido por otras aplicaciones.';
  else if (item.nonRemovable) protectedReason = 'Windows marca este paquete como no extraíble.';
  else if (item.signatureKind === 'System' || infrastructure.test(item.name)) protectedReason = 'Componente esencial de Windows, seguridad, Store o instalación.';
  else if (item.canRemove !== true) protectedReason ||= 'Windows no permite confirmar la eliminación de este paquete.';
  return { ...item, canRemove: !protectedReason, risk: protectedReason ? 'protected' : 'review', ...(protectedReason ? { protectedReason } : {}) };
}

function checkPrevious(record) {
  if (record && (record.status === 'pending' || record.status === 'partial')) throw new Error('Existe una operación pendiente o parcial para este paquete. Consulta su resultado antes de efectuar más cambios.');
}

export class AppxManager {
  constructor({ run = runWindowsScript, journal = new WindowsToolJournal(), openStore = openStorePackage } = {}) {
    this.run = run;
    this.journal = journal;
    this.launchStore = openStore;
  }

  async list() {
    const result = await this.run('apps', { operation: 'list' });
    if (!Array.isArray(result.items)) throw new Error('Windows no devolvió un inventario de paquetes válido.');
    return { items: result.items.map(protect), warnings: result.warnings || [], operations: this.journal.list('apps'), dataWarning };
  }

  async remove(id, { removeProvisioned = false } = {}) {
    validateId(id);
    if (typeof removeProvisioned !== 'boolean') throw new Error('removeProvisioned debe ser boolean.');
    checkPrevious(this.journal.get('apps', id));
    const preflight = await this.run('apps', { operation: 'preflight', id, removeProvisioned });
    if (!preflight.item || preflight.item.id !== id) throw new Error('El paquete exacto ya no está instalado. Actualiza el inventario.');
    const snapshot = protect(preflight.item);
    if (!snapshot.canRemove) throw new Error(`Paquete protegido: ${snapshot.protectedReason}`);
    if (!Array.isArray(preflight.provisioned) || preflight.provisioned.some((value) => typeof value !== 'string' || !value)) throw new Error('No se pudo confirmar el inventario de aprovisionamiento.');
    const provisioned = removeProvisioned ? preflight.provisioned : [];
    // Recheck after the asynchronous preflight so simultaneous requests cannot overwrite intent.
    checkPrevious(this.journal.get('apps', id));
    const intent = this.journal.put('apps', id, {
      label: snapshot.displayName || snapshot.name, status: 'pending', snapshot, item: snapshot,
      removeProvisioned, provisioned, currentUser: { status: 'pending' },
      scope: 'currentUser', dataWarning
    });
    let native;
    try {
      native = await this.run('apps', { operation: 'remove', id, removeProvisioned, provisionedIds: provisioned }, { timeout: 120000 });
      const validStatus = (status) => ['removed', 'failed', 'unknown', 'notAttempted'].includes(status);
      if (!native.currentUser || !validStatus(native.currentUser.status) || !Array.isArray(native.provisioned)
        || native.provisioned.length !== provisioned.length
        || native.provisioned.some((entry, index) => entry.packageName !== provisioned[index] || !validStatus(entry.status))) {
        throw new Error('Windows no confirmó todos los resultados de la eliminación.');
      }
    } catch (error) {
      // A timeout or lost response can occur after removal. Keep the original durable intent.
      return { success: false, pending: true, error: error.message, operation: intent, dataWarning };
    }
    const success = native.currentUser.status === 'removed' && native.provisioned.every((entry) => entry.status === 'removed');
    const uncertain = native.currentUser.status === 'unknown' || native.provisioned.some((entry) => entry.status === 'unknown');
    const partial = !success && (uncertain || native.currentUser.status === 'removed' || native.provisioned.some((entry) => entry.status === 'removed'));
    const error = success ? undefined : native.error || native.currentUser.error || native.provisioned.find((entry) => entry.error)?.error || 'Windows no completó la eliminación solicitada.';
    let operation;
    try {
      operation = this.journal.put('apps', id, { ...intent, status: partial ? 'partial' : 'done', currentUser: native.currentUser, provisioned: native.provisioned, success, ...(error ? { error } : {}) });
    } catch (saveError) {
      return { success: false, pending: true, partial: true, error: `No se pudo guardar el resultado: ${saveError.message}`, operation: { ...intent, currentUser: native.currentUser, provisioned: native.provisioned }, dataWarning };
    }
    return { success, ...(error ? { error, partial } : {}), operation, dataWarning };
  }

  async reconcile(id) {
    validateId(id);
    const record = this.journal.get('apps', id);
    if (!record || record.snapshot?.id !== id || typeof record.snapshot.familyName !== 'string') throw new Error('No existe una operación registrada para este paquete.');
    const provisionedIds = (record.provisioned || []).map((entry) => typeof entry === 'string' ? entry : entry.packageName);
    if (provisionedIds.some((entry) => typeof entry !== 'string' || !entry)) throw new Error('El registro de aprovisionamiento está incompleto.');
    let verification;
    try {
      const native = await this.run('apps', { operation: 'verify', id, familyName: record.snapshot.familyName, provisionedIds });
      if (native.currentUser?.id !== id || typeof native.currentUser.present !== 'boolean'
        || !Array.isArray(native.provisioned) || native.provisioned.length !== provisionedIds.length
        || native.provisioned.some((entry, index) => entry.packageName !== provisionedIds[index] || typeof entry.present !== 'boolean')
        || !Array.isArray(native.familyPackages) || native.familyPackages.some((entry) => typeof entry.id !== 'string' || typeof entry.version !== 'string')) {
        throw new Error('Windows no confirmó el estado actual de todos los paquetes registrados.');
      }
      verification = { ...native, otherVersionInstalled: native.familyPackages.some((entry) => entry.id !== id && entry.version !== record.snapshot.version), checkedAt: Date.now() };
    } catch (error) {
      return { success: false, resolved: false, unknown: true, error: error.message, operation: record, dataWarning };
    }
    // Do not resolve an intent changed by another request while inventory was queried.
    if (JSON.stringify(this.journal.get('apps', id)) !== JSON.stringify(record)) {
      return { success: false, resolved: false, unknown: true, error: 'La operación registrada cambió durante la comprobación. Comprueba de nuevo.', dataWarning };
    }
    const remainingTargets = {
      currentUser: verification.currentUser.present ? id : null,
      provisioned: verification.provisioned.filter((entry) => entry.present).map((entry) => entry.packageName)
    };
    const message = `Comprobación de estado: el paquete exacto ${verification.currentUser.present ? 'está presente' : 'no está presente'} para el usuario actual; quedan ${remainingTargets.provisioned.length} paquetes de aprovisionamiento registrados. Esto no demuestra qué causó el estado actual ni recupera datos.`;
    let operation;
    try {
      operation = this.journal.put('apps', id, { ...record, status: 'done', resolved: true, verification, remainingTargets, message });
    } catch (error) {
      return { success: false, resolved: false, unknown: true, error: error.message, operation: record, verification, dataWarning };
    }
    return { success: true, resolved: true, verification, remainingTargets, message, operation, dataWarning };
  }

  async openStore(id) {
    validateId(id);
    const inventory = await this.run('apps', { operation: 'list' });
    if (!Array.isArray(inventory.items)) throw new Error('Windows no devolvió un inventario de paquetes válido.');
    const item = inventory.items.find((entry) => entry.id === id) || this.journal.get('apps', id)?.snapshot;
    if (!item || item.id !== id || typeof item.familyName !== 'string') throw new Error('No se encontró la identidad del paquete.');
    await this.launchStore(item.familyName);
    return { success: true, dataWarning };
  }
}
