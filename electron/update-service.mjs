const DISABLED = Object.freeze({ state: 'disabled', version: null, percent: null });
const INITIAL = Object.freeze({ state: 'idle', version: null, percent: null });

function versionOf(info) {
  return typeof info?.version === 'string' ? info.version.slice(0, 64) : null;
}

function progressOf(progress) {
  const value = Number(progress?.percent);
  return Number.isFinite(value) ? Math.round(Math.min(100, Math.max(0, value))) : 0;
}

export function createUpdateService({ updater, isPackaged, publish, beforeInstall = async () => {}, signatureVerifier }) {
  if (isPackaged && (
    typeof signatureVerifier?.setExpectedVersion !== 'function' ||
    typeof signatureVerifier?.verifyCodeSignature !== 'function' ||
    typeof signatureVerifier?.verifyDownloadedFile !== 'function' ||
    typeof signatureVerifier?.verifyBeforeInstall !== 'function'
  )) {
    throw new Error('A signed update signature verifier is required for packaged builds');
  }
  let status = { ...(isPackaged ? INITIAL : DISABLED) };
  let checking = false;
  let installing = false;
  let verificationGeneration = 0;
  const listeners = [];

  const setStatus = (next) => {
    status = { ...next };
    publish({ ...status });
  };
  const listen = (event, handler) => {
    updater.on(event, handler);
    listeners.push([event, handler]);
  };

  if (isPackaged) {
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = true;
    updater.verifyUpdateCodeSignature = signatureVerifier.verifyCodeSignature;
    listen('checking-for-update', () => setStatus({ state: 'checking', version: null, percent: null }));
    listen('update-available', (info) => {
      verificationGeneration += 1;
      const version = versionOf(info);
      signatureVerifier.setExpectedVersion(version);
      setStatus({ state: 'available', version, percent: null });
    });
    listen('update-not-available', () => {
      verificationGeneration += 1;
      signatureVerifier.setExpectedVersion(null);
      setStatus({ state: 'current', version: null, percent: null });
    });
    listen('download-progress', (progress) => setStatus({ state: 'downloading', version: status.version, percent: progressOf(progress) }));
    listen('update-downloaded', (info) => {
      const version = versionOf(info) || status.version;
      const downloadedFile = typeof info?.downloadedFile === 'string' ? info.downloadedFile : null;
      const generation = ++verificationGeneration;
      setStatus({ state: 'downloading', version, percent: 100 });
      Promise.resolve()
        .then(() => signatureVerifier.verifyDownloadedFile(version, downloadedFile))
        .then(() => {
          if (generation !== verificationGeneration) return;
          setStatus({ state: 'downloaded', version, percent: 100 });
        })
        .catch(() => {
          if (generation !== verificationGeneration) return;
          signatureVerifier.setExpectedVersion(null);
          setStatus({ state: 'error', version: null, percent: null });
        });
    });
    listen('error', () => {
      verificationGeneration += 1;
      signatureVerifier.setExpectedVersion(null);
      setStatus({ state: 'error', version: null, percent: null });
    });
  }

  return {
    getStatus: () => ({ ...status }),
    async check() {
      if (!isPackaged || checking || installing || status.state === 'available' || status.state === 'downloading' || status.state === 'downloaded') return { ...status };
      checking = true;
      setStatus({ state: 'checking', version: null, percent: null });
      try {
        await updater.checkForUpdates();
      } catch {
        setStatus({ state: 'error', version: null, percent: null });
      } finally {
        checking = false;
      }
      return { ...status };
    },
    async install() {
      if (!isPackaged || status.state !== 'downloaded' || installing) return false;
      installing = true;
      const version = status.version;
      setStatus({ state: 'installing', version, percent: 100 });
      try {
        await beforeInstall();
        await signatureVerifier.verifyBeforeInstall(version);
        updater.quitAndInstall(false, true);
        return true;
      } catch {
        installing = false;
        setStatus({ state: 'downloaded', version, percent: 100 });
        return false;
      }
    },
    dispose() {
      verificationGeneration += 1;
      for (const [event, handler] of listeners) updater.removeListener(event, handler);
      listeners.length = 0;
    }
  };
}
