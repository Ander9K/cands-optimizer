import { execFile } from 'node:child_process';

const defaultRun = (cmd, args) => new Promise((resolve, reject) => {
  execFile(cmd, args, { windowsHide: true, timeout: 5000 }, (err) => (err ? reject(err) : resolve()));
});

// `fsutil dirty query` needs administrator rights and exits non-zero without them,
// which makes it a cheap, locale-independent elevation probe.
export async function isElevated({
  platform = process.platform,
  run = defaultRun,
  drive = process.env.SystemDrive || 'C:'
} = {}) {
  if (platform !== 'win32') return false;
  try {
    await run('fsutil', ['dirty', 'query', drive]);
    return true;
  } catch {
    return false;
  }
}
