import dns from 'node:dns';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

export const DNS_PROVIDERS = [
  {
    id: 'cloudflare',
    name: 'Cloudflare (1.1.1.1)',
    primary: '1.1.1.1',
    secondary: '1.0.0.1',
    description: 'Enfocado en baja latencia y privacidad'
  },
  {
    id: 'google',
    name: 'Google Public DNS',
    primary: '8.8.8.8',
    secondary: '8.8.4.4',
    description: 'Infraestructura global rápida y confiable'
  },
  {
    id: 'quad9',
    name: 'Quad9',
    primary: '9.9.9.9',
    secondary: '149.112.112.112',
    description: 'Seguridad contra malware y sin registro de IP'
  },
  {
    id: 'opendns',
    name: 'Cisco OpenDNS',
    primary: '208.67.222.222',
    secondary: '208.67.220.220',
    description: 'Filtro anti-phishing y alta disponibilidad'
  },
  {
    id: 'adguard',
    name: 'AdGuard DNS',
    primary: '94.140.14.14',
    secondary: '94.140.15.15',
    description: 'Bloqueo integrado de anuncios y rastreadores'
  }
];

const round1 = (n) => Math.round(n * 10) / 10;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- pure helpers ---------- */

export function summarizeLatency(samples) {
  const list = Array.isArray(samples) ? samples : [];
  const valid = list.filter((s) => typeof s === 'number' && Number.isFinite(s));
  const sent = list.length;
  const received = valid.length;
  const lossPct = sent ? round1(((sent - received) / sent) * 100) : 0;

  // outages: runs of 3+ consecutive lost packets
  let outages = 0;
  let run = 0;
  for (const s of list) {
    if (typeof s === 'number' && Number.isFinite(s)) run = 0;
    else if (++run === 3) outages += 1;
  }

  if (!received) {
    return { sent, received, lossPct, avg: null, min: null, max: null, p95: null, jitter: null, peaks: 0, outages };
  }

  const sorted = [...valid].sort((a, b) => a - b);
  const avg = valid.reduce((a, b) => a + b, 0) / received;
  const p95 = sorted[Math.max(0, Math.ceil(0.95 * received) - 1)];
  const median = sorted[Math.floor((received - 1) / 2)];
  let jitter = 0;
  if (received > 1) {
    let acc = 0;
    for (let i = 1; i < valid.length; i++) acc += Math.abs(valid[i] - valid[i - 1]);
    jitter = acc / (received - 1);
  }
  const peakLimit = Math.max(median * 2.5, median + 30);

  return {
    sent,
    received,
    lossPct,
    avg: round1(avg),
    min: round1(sorted[0]),
    max: round1(sorted[received - 1]),
    p95: round1(p95),
    jitter: round1(jitter),
    peaks: valid.filter((v) => v > peakLimit).length,
    outages
  };
}

export function bufferbloatGrade(increaseMs) {
  if (increaseMs < 5) return 'A+';
  if (increaseMs < 30) return 'A';
  if (increaseMs < 60) return 'B';
  if (increaseMs < 200) return 'C';
  if (increaseMs < 400) return 'D';
  return 'F';
}

export function buildNetworkFindings(raw) {
  const adapters = Array.isArray(raw?.adapters) ? raw.adapters : [];
  const dnsList = Array.isArray(raw?.dns) ? raw.dns : [];
  const vpn = Array.isArray(raw?.vpn) ? raw.vpn : [];

  if (!adapters.length) {
    return [{ level: 'bad', text: 'No hay ningún adaptador de red físico conectado.' }];
  }

  const findings = [];
  for (const a of adapters) {
    if (a.wifi) {
      findings.push({ level: 'warn', text: `Estás por Wi-Fi (${a.name}). El cable da menos ping, menos jitter y cero pérdidas por interferencias.` });
    } else if (a.speedMbps > 0 && a.speedMbps < 1000) {
      findings.push({ level: 'warn', text: `Tu conexión por cable (${a.name}) negocia a ${a.speedMbps} Mbps. Un cable dañado o de categoría baja limita la velocidad.` });
    } else {
      findings.push({ level: 'ok', text: `Conexión por cable (${a.name}${a.speedMbps ? `, ${a.speedMbps} Mbps` : ''}).` });
    }
  }

  if (vpn.length) {
    findings.push({ level: 'warn', text: `Hay una VPN activa (${vpn.join(', ')}). Añade latencia a los juegos.` });
  }

  const known = new Map();
  DNS_PROVIDERS.forEach((p) => { known.set(p.primary, p); known.set(p.secondary, p); });
  if (!dnsList.length) {
    findings.push({ level: 'info', text: 'No se pudo leer tu servidor DNS actual.' });
  } else if (dnsList.every((d) => known.has(d))) {
    findings.push({ level: 'ok', text: `Usas un DNS público rápido: ${known.get(dnsList[0]).name}.` });
  } else {
    const other = dnsList.filter((d) => !known.has(d));
    findings.push({ level: 'info', text: `Usas el DNS de tu proveedor o del router (${other.join(', ')}). Mide el DNS más rápido para comparar.` });
  }
  return findings;
}

/* ---------- default system integrations ---------- */

function runPs(script) {
  try {
    const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '-'], { input: script, encoding: 'utf8' });
    return { status: res.status, stdout: res.stdout || '' };
  } catch {
    return { status: 1, stdout: '' };
  }
}

class WindowsNetworkExecutor {
  setDns(primary, secondary) {
    const script = `
      $ok = $false
      Get-NetAdapter | Where-Object { $_.Status -eq 'Up' } | ForEach-Object {
        try {
          Set-DnsClientServerAddress -InterfaceIndex $_.InterfaceIndex -ServerAddresses ('${primary}', '${secondary}') -ErrorAction Stop
          $ok = $true
        } catch { }
      }
      if ($ok) { exit 0 } else { exit 1 }
    `;
    return runPs(script).status === 0;
  }

  flushDns() {
    return runPs('Clear-DnsClientCache -ErrorAction Stop').status === 0;
  }
}

async function defaultDnsResolver(serverIp, domain = 'google.com') {
  try {
    const resolver = new dns.promises.Resolver({ timeout: 2000 });
    resolver.setServers([serverIp]);
    const start = performance.now();
    await resolver.resolve4(domain);
    const end = performance.now();
    return { latencyMs: Math.round(end - start), error: null };
  } catch (e) {
    return { latencyMs: 999, error: e.message };
  }
}

// One "packet" = one TCP handshake to host:443. Returns ms, or null when lost/timed out.
function defaultTcpProbe(host, port = 443, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const start = performance.now();
    const socket = net.connect({ host, port });
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs, () => finish(null));
    socket.once('connect', () => finish(round1(performance.now() - start)));
    socket.once('error', () => finish(null));
  });
}

// Saturates the downlink with parallel downloads so latency under load can be measured.
const defaultLoadGenerator = {
  start() {
    const ctl = new AbortController();
    const t0 = performance.now();
    let received = 0;
    const url = 'https://speed.cloudflare.com/__down?bytes=100000000';
    const workers = Array.from({ length: 4 }, async () => {
      try {
        const res = await fetch(url, { signal: ctl.signal });
        for await (const chunk of res.body) received += chunk.length;
      } catch { /* aborted or offline */ }
    });
    return {
      bytes: () => received,
      async stop() {
        const seconds = Math.max(0.001, (performance.now() - t0) / 1000);
        ctl.abort();
        await Promise.allSettled(workers);
        return { mbps: Math.round((received * 8) / 1e6 / seconds) };
      }
    };
  }
};

async function defaultAuditSource() {
  const script = `
    $ErrorActionPreference = 'SilentlyContinue'
    $phys = @(Get-NetAdapter -Physical | Where-Object { $_.Status -eq 'Up' } | ForEach-Object {
      [pscustomobject]@{ name = $_.Name; wifi = [bool]($_.PhysicalMediaType -match '802\\.11' -or $_.InterfaceDescription -match 'Wi-?Fi|Wireless'); speedMbps = [int64]($_.Speed / 1000000) }
    })
    $dns = @(Get-DnsClientServerAddress -AddressFamily IPv4 | ForEach-Object { $_.ServerAddresses } | Where-Object { $_ } | Select-Object -Unique)
    $vpn = @(Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and $_.InterfaceDescription -match 'VPN|TAP-|WireGuard|Wintun|OpenVPN|NordLynx|ProtonVPN|Hamachi|ZeroTier|Radmin' } | ForEach-Object { $_.InterfaceDescription })
    @{ adapters = $phys; dns = $dns; vpn = $vpn } | ConvertTo-Json -Depth 4 -Compress
  `;
  const res = runPs(script);
  if (res.status !== 0 || !res.stdout.trim()) throw new Error('No se pudo leer la configuración de red.');
  const raw = JSON.parse(res.stdout);
  const arr = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
  return { adapters: arr(raw.adapters), dns: arr(raw.dns), vpn: arr(raw.vpn) };
}

/* ---------- engine ---------- */

export class NetworkEngine {
  constructor(options = {}) {
    this.resolver = options.dnsResolver || defaultDnsResolver;
    this.sysExec = options.systemExecutor || new WindowsNetworkExecutor();
    this.tcpProbe = options.tcpProbe || defaultTcpProbe;
    this.loadGenerator = options.loadGenerator || defaultLoadGenerator;
    this.auditSource = options.auditSource || defaultAuditSource;
  }

  getProviders() {
    return DNS_PROVIDERS.map(({ id, name, primary, secondary }) => ({ id, name, primary, secondary }));
  }

  _provider(providerId) {
    const provider = DNS_PROVIDERS.find((p) => p.id === providerId);
    if (!provider) throw new Error(`Provider ${providerId} not found`);
    return provider;
  }

  async _probeSeries(provider, count, intervalMs = 0) {
    const samples = [];
    for (let i = 0; i < count; i++) {
      samples.push(await this.tcpProbe(provider.primary, 443));
      if (intervalMs > 0 && i < count - 1) await sleep(intervalMs);
    }
    return samples;
  }

  async measureLatency(providerId, { count = 40, intervalMs = 0 } = {}) {
    const provider = this._provider(providerId);
    const samples = await this._probeSeries(provider, count, intervalMs);
    return { samples, summary: summarizeLatency(samples) };
  }

  async measureBufferbloat(providerId, { idleCount = 10, loadedCount = 15, rampMs = 1500 } = {}) {
    const provider = this._provider(providerId);
    const idle = summarizeLatency(await this._probeSeries(provider, idleCount));

    const load = this.loadGenerator.start();
    let loaded;
    let mbps = 0;
    let generated = 0;
    try {
      if (rampMs > 0) await sleep(rampMs);
      generated = load.bytes();
      if (generated > 0) loaded = summarizeLatency(await this._probeSeries(provider, loadedCount));
    } finally {
      mbps = (await load.stop()).mbps;
    }

    if (!generated) {
      return { success: false, error: 'No se pudo generar tráfico de descarga. Comprueba tu conexión a Internet.' };
    }
    if (idle.avg == null || loaded.avg == null) {
      return { success: false, error: 'El destino no respondió. Prueba con otro servidor.' };
    }
    const increaseMs = round1(loaded.avg - idle.avg);
    return {
      success: true,
      idleAvg: idle.avg,
      loadedAvg: loaded.avg,
      increaseMs,
      grade: bufferbloatGrade(Math.max(0, increaseMs)),
      mbps,
      lossPct: loaded.lossPct
    };
  }

  async auditNetwork() {
    const raw = await this.auditSource();
    return { adapters: raw.adapters, dns: raw.dns, vpn: raw.vpn, findings: buildNetworkFindings(raw) };
  }

  async benchmarkDns(testDomain = 'google.com') {
    const results = [];

    for (const provider of DNS_PROVIDERS) {
      const metric = await this.resolver(provider.primary, testDomain);
      results.push({
        id: provider.id,
        name: provider.name,
        primary: provider.primary,
        secondary: provider.secondary,
        latencyMs: metric.latencyMs,
        error: metric.error
      });
    }

    results.sort((a, b) => a.latencyMs - b.latencyMs);
    return results;
  }

  async setDns(providerId) {
    const provider = this._provider(providerId);
    const success = this.sysExec.setDns(provider.primary, provider.secondary);
    return {
      success,
      providerId: provider.id,
      primary: provider.primary,
      secondary: provider.secondary,
      ...(success ? {} : { error: 'Windows no permitió cambiar el DNS. Abre la app como administrador.' })
    };
  }

  async flushDns() {
    const success = this.sysExec.flushDns();
    return { success, ...(success ? {} : { error: 'No se pudo vaciar la caché DNS.' }) };
  }
}
