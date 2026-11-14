import dns from 'node:dns';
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

class WindowsNetworkExecutor {
  setDns(primary, secondary) {
    try {
      const script = `
        Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' } | ForEach-Object {
          Set-DnsClientServerAddress -InterfaceIndex $_.InterfaceIndex -ServerAddresses ('${primary}', '${secondary}') -ErrorAction SilentlyContinue
        }
      `;
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
      return res.status === 0;
    } catch {
      return false;
    }
  }

  flushDns() {
    try {
      const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Clear-DnsClientCache']);
      return res.status === 0;
    } catch {
      return false;
    }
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

export class NetworkEngine {
  constructor(options = {}) {
    this.resolver = options.dnsResolver || defaultDnsResolver;
    this.sysExec = options.systemExecutor || new WindowsNetworkExecutor();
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
    const provider = DNS_PROVIDERS.find(p => p.id === providerId);
    if (!provider) throw new Error(`Provider ${providerId} not found`);

    const success = this.sysExec.setDns(provider.primary, provider.secondary);
    return {
      success,
      providerId: provider.id,
      primary: provider.primary,
      secondary: provider.secondary
    };
  }

  async flushDns() {
    const success = this.sysExec.flushDns();
    return { success };
  }
}
