import fs from 'node:fs';
import os from 'node:os';
import { Client as SshClient } from 'ssh2';
import { isValidTargetHost, validateExporterUrl } from '../crypto.ts';
import type { CollectedInterface } from './mikrotik.ts';

export interface LinuxTelemetry {
  hostname: string;
  osVersion: string;
  kernelVersion: string;
  uptimeSeconds: number;
  cpuCores: number;
  cpuUsagePct: number;
  perCoreCpuPct: number[];
  loadAvg1m: number;
  loadAvg5m: number;
  loadAvg15m: number;
  totalMemoryBytes: number;
  usedMemoryBytes: number;
  availableMemoryBytes: number;
  ramUsagePct: number;
  swapUsagePct: number;
  totalDiskBytes: number;
  usedDiskBytes: number;
  freeDiskBytes: number;
  diskUsagePct: number;
  filesystems: Array<{
    mountpoint: string;
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
    usagePct: number;
  }>;
  interfaces: CollectedInterface[];
  warnings: string[];
}

export interface LinuxCredentials {
  host: string;
  protocol: 'local_host' | 'node_exporter' | 'ssh';
  port?: number;
  username?: string;
  password?: string;
  privateKey?: string;
  nodeExporterUrl?: string;
}

// Track previous /proc/stat CPU ticks for exact delta calculation
let prevCpuTicks: { total: number; idle: number; perCore: Array<{ total: number; idle: number }> } | null = null;

function readLocalProcStat(): { totalPct: number; perCorePct: number[] } {
  try {
    const content = fs.readFileSync('/proc/stat', 'utf8');
    const lines = content.split('\n').filter((l) => /^cpu\d*\s+/.test(l));
    const parsed = lines.map((line) => {
      const nums = line
        .trim()
        .split(/\s+/)
        .slice(1)
        .map((n) => Number(n) || 0);
      const idle = (nums[3] || 0) + (nums[4] || 0);
      const total = nums.reduce((a, b) => a + b, 0);
      return { total, idle };
    });

    const currTotal = parsed[0] || { total: 0, idle: 0 };
    const currCores = parsed.slice(1);

    let totalPct = 0;
    const perCorePct: number[] = [];

    if (prevCpuTicks && currTotal.total > prevCpuTicks.total) {
      const dtTotal = currTotal.total - prevCpuTicks.total;
      const dtIdle = currTotal.idle - prevCpuTicks.idle;
      totalPct = Number((Math.max(0, Math.min(100, ((dtTotal - dtIdle) / dtTotal) * 100))).toFixed(2));

      currCores.forEach((core, idx) => {
        const prevCore = prevCpuTicks!.perCore[idx];
        if (prevCore && core.total > prevCore.total) {
          const dT = core.total - prevCore.total;
          const dI = core.idle - prevCore.idle;
          perCorePct.push(Number((Math.max(0, Math.min(100, ((dT - dI) / dT) * 100))).toFixed(1)));
        } else {
          perCorePct.push(totalPct);
        }
      });
    } else {
      const load1 = os.loadavg()[0] || 0;
      const cores = Math.max(1, currCores.length || os.cpus().length);
      totalPct = Number(Math.min(100, (load1 / cores) * 100).toFixed(2));
      for (let i = 0; i < cores; i++) perCorePct.push(totalPct);
    }

    prevCpuTicks = { total: currTotal.total, idle: currTotal.idle, perCore: currCores };
    return { totalPct, perCorePct };
  } catch {
    const load1 = os.loadavg()[0] || 0;
    const cores = Math.max(1, os.cpus().length);
    const pct = Number(Math.min(100, (load1 / cores) * 100).toFixed(2));
    return { totalPct: pct, perCorePct: Array(cores).fill(pct) };
  }
}

function parseProcNetDev(raw: string): CollectedInterface[] {
  const lines = raw.split('\n').slice(2);
  const interfaces: CollectedInterface[] = [];
  let idx = 1;

  for (const line of lines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const name = line.slice(0, colonIdx).trim();
    if (!name) continue;
    const cols = line
      .slice(colonIdx + 1)
      .trim()
      .split(/\s+/)
      .map((n) => Number(n) || 0);
    if (cols.length < 16) continue;

    interfaces.push({
      ifIndex: idx++,
      name,
      ifType: name === 'lo' ? 'loopback' : 'ether',
      macAddress: '',
      speedBps: 1_000_000_000,
      adminStatus: 'up',
      operStatus: 'up',
      rxBytes: cols[0],
      rxPackets: cols[1],
      rxErrors: cols[2],
      rxDrops: cols[3],
      txBytes: cols[8],
      txPackets: cols[9],
      txErrors: cols[10],
      txDrops: cols[11],
    });
  }
  return interfaces;
}

async function collectLocalHost(): Promise<LinuxTelemetry> {
  const { totalPct, perCorePct } = readLocalProcStat();
  const [load1, load5, load15] = os.loadavg();
  const cores = os.cpus().length || 1;

  let totalMem = os.totalmem();
  let availMem = os.freemem();
  let swapTotal = 0;
  let swapFree = 0;
  let osVersion = `${os.type()} ${os.release()}`;

  try {
    const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
    const getKb = (key: string) => {
      const m = meminfo.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'));
      return m ? Number(m[1]) * 1024 : 0;
    };
    const mt = getKb('MemTotal');
    const ma = getKb('MemAvailable') || getKb('MemFree');
    if (mt > 0) totalMem = mt;
    if (ma > 0) availMem = ma;
    swapTotal = getKb('SwapTotal');
    swapFree = getKb('SwapFree');
  } catch {
    // fallback to os module values
  }

  try {
    const osRelease = fs.readFileSync('/etc/os-release', 'utf8');
    const pretty = osRelease.match(/^PRETTY_NAME="([^"]+)"/m);
    if (pretty) osVersion = pretty[1];
  } catch {
    // ignore
  }

  const usedMem = Math.max(0, totalMem - availMem);
  const ramUsagePct = totalMem > 0 ? Number(((usedMem / totalMem) * 100).toFixed(2)) : 0;
  const swapUsagePct = swapTotal > 0 ? Number((((swapTotal - swapFree) / swapTotal) * 100).toFixed(2)) : 0;

  let totalDisk = 0;
  let freeDisk = 0;
  try {
    const st = fs.statfsSync('/');
    totalDisk = Number(st.blocks) * Number(st.bsize);
    freeDisk = Number(st.bavail) * Number(st.bsize);
  } catch {
    // ignore
  }
  const usedDisk = Math.max(0, totalDisk - freeDisk);
  const diskUsagePct = totalDisk > 0 ? Number(((usedDisk / totalDisk) * 100).toFixed(2)) : 0;

  let interfaces: CollectedInterface[] = [];
  try {
    const netDev = fs.readFileSync('/proc/net/dev', 'utf8');
    interfaces = parseProcNetDev(netDev);
  } catch {
    // ignore
  }

  return {
    hostname: os.hostname(),
    osVersion,
    kernelVersion: os.release(),
    uptimeSeconds: Math.floor(os.uptime()),
    cpuCores: cores,
    cpuUsagePct: totalPct,
    perCoreCpuPct: perCorePct,
    loadAvg1m: Number(load1.toFixed(2)),
    loadAvg5m: Number(load5.toFixed(2)),
    loadAvg15m: Number(load15.toFixed(2)),
    totalMemoryBytes: totalMem,
    usedMemoryBytes: usedMem,
    availableMemoryBytes: availMem,
    ramUsagePct,
    swapUsagePct,
    totalDiskBytes: totalDisk,
    usedDiskBytes: usedDisk,
    freeDiskBytes: freeDisk,
    diskUsagePct,
    filesystems: [
      {
        mountpoint: '/',
        totalBytes: totalDisk,
        usedBytes: usedDisk,
        freeBytes: freeDisk,
        usagePct: diskUsagePct,
      },
    ],
    interfaces,
    warnings: [],
  };
}

// Parse Prometheus Node Exporter /metrics text exposition format
async function collectNodeExporter(creds: LinuxCredentials): Promise<LinuxTelemetry> {
  const rawUrl = creds.nodeExporterUrl || `http://${creds.host}:${creds.port || 9100}/metrics`;
  const parsedUrl = validateExporterUrl(rawUrl);
  if (!parsedUrl) {
    throw new Error('Invalid or unsafe Node Exporter URL');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(parsedUrl.toString(), { signal: controller.signal });
    if (!resp.ok) throw new Error(`Node Exporter HTTP ${resp.status}`);
    const body = await resp.text();

    let totalMem = 0;
    let availMem = 0;
    let freeMem = 0;
    let swapTotal = 0;
    let swapFree = 0;
    let load1 = 0;
    let load5 = 0;
    let load15 = 0;
    let bootTime = 0;
    let hostname = creds.host;
    let kernelVersion = 'N/A';
    let osVersion = 'Linux (Node Exporter)';
    const fsSizes = new Map<string, number>();
    const fsAvail = new Map<string, number>();
    const netMap = new Map<string, Partial<CollectedInterface>>();
    const cpuIdleByCore = new Map<string, { idle: number; total: number }>();

    const lines = body.split('\n');
    for (const line of lines) {
      if (!line || line.startsWith('#')) continue;
      const spaceIdx = line.lastIndexOf(' ');
      if (spaceIdx === -1) continue;
      const metricPart = line.slice(0, spaceIdx);
      const val = Number(line.slice(spaceIdx + 1));
      if (!Number.isFinite(val)) continue;

      if (metricPart.startsWith('node_memory_MemTotal_bytes')) totalMem = val;
      else if (metricPart.startsWith('node_memory_MemAvailable_bytes')) availMem = val;
      else if (metricPart.startsWith('node_memory_MemFree_bytes')) freeMem = val;
      else if (metricPart.startsWith('node_memory_SwapTotal_bytes')) swapTotal = val;
      else if (metricPart.startsWith('node_memory_SwapFree_bytes')) swapFree = val;
      else if (metricPart.startsWith('node_load1')) load1 = val;
      else if (metricPart.startsWith('node_load5')) load5 = val;
      else if (metricPart.startsWith('node_load15')) load15 = val;
      else if (metricPart.startsWith('node_boot_time_seconds')) bootTime = val;
      else if (metricPart.startsWith('node_uname_info{')) {
        const hn = metricPart.match(/nodename="([^"]+)"/);
        const rel = metricPart.match(/release="([^"]+)"/);
        const sys = metricPart.match(/sysname="([^"]+)"/);
        if (hn) hostname = hn[1];
        if (rel) kernelVersion = rel[1];
        if (sys) osVersion = `${sys[1]} ${kernelVersion}`;
      } else if (metricPart.startsWith('node_cpu_seconds_total{')) {
        const cpu = metricPart.match(/cpu="([^"]+)"/)?.[1] || '0';
        const mode = metricPart.match(/mode="([^"]+)"/)?.[1] || '';
        const prev = cpuIdleByCore.get(cpu) || { idle: 0, total: 0 };
        prev.total += val;
        if (mode === 'idle' || mode === 'iowait') prev.idle += val;
        cpuIdleByCore.set(cpu, prev);
      } else if (metricPart.startsWith('node_filesystem_size_bytes{')) {
        const mp = metricPart.match(/mountpoint="([^"]+)"/)?.[1];
        const fstype = metricPart.match(/fstype="([^"]+)"/)?.[1] || '';
        if (mp && !['tmpfs', 'devtmpfs', 'squashfs', 'overlay'].includes(fstype)) {
          fsSizes.set(mp, val);
        }
      } else if (metricPart.startsWith('node_filesystem_avail_bytes{')) {
        const mp = metricPart.match(/mountpoint="([^"]+)"/)?.[1];
        if (mp) fsAvail.set(mp, val);
      } else if (metricPart.startsWith('node_network_')) {
        const dev = metricPart.match(/device="([^"]+)"/)?.[1];
        if (!dev) continue;
        const entry = netMap.get(dev) || { name: dev, ifType: dev === 'lo' ? 'loopback' : 'ether', operStatus: 'up', adminStatus: 'up', speedBps: 1_000_000_000 };
        if (metricPart.startsWith('node_network_receive_bytes_total')) entry.rxBytes = val;
        else if (metricPart.startsWith('node_network_transmit_bytes_total')) entry.txBytes = val;
        else if (metricPart.startsWith('node_network_receive_packets_total')) entry.rxPackets = val;
        else if (metricPart.startsWith('node_network_transmit_packets_total')) entry.txPackets = val;
        else if (metricPart.startsWith('node_network_receive_errs_total')) entry.rxErrors = val;
        else if (metricPart.startsWith('node_network_transmit_errs_total')) entry.txErrors = val;
        else if (metricPart.startsWith('node_network_receive_drop_total')) entry.rxDrops = val;
        else if (metricPart.startsWith('node_network_transmit_drop_total')) entry.txDrops = val;
        else if (metricPart.startsWith('node_network_up{')) entry.operStatus = val === 1 ? 'up' : 'down';
        netMap.set(dev, entry);
      }
    }

    const effectiveAvail = availMem || freeMem;
    const usedMem = Math.max(0, totalMem - effectiveAvail);
    const ramUsagePct = totalMem > 0 ? Number(((usedMem / totalMem) * 100).toFixed(2)) : 0;
    const swapUsagePct = swapTotal > 0 ? Number((((swapTotal - swapFree) / swapTotal) * 100).toFixed(2)) : 0;

    const cpuCores = Math.max(1, cpuIdleByCore.size);
    const perCoreCpuPct = Array.from(cpuIdleByCore.values()).map((c) =>
      c.total > 0 ? Number((((c.total - c.idle) / c.total) * 100).toFixed(1)) : 0
    );
    const cpuUsagePct =
      perCoreCpuPct.length > 0
        ? Number((perCoreCpuPct.reduce((a, b) => a + b, 0) / perCoreCpuPct.length).toFixed(2))
        : Number(Math.min(100, (load1 / cpuCores) * 100).toFixed(2));

    const filesystems: LinuxTelemetry['filesystems'] = [];
    let totalDiskBytes = 0;
    let freeDiskBytes = 0;
    for (const [mp, size] of fsSizes.entries()) {
      const avail = fsAvail.get(mp) ?? 0;
      const used = Math.max(0, size - avail);
      totalDiskBytes += size;
      freeDiskBytes += avail;
      filesystems.push({
        mountpoint: mp,
        totalBytes: size,
        usedBytes: used,
        freeBytes: avail,
        usagePct: size > 0 ? Number(((used / size) * 100).toFixed(2)) : 0,
      });
    }
    const usedDiskBytes = Math.max(0, totalDiskBytes - freeDiskBytes);
    const diskUsagePct = totalDiskBytes > 0 ? Number(((usedDiskBytes / totalDiskBytes) * 100).toFixed(2)) : 0;

    let idx = 1;
    const interfaces: CollectedInterface[] = Array.from(netMap.values()).map((i) => ({
      ifIndex: idx++,
      name: i.name || `eth${idx}`,
      ifType: i.ifType || 'ether',
      macAddress: '',
      speedBps: i.speedBps || 1_000_000_000,
      adminStatus: 'up',
      operStatus: i.operStatus || 'up',
      rxBytes: i.rxBytes || 0,
      txBytes: i.txBytes || 0,
      rxPackets: i.rxPackets || 0,
      txPackets: i.txPackets || 0,
      rxErrors: i.rxErrors || 0,
      txErrors: i.txErrors || 0,
      rxDrops: i.rxDrops || 0,
      txDrops: i.txDrops || 0,
    }));

    return {
      hostname,
      osVersion,
      kernelVersion,
      uptimeSeconds: bootTime > 0 ? Math.max(0, Math.floor(Date.now() / 1000 - bootTime)) : 0,
      cpuCores,
      cpuUsagePct,
      perCoreCpuPct,
      loadAvg1m: Number(load1.toFixed(2)),
      loadAvg5m: Number(load5.toFixed(2)),
      loadAvg15m: Number(load15.toFixed(2)),
      totalMemoryBytes: totalMem,
      usedMemoryBytes: usedMem,
      availableMemoryBytes: effectiveAvail,
      ramUsagePct,
      swapUsagePct,
      totalDiskBytes,
      usedDiskBytes,
      freeDiskBytes,
      diskUsagePct,
      filesystems,
      interfaces,
      warnings: [],
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function collectSshLinux(creds: LinuxCredentials): Promise<LinuxTelemetry> {
  if (!isValidTargetHost(creds.host)) {
    throw new Error('Invalid SSH target host');
  }
  const username = creds.username?.trim();
  if (!username) {
    throw new Error('SSH monitoring requires a dedicated non-root username');
  }

  return new Promise<LinuxTelemetry>((resolve, reject) => {
    const conn = new SshClient();
    const timer = setTimeout(() => {
      conn.end();
      reject(new Error('SSH connection timeout'));
    }, 8000);

    conn.on('ready', () => {
      const cmd =
        'hostname && uname -sr && nproc && cat /proc/uptime && cat /proc/loadavg && free -b && df -B1 -P / && cat /proc/net/dev';
      conn.exec(cmd, (err, stream) => {
        if (err) {
          clearTimeout(timer);
          conn.end();
          return reject(err);
        }
        let stdout = '';
        let stderr = '';
        stream.on('data', (d: Buffer) => {
          stdout += d.toString('utf8');
        });
        stream.stderr.on('data', (d: Buffer) => {
          stderr += d.toString('utf8');
        });
        stream.on('close', () => {
          clearTimeout(timer);
          conn.end();
          if (!stdout.trim()) {
            return reject(new Error(stderr || 'Empty SSH telemetry response'));
          }
          const lines = stdout.trim().split('\n');
          const hostname = lines[0]?.trim() || creds.host;
          const uname = lines[1]?.trim() || 'Linux';
          const cores = Number(lines[2]?.trim()) || 1;
          const uptimeSeconds = Math.floor(Number(lines[3]?.trim().split(/\s+/)[0]) || 0);
          const loadParts = (lines[4] || '').trim().split(/\s+/);
          const load1 = Number(loadParts[0]) || 0;
          const load5 = Number(loadParts[1]) || 0;
          const load15 = Number(loadParts[2]) || 0;

          const memLine = lines.find((l) => l.startsWith('Mem:')) || '';
          const memCols = memLine.trim().split(/\s+/);
          const totalMem = Number(memCols[1]) || 0;
          const usedMem = Number(memCols[2]) || 0;
          const availMem = Number(memCols[6] || memCols[3]) || Math.max(0, totalMem - usedMem);

          const swapLine = lines.find((l) => l.startsWith('Swap:')) || '';
          const swapCols = swapLine.trim().split(/\s+/);
          const swapTotal = Number(swapCols[1]) || 0;
          const swapUsed = Number(swapCols[2]) || 0;

          const dfLine = lines.find((l) => /\s+\/$/.test(l)) || '';
          const dfCols = dfLine.trim().split(/\s+/);
          const totalDisk = Number(dfCols[1]) || 0;
          const usedDisk = Number(dfCols[2]) || 0;
          const freeDisk = Number(dfCols[3]) || 0;

          const netIdx = lines.findIndex((l) => l.includes('Inter-|'));
          const netRaw = netIdx >= 0 ? lines.slice(netIdx).join('\n') : '';
          const interfaces = netRaw ? parseProcNetDev(netRaw) : [];

          const cpuUsagePct = Number(Math.min(100, (load1 / cores) * 100).toFixed(2));
          const ramUsagePct = totalMem > 0 ? Number(((usedMem / totalMem) * 100).toFixed(2)) : 0;
          const swapUsagePct = swapTotal > 0 ? Number(((swapUsed / swapTotal) * 100).toFixed(2)) : 0;
          const diskUsagePct = totalDisk > 0 ? Number(((usedDisk / totalDisk) * 100).toFixed(2)) : 0;

          resolve({
            hostname,
            osVersion: uname,
            kernelVersion: uname.split(' ')[1] || uname,
            uptimeSeconds,
            cpuCores: cores,
            cpuUsagePct,
            perCoreCpuPct: Array(cores).fill(cpuUsagePct),
            loadAvg1m: load1,
            loadAvg5m: load5,
            loadAvg15m: load15,
            totalMemoryBytes: totalMem,
            usedMemoryBytes: usedMem,
            availableMemoryBytes: availMem,
            ramUsagePct,
            swapUsagePct,
            totalDiskBytes: totalDisk,
            usedDiskBytes: usedDisk,
            freeDiskBytes: freeDisk,
            diskUsagePct,
            filesystems: [
              {
                mountpoint: '/',
                totalBytes: totalDisk,
                usedBytes: usedDisk,
                freeBytes: freeDisk,
                usagePct: diskUsagePct,
              },
            ],
            interfaces,
            warnings: username === 'root' ? ['SSH connected as root; non-root dedicated monitoring account recommended'] : [],
          });
        });
      });
    });

    conn.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    conn.connect({
      host: creds.host,
      port: creds.port || 22,
      username,
      password: creds.password || undefined,
      privateKey: creds.privateKey || undefined,
      readyTimeout: 6000,
    });
  });
}

export async function collectLinuxMetrics(creds: LinuxCredentials): Promise<LinuxTelemetry> {
  if (creds.protocol === 'local_host') {
    return collectLocalHost();
  }
  if (creds.protocol === 'node_exporter') {
    return collectNodeExporter(creds);
  }
  return collectSshLinux(creds);
}
