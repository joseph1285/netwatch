import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import net from 'node:net';
import { isValidTargetHost } from '../crypto.ts';

const execFileAsync = promisify(execFile);

export interface PingResult {
  reachable: boolean;
  latencyMs: number | null;
  minLatencyMs: number | null;
  maxLatencyMs: number | null;
  packetLoss: number;
  method: 'icmp' | 'tcp_fallback';
  errorMessage?: string;
}

async function tcpProbe(host: string, ports: number[], timeoutMs: number): Promise<PingResult> {
  const start = performance.now();
  // For loopback, probe active local port (own server port or 2999)
  const effectivePorts = host === '127.0.0.1' || host === 'localhost'
    ? [Number(process.env.ACTIVE_APP_PORT || process.env.PORT || 2999)]
    : ports;

  for (const port of effectivePorts) {
    const ok = await new Promise<boolean>((resolve) => {
      const socket = new net.Socket();
      let settled = false;
      const done = (result: boolean) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(result);
      };
      socket.setTimeout(timeoutMs);
      socket.once('connect', () => done(true));
      socket.once('timeout', () => done(false));
      socket.once('error', (err: NodeJS.ErrnoException) => {
        // ECONNREFUSED means host is UP and actively rejecting port
        if (err.code === 'ECONNREFUSED') {
          done(true);
        } else {
          done(false);
        }
      });
      socket.connect(port, host);
    });

    if (ok) {
      const rtt = Number((performance.now() - start).toFixed(2));
      return {
        reachable: true,
        latencyMs: rtt,
        minLatencyMs: rtt,
        maxLatencyMs: rtt,
        packetLoss: 0,
        method: 'tcp_fallback',
      };
    }
  }

  return {
    reachable: false,
    latencyMs: null,
    minLatencyMs: null,
    maxLatencyMs: null,
    packetLoss: 100,
    method: 'tcp_fallback',
    errorMessage: 'Host unreachable across ICMP and TCP fallback probes',
  };
}

export async function runIcmpPing(
  host: string,
  options: {
    count?: number;
    timeoutMs?: number;
    fallbackPort?: number;
    probeMethod?: 'auto' | 'icmp' | 'tcp';
    allowTcpFallback?: boolean;
  } = {}
): Promise<PingResult> {
  if (!isValidTargetHost(host)) {
    return {
      reachable: false,
      latencyMs: null,
      minLatencyMs: null,
      maxLatencyMs: null,
      packetLoss: 100,
      method: 'icmp',
      errorMessage: 'Invalid host or IP address',
    };
  }

  const fallbackPorts = options.fallbackPort
    ? [options.fallbackPort, 443, 53, 80]
    : [22, 8728, 9100, 80, 443];

  if (options.probeMethod === 'tcp') {
    return tcpProbe(host, fallbackPorts, options.timeoutMs ?? 2500);
  }

  const count = Math.min(Math.max(options.count ?? 3, 1), 10);
  const timeoutSec = Math.max(1, Math.ceil((options.timeoutMs ?? 2000) / 1000));

  try {
    const { stdout } = await execFileAsync(
      'ping',
      ['-n', '-c', String(count), '-W', String(timeoutSec), host],
      { timeout: (timeoutSec * count + 3) * 1000 }
    );

    const lossMatch = stdout.match(/(\d+(?:\.\d+)?)%\s+packet loss/i);
    const packetLoss = lossMatch ? Number(lossMatch[1]) : 100;

    // Linux iputils: rtt min/avg/max/mdev = 0.032/0.041/0.055/0.009 ms
    const rttMatch = stdout.match(/=\s*([\d.]+)\/([\d.]+)\/([\d.]+)/);
    const minLatencyMs = rttMatch ? Number(rttMatch[1]) : null;
    const latencyMs = rttMatch ? Number(rttMatch[2]) : null;
    const maxLatencyMs = rttMatch ? Number(rttMatch[3]) : null;

    if (packetLoss >= 100 && options.allowTcpFallback) {
      return tcpProbe(host, fallbackPorts, options.timeoutMs ?? 2500);
    }

    return {
      reachable: packetLoss < 100 && latencyMs !== null,
      latencyMs,
      minLatencyMs,
      maxLatencyMs,
      packetLoss,
      method: 'icmp',
    };
  } catch (err: unknown) {
    const execErr = err as { stdout?: string; stderr?: string; message?: string };
    const combined = `${execErr.stdout || ''}\n${execErr.stderr || ''}\n${execErr.message || ''}`;

    // If container lacks NET_RAW capability or external host filters ICMP and TCP fallback is enabled
    if (/Operation not permitted|socket:|cap_net_raw/i.test(combined) || options.allowTcpFallback) {
      return tcpProbe(host, fallbackPorts, options.timeoutMs ?? 2500);
    }

    // Parse partial packet loss if ping exited non-zero on 100% loss
    const lossMatch = combined.match(/(\d+(?:\.\d+)?)%\s+packet loss/i);
    const rttMatch = combined.match(/=\s*([\d.]+)\/([\d.]+)\/([\d.]+)/);
    const packetLoss = lossMatch ? Number(lossMatch[1]) : 100;

    if (rttMatch && packetLoss < 100) {
      return {
        reachable: true,
        minLatencyMs: Number(rttMatch[1]),
        latencyMs: Number(rttMatch[2]),
        maxLatencyMs: Number(rttMatch[3]),
        packetLoss,
        method: 'icmp',
      };
    }

    return {
      reachable: false,
      latencyMs: null,
      minLatencyMs: null,
      maxLatencyMs: null,
      packetLoss: 100,
      method: 'icmp',
      errorMessage: execErr.stderr?.trim() || 'ICMP ping timeout',
    };
  }
}
