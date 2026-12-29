import { Server as SocketIOServer } from 'socket.io';
import { db } from '../db/index.ts';
import { decryptSecret } from '../crypto.ts';
import { jobQueue } from '../queue/index.ts';
import { runIcmpPing } from '../collectors/icmp.ts';
import { collectMikroTikMetrics, type CollectedInterface, type CollectedPppoeUser } from '../collectors/mikrotik.ts';
import { collectLinuxMetrics } from '../collectors/linux.ts';
import { calculateCounterDeltaBps } from '../collectors/bandwidth.ts';
import { alertEngine, getTrafficAnomalyConfig, isLocalDeviceIp } from './alerts.ts';

interface DeviceRow {
  id: number;
  device_name: string;
  hostname: string;
  management_ip: string;
  device_type: 'mikrotik_router' | 'mikrotik_switch' | 'linux_server';
  monitoring_enabled: number | boolean;
  monitoring_protocol: string;
  ping_interval_sec: number;
  poll_interval_sec: number;
  ping_timeout_ms: number;
  ping_retries: number;
  failure_threshold: number;
  status: string;
  consecutive_failures: number;
  uptime_seconds: number;
  pppoe_total: number;
  pppoe_active: number;
  pppoe_inactive: number;
}

interface CredRow {
  protocol: string;
  port: number;
  username: string;
  encrypted_password: string;
  encrypted_private_key: string;
  snmp_version: string;
  encrypted_snmp_community: string;
  snmp_v3_security_level: string;
  snmp_v3_auth_proto: string;
  encrypted_snmp_v3_auth_pass: string;
  snmp_v3_priv_proto: string;
  encrypted_snmp_v3_priv_pass: string;
  node_exporter_url: string;
  use_tls: number | boolean;
}

const lastPingRun = new Map<number, number>();
const lastPollRun = new Map<number, number>();
const inFlightDevices = new Set<number>();
const lastLatencyRun = new Map<number, number>();
const inFlightLatencyTargets = new Set<number>();

interface LatencyTargetRow {
  id: number;
  name: string;
  host: string;
  category: string;
  probe_method: 'auto' | 'icmp' | 'tcp';
  port: number;
  interval_sec: number;
  enabled: number | boolean;
}

export class MonitoringScheduler {
  private io: SocketIOServer | null = null;
  private timer: NodeJS.Timeout | null = null;
  private retentionTimer: NodeJS.Timeout | null = null;

  attachSocket(io: SocketIOServer): void {
    this.io = io;
    alertEngine.attachSocket(io);
  }

  start(): void {
    jobQueue.registerWorker('monitoring', async (payload) => {
      const deviceId = Number(payload.deviceId);
      if (!deviceId) return;
      await this.pollSingleDevice(deviceId, Boolean(payload.force));
    });

    jobQueue.registerWorker('latency_target', async (payload) => {
      const targetId = Number(payload.targetId);
      if (!targetId) return;
      await this.pollSingleLatencyTarget(targetId);
    });

    // Immediate startup poll so live host telemetry populates within 1s
    setTimeout(() => {
      void this.tick(true);
    }, 800);

    const tickMs = Number(process.env.MONITORING_TICK_MS || 5000);
    this.timer = setInterval(() => {
      void this.tick(false);
    }, tickMs);

    // Retention cleanup every hour
    this.retentionTimer = setInterval(() => {
      void this.enforceRetentionPolicy();
    }, 3600_000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.retentionTimer) clearInterval(this.retentionTimer);
  }

  private async tick(forceAll: boolean): Promise<void> {
    try {
      const devices = await db.query<DeviceRow>(
        'SELECT * FROM devices WHERE monitoring_enabled = 1'
      );
      const now = Date.now();

      for (const dev of devices) {
        if (inFlightDevices.has(dev.id)) continue;
        const lastPoll = lastPollRun.get(dev.id) || 0;
        const intervalMs = Math.max(5, Math.min(dev.ping_interval_sec, dev.poll_interval_sec)) * 1000;
        if (forceAll || now - lastPoll >= intervalMs) {
          lastPollRun.set(dev.id, now);
          await jobQueue.enqueue('monitoring', { deviceId: dev.id, force: forceAll });
        }
      }

      const targets = await db.query<LatencyTargetRow>(
        'SELECT * FROM latency_targets WHERE enabled = 1'
      );
      for (const t of targets) {
        if (inFlightLatencyTargets.has(t.id)) continue;
        const lastRun = lastLatencyRun.get(t.id) || 0;
        const intervalMs = Math.max(5, t.interval_sec || 15) * 1000;
        if (forceAll || now - lastRun >= intervalMs) {
          lastLatencyRun.set(t.id, now);
          await jobQueue.enqueue('latency_target', { targetId: t.id });
        }
      }
    } catch (err) {
      console.error('[Scheduler] Tick error:', err);
    }
  }

  async pollSingleLatencyTarget(targetId: number): Promise<void> {
    if (inFlightLatencyTargets.has(targetId)) return;
    inFlightLatencyTargets.add(targetId);

    try {
      const target = await db.queryOne<LatencyTargetRow>(
        'SELECT * FROM latency_targets WHERE id = $1',
        [targetId]
      );
      if (!target || !target.enabled) return;

      const pingRes = await runIcmpPing(target.host, {
        count: 2,
        timeoutMs: 2500,
        fallbackPort: target.port || (target.category === 'dns' ? 53 : 443),
        probeMethod: target.probe_method || 'auto',
        allowTcpFallback: target.probe_method !== 'icmp',
      });

      const status: 'UP' | 'DEGRADED' | 'DOWN' = !pingRes.reachable
        ? 'DOWN'
        : pingRes.packetLoss > 2 || (pingRes.latencyMs !== null && pingRes.latencyMs > 120)
          ? 'DEGRADED'
          : 'UP';

      await db.run(
        `INSERT INTO latency_target_metrics (target_id, status, latency_ms, min_latency_ms, max_latency_ms, packet_loss)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          targetId,
          status,
          pingRes.latencyMs,
          pingRes.minLatencyMs,
          pingRes.maxLatencyMs,
          pingRes.packetLoss,
        ]
      );

      await db.run(
        `UPDATE latency_targets
         SET status = $1,
             latency_ms = $2,
             min_latency_ms = $3,
             max_latency_ms = $4,
             packet_loss = $5,
             last_method = $6,
             last_error = $7,
             last_checked = NOW()
         WHERE id = $8`,
        [
          status,
          pingRes.latencyMs,
          pingRes.minLatencyMs,
          pingRes.maxLatencyMs,
          pingRes.packetLoss,
          pingRes.method,
          pingRes.errorMessage || '',
          targetId,
        ]
      );

      if (this.io) {
        this.io.emit('latency:update', {
          targetId,
          status,
          latencyMs: pingRes.latencyMs,
          packetLoss: pingRes.packetLoss,
          method: pingRes.method,
          timestamp: new Date().toISOString(),
        });
      }
    } catch (err) {
      console.error(`[Scheduler] Latency probe failed for target ${targetId}:`, err);
    } finally {
      inFlightLatencyTargets.delete(targetId);
    }
  }

  async pollSingleDevice(deviceId: number, _force = false): Promise<void> {
    if (inFlightDevices.has(deviceId)) return;
    inFlightDevices.add(deviceId);
    const startMs = Date.now();

    try {
      const dev = await db.queryOne<DeviceRow>('SELECT * FROM devices WHERE id = $1', [deviceId]);
      if (!dev || !dev.monitoring_enabled) return;

      const cred = await db.queryOne<CredRow>(
        'SELECT * FROM device_credentials WHERE device_id = $1',
        [deviceId]
      );

      const protocol = cred?.protocol || dev.monitoring_protocol || 'icmp';
      const defaultProtoPort =
        protocol === 'routeros_api'
          ? 8728
          : protocol === 'routeros_api_ssl'
            ? 8729
            : protocol === 'node_exporter'
              ? 9100
              : protocol === 'ssh'
                ? 22
                : protocol === 'snmp_v2c' || protocol === 'snmp_v3'
                  ? 161
                  : undefined;

      // 1. ICMP / Reachability Probe (with TCP fallback to API/collector port if ICMP is filtered on WAN)
      const pingRes = await runIcmpPing(dev.management_ip, {
        count: Math.max(1, dev.ping_retries || 2),
        timeoutMs: dev.ping_timeout_ms || 2000,
        fallbackPort: cred?.port && cred.port > 0 ? cred.port : defaultProtoPort,
        allowTcpFallback: protocol !== 'icmp',
      });

      lastPingRun.set(deviceId, Date.now());

      let nextFailures = pingRes.reachable ? 0 : (dev.consecutive_failures || 0) + 1;
      let nextStatus: 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN' = dev.status as 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';

      if (!pingRes.reachable) {
        if (nextFailures >= Math.max(1, dev.failure_threshold || 3)) {
          nextStatus = 'DOWN';
        } else {
          nextStatus = 'DEGRADED';
        }
      } else if (
        pingRes.packetLoss > 2 ||
        (pingRes.latencyMs !== null && pingRes.latencyMs > 100)
      ) {
        nextStatus = 'DEGRADED';
      } else {
        nextStatus = 'UP';
      }

      await db.run(
        `INSERT INTO ping_metrics (device_id, status, latency_ms, min_latency_ms, max_latency_ms, packet_loss)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          deviceId,
          nextStatus,
          pingRes.latencyMs,
          pingRes.minLatencyMs,
          pingRes.maxLatencyMs,
          pingRes.packetLoss,
        ]
      );

      // 2. Collector Metrics (Linux or MikroTik)
      let cpuUsage: number | null = null;
      let ramUsage: number | null = null;
      let ramUsedBytes: number | null = null;
      let ramTotalBytes: number | null = null;
      let swapUsage: number | null = null;
      let diskUsage: number | null = null;
      let diskUsedBytes: number | null = null;
      let diskTotalBytes: number | null = null;
      let load1: number | null = null;
      let load5: number | null = null;
      let load15: number | null = null;
      let cpuTempC: number | null = null;
      let uptimeSeconds = dev.uptime_seconds || 0;
      let hostname = dev.hostname;
      let model = '';
      let osVersion = '';
      let boardName = '';
      let serialNumber = '';
      let kernelVersion = '';
      let cpuCores = 0;
      let collectedIfaces: CollectedInterface[] = [];
      let pppoeCollected = false;
      let pppoeTotal = dev.pppoe_total || 0;
      let pppoeActive = dev.pppoe_active || 0;
      let pppoeInactive = dev.pppoe_inactive || 0;
      let collectedPppoeUsers: CollectedPppoeUser[] = [];
      let collectorError = '';

      if (pingRes.reachable && protocol !== 'icmp') {
        try {
          if (dev.device_type === 'linux_server') {
            const linuxProto =
              protocol === 'node_exporter' || protocol === 'ssh' || protocol === 'local_host'
                ? protocol
                : dev.management_ip === '127.0.0.1' || dev.management_ip === 'localhost'
                  ? 'local_host'
                  : 'node_exporter';

            const lx = await collectLinuxMetrics({
              host: dev.management_ip,
              protocol: linuxProto,
              port: cred?.port || undefined,
              username: cred?.username || undefined,
              password: cred?.encrypted_password ? decryptSecret(cred.encrypted_password) : undefined,
              privateKey: cred?.encrypted_private_key ? decryptSecret(cred.encrypted_private_key) : undefined,
              nodeExporterUrl: cred?.node_exporter_url || undefined,
            });

            hostname = lx.hostname;
            osVersion = lx.osVersion;
            kernelVersion = lx.kernelVersion;
            uptimeSeconds = lx.uptimeSeconds;
            cpuCores = lx.cpuCores;
            cpuUsage = lx.cpuUsagePct;
            ramUsage = lx.ramUsagePct;
            ramUsedBytes = lx.usedMemoryBytes;
            ramTotalBytes = lx.totalMemoryBytes;
            swapUsage = lx.swapUsagePct;
            diskUsage = lx.diskUsagePct;
            diskUsedBytes = lx.usedDiskBytes;
            diskTotalBytes = lx.totalDiskBytes;
            load1 = lx.loadAvg1m;
            load5 = lx.loadAvg5m;
            load15 = lx.loadAvg15m;
            collectedIfaces = lx.interfaces;

            for (const warn of lx.warnings) {
              await db.run(
                `INSERT INTO monitoring_logs (device_id, level, collector, message) VALUES ($1, 'WARN', $2, $3)`,
                [deviceId, linuxProto, warn]
              );
            }
          } else {
            const mtProto =
              protocol === 'routeros_api' ||
              protocol === 'routeros_api_ssl' ||
              protocol === 'snmp_v2c' ||
              protocol === 'snmp_v3'
                ? protocol
                : 'snmp_v2c';

            const mt = await collectMikroTikMetrics({
              host: dev.management_ip,
              protocol: mtProto,
              port: cred?.port || undefined,
              username: cred?.username || undefined,
              password: cred?.encrypted_password ? decryptSecret(cred.encrypted_password) : undefined,
              snmpCommunity: cred?.encrypted_snmp_community
                ? decryptSecret(cred.encrypted_snmp_community)
                : 'public',
              snmpV3SecurityLevel: (cred?.snmp_v3_security_level as 'noAuthNoPriv' | 'authNoPriv' | 'authPriv') || 'authPriv',
              snmpV3AuthProto: (cred?.snmp_v3_auth_proto as 'MD5' | 'SHA') || 'SHA',
              snmpV3AuthPass: cred?.encrypted_snmp_v3_auth_pass
                ? decryptSecret(cred.encrypted_snmp_v3_auth_pass)
                : undefined,
              snmpV3PrivProto: (cred?.snmp_v3_priv_proto as 'DES' | 'AES') || 'AES',
              snmpV3PrivPass: cred?.encrypted_snmp_v3_priv_pass
                ? decryptSecret(cred.encrypted_snmp_v3_priv_pass)
                : undefined,
            });

            hostname = mt.identity;
            model = mt.model;
            osVersion = `RouterOS ${mt.routerOsVersion}`;
            boardName = mt.boardName;
            serialNumber = mt.serialNumber;
            uptimeSeconds = mt.uptimeSeconds;
            cpuUsage = mt.cpuLoad;
            ramUsage = mt.ramUsagePct;
            ramTotalBytes = mt.totalMemoryBytes;
            ramUsedBytes = mt.totalMemoryBytes > 0 ? mt.totalMemoryBytes - mt.freeMemoryBytes : null;
            cpuTempC = mt.cpuTempC;
            collectedIfaces = mt.interfaces;
            if (mt.pppoe.collected) {
              pppoeCollected = true;
              pppoeTotal = mt.pppoe.totalUsers;
              pppoeActive = mt.pppoe.activeUsers;
              pppoeInactive = mt.pppoe.inactiveUsers;
              collectedPppoeUsers = mt.pppoe.users;
            }

            for (const warn of mt.warnings) {
              await db.run(
                `INSERT INTO monitoring_logs (device_id, level, collector, message) VALUES ($1, 'WARN', $2, $3)`,
                [deviceId, mtProto, warn]
              );
            }
          }
        } catch (err: unknown) {
          collectorError = err instanceof Error ? err.message : 'Collector execution failed';
          if (nextStatus === 'UP') nextStatus = 'DEGRADED';
          await db.run(
            `INSERT INTO monitoring_logs (device_id, level, collector, message) VALUES ($1, 'ERROR', $2, $3)`,
            [deviceId, protocol, collectorError]
          );
        }
      }

      // 3. Process Interfaces & Bandwidth Counter Deltas
      const deviceRebooted = uptimeSeconds > 0 && dev.uptime_seconds > 0 && uptimeSeconds < dev.uptime_seconds;
      let totalRxBps = 0;
      let totalTxBps = 0;
      let maxBandwidthPct: number | null = null;
      const downInterfaces: string[] = [];

      for (const iface of collectedIfaces) {
        const existingIface = await db.queryOne<{
          id: number;
          last_rx_bytes: number | null;
          last_tx_bytes: number | null;
          last_counter_at: string | null;
          monitored: number | boolean;
        }>(
          'SELECT id, last_rx_bytes, last_tx_bytes, last_counter_at, monitored FROM interfaces WHERE device_id = $1 AND name = $2',
          [deviceId, iface.name]
        );

        let rxBps = 0;
        let txBps = 0;
        const nowIso = new Date().toISOString();

        if (existingIface && existingIface.last_counter_at) {
          const dt = (Date.now() - new Date(existingIface.last_counter_at).getTime()) / 1000;
          const rxRes = calculateCounterDeltaBps({
            previousValue: existingIface.last_rx_bytes !== null ? Number(existingIface.last_rx_bytes) : null,
            currentValue: iface.rxBytes,
            elapsedSeconds: dt,
            deviceRebooted,
            is64Bit: true,
          });
          const txRes = calculateCounterDeltaBps({
            previousValue: existingIface.last_tx_bytes !== null ? Number(existingIface.last_tx_bytes) : null,
            currentValue: iface.txBytes,
            elapsedSeconds: dt,
            deviceRebooted,
            is64Bit: true,
          });
          rxBps = rxRes.bps;
          txBps = txRes.bps;
        }

        // Exclude loopback from aggregate external bandwidth totals
        if (iface.name !== 'lo' && iface.ifType !== 'loopback') {
          totalRxBps += rxBps;
          totalTxBps += txBps;
          if (iface.speedBps > 0) {
            const pct = (Math.max(rxBps, txBps) / iface.speedBps) * 100;
            if (maxBandwidthPct === null || pct > maxBandwidthPct) maxBandwidthPct = pct;
          }
          if (iface.adminStatus === 'up' && iface.operStatus === 'down' && (!existingIface || existingIface.monitored)) {
            downInterfaces.push(iface.name);
          }
        }

        let ifaceId = existingIface?.id;
        if (existingIface) {
          await db.run(
            `UPDATE interfaces
             SET if_index = $1, if_type = $2, mac_address = COALESCE(NULLIF($3, ''), mac_address),
                 speed_bps = $4, admin_status = $5, oper_status = $6,
                 last_rx_bytes = $7, last_tx_bytes = $8, last_counter_at = $9,
                 rx_bps = $10, tx_bps = $11, rx_packets = $12, tx_packets = $13,
                 rx_errors = $14, tx_errors = $15, rx_drops = $16, tx_drops = $17,
                 updated_at = NOW()
             WHERE id = $18`,
            [
              iface.ifIndex,
              iface.ifType,
              iface.macAddress,
              iface.speedBps,
              iface.adminStatus,
              iface.operStatus,
              iface.rxBytes,
              iface.txBytes,
              nowIso,
              rxBps,
              txBps,
              iface.rxPackets,
              iface.txPackets,
              iface.rxErrors,
              iface.txErrors,
              iface.rxDrops,
              iface.txDrops,
              existingIface.id,
            ]
          );
        } else {
          const ins = await db.run(
            `INSERT INTO interfaces (
              device_id, if_index, name, if_type, mac_address, speed_bps, admin_status, oper_status,
              last_rx_bytes, last_tx_bytes, last_counter_at, rx_bps, tx_bps,
              rx_packets, tx_packets, rx_errors, tx_errors, rx_drops, tx_drops
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
            [
              deviceId,
              iface.ifIndex,
              iface.name,
              iface.ifType,
              iface.macAddress,
              iface.speedBps,
              iface.adminStatus,
              iface.operStatus,
              iface.rxBytes,
              iface.txBytes,
              nowIso,
              rxBps,
              txBps,
              iface.rxPackets,
              iface.txPackets,
              iface.rxErrors,
              iface.txErrors,
              iface.rxDrops,
              iface.txDrops,
            ]
          );
          ifaceId = ins.lastInsertId;
        }

        if (ifaceId && (!existingIface || existingIface.monitored)) {
          await db.run(
            `INSERT INTO interface_metrics (
              device_id, interface_id, rx_bps, tx_bps, rx_packets, tx_packets,
              rx_errors, tx_errors, rx_drops, tx_drops, oper_status
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [
              deviceId,
              ifaceId,
              rxBps,
              txBps,
              iface.rxPackets,
              iface.txPackets,
              iface.rxErrors,
              iface.txErrors,
              iface.rxDrops,
              iface.txDrops,
              iface.operStatus,
            ]
          );
        }
      }

      // 3b. Sync MikroTik PPPoE users if collected
      if (pppoeCollected) {
        await db.run('DELETE FROM mikrotik_pppoe_users WHERE device_id = $1', [deviceId]);
        for (const u of collectedPppoeUsers) {
          await db.run(
            `INSERT INTO mikrotik_pppoe_users (
              device_id, username, service, profile, status, disabled,
              ip_address, caller_id, uptime, last_logged_out, comment, updated_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())`,
            [
              deviceId,
              u.username,
              u.service,
              u.profile,
              u.status,
              u.disabled ? 1 : 0,
              u.ipAddress,
              u.callerId,
              u.uptime,
              u.lastLoggedOut,
              u.comment,
            ]
          );
        }

        // Mirror live PPPoE session status into billing customers/services so
        // Status Pelanggan stays in sync even when Telegram offline alerts are off.
        try {
          const liveByUser = new Map<string, { online: boolean; ipAddress: string }>();
          for (const u of collectedPppoeUsers) {
            const key = String(u.username || '').trim().toLowerCase();
            if (!key) continue;
            const isActive = u.status === 'active';
            const prev = liveByUser.get(key);
            if (!prev || (isActive && !prev.online)) {
              liveByUser.set(key, { online: isActive, ipAddress: String(u.ipAddress || '').trim() });
            }
          }

          if (liveByUser.size > 0) {
            const syncedAtIso = new Date().toISOString();
            const linkedRows = await db.query<{
              customer_id: number;
              service_id: number;
              pppoe_username: string;
              connection_status: string;
              ip_address: string;
            }>(
              `SELECT c.id as customer_id,
                      cs.id as service_id,
                      cs.pppoe_username,
                      COALESCE(c.connection_status, 'unknown') as connection_status,
                      COALESCE(cs.ip_address, '') as ip_address
               FROM customers c
               JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
               LEFT JOIN routers r ON r.id = cs.router_id
               WHERE c.is_deleted = 0
                 AND COALESCE(NULLIF(cs.service_type, ''), 'pppoe') = 'pppoe'
                 AND TRIM(COALESCE(cs.pppoe_username, '')) != ''
                 AND (cs.router_id IS NULL OR LOWER(TRIM(COALESCE(r.host, ''))) = LOWER(TRIM($1)))`,
              [dev.management_ip]
            );

            for (const lr of linkedRows) {
              const live = liveByUser.get(String(lr.pppoe_username || '').trim().toLowerCase());
              if (!live) continue;
              const nextStatus = live.online ? 'online' : 'offline';
              if (lr.connection_status !== nextStatus) {
                await db.run(
                  `UPDATE customers SET connection_status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
                  [nextStatus, lr.customer_id]
                );
              }
              if (live.online) {
                if (live.ipAddress && live.ipAddress !== lr.ip_address) {
                  await db.run(
                    `UPDATE customer_services SET ip_address = $1, last_online_at = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
                    [live.ipAddress, syncedAtIso, lr.service_id]
                  );
                } else {
                  await db.run(
                    `UPDATE customer_services SET last_online_at = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
                    [syncedAtIso, lr.service_id]
                  );
                }
              }
            }
          }
        } catch {
          // Billing tables may not exist in standalone telemetry mode
        }
      }

      // 4. Persist Device Metrics & Current Snapshot
      await db.run(
        `INSERT INTO device_metrics (
          device_id, cpu_usage, ram_usage, ram_used_bytes, ram_total_bytes, swap_usage,
          disk_usage, disk_used_bytes, disk_total_bytes, load_avg_1m, load_avg_5m, load_avg_15m,
          cpu_temp_c, uptime_seconds, rx_bps, tx_bps, pppoe_total, pppoe_active, pppoe_inactive
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
        [
          deviceId,
          cpuUsage,
          ramUsage,
          ramUsedBytes,
          ramTotalBytes,
          swapUsage,
          diskUsage,
          diskUsedBytes,
          diskTotalBytes,
          load1,
          load5,
          load15,
          cpuTempC,
          uptimeSeconds,
          totalRxBps,
          totalTxBps,
          pppoeCollected ? pppoeTotal : null,
          pppoeCollected ? pppoeActive : null,
          pppoeCollected ? pppoeInactive : null,
        ]
      );

      if (
        (cpuUsage !== null && cpuUsage >= 80) ||
        (ramUsage !== null && ramUsage >= 85) ||
        (diskUsage !== null && diskUsage >= 85) ||
        downInterfaces.length > 0
      ) {
        if (nextStatus === 'UP') nextStatus = 'DEGRADED';
      }

      await db.run(
        `UPDATE devices
         SET status = $1,
             consecutive_failures = $2,
             last_seen = CASE WHEN $3 = 1 THEN NOW() ELSE last_seen END,
             hostname = COALESCE(NULLIF($4, ''), hostname),
             model = COALESCE(NULLIF($5, ''), model),
             operating_system = COALESCE(NULLIF($6, ''), operating_system),
             board_name = COALESCE(NULLIF($7, ''), board_name),
             serial_number = COALESCE(NULLIF($8, ''), serial_number),
             kernel_version = COALESCE(NULLIF($9, ''), kernel_version),
             cpu_cores = CASE WHEN $10 > 0 THEN $10 ELSE cpu_cores END,
             total_memory_bytes = CASE WHEN $11 > 0 THEN $11 ELSE total_memory_bytes END,
             uptime_seconds = $12,
             cpu_usage = $13,
             ram_usage = $14,
             disk_usage = $15,
             latency_ms = $16,
             packet_loss = $17,
             rx_bps = $18,
             tx_bps = $19,
             cpu_temp_c = $20,
             pppoe_total = $21,
             pppoe_active = $22,
             pppoe_inactive = $23,
             updated_at = NOW()
         WHERE id = $24`,
        [
          nextStatus,
          nextFailures,
          pingRes.reachable ? 1 : 0,
          hostname,
          model,
          osVersion,
          boardName,
          serialNumber,
          kernelVersion,
          cpuCores,
          ramTotalBytes || 0,
          uptimeSeconds,
          cpuUsage,
          ramUsage,
          diskUsage,
          pingRes.latencyMs,
          pingRes.packetLoss,
          totalRxBps,
          totalTxBps,
          cpuTempC,
          pppoeTotal,
          pppoeActive,
          pppoeInactive,
          deviceId,
        ]
      );

      // Record monitoring job execution
      await db.run(
        `INSERT INTO monitoring_jobs (device_id, job_type, status, duration_ms, error_message)
         VALUES ($1, $2, $3, $4, $5)`,
        [deviceId, protocol, collectorError ? 'PARTIAL' : 'OK', Date.now() - startMs, collectorError]
      );

      // 5. Evaluate Traffic Anomaly & Alert Rules
      const anomalyCfg = await getTrafficAnomalyConfig();
      let trafficAnomalyRatio: number | null = null;
      const skipAnomaly =
        !anomalyCfg.enabled ||
        (anomalyCfg.ignoreLocalServer && isLocalDeviceIp(dev.management_ip)) ||
        (!anomalyCfg.includeMikrotik && dev.device_type.startsWith('mikrotik'));

      if (!skipAnomaly) {
        const cutoffIso = new Date(Date.now() - anomalyCfg.windowMinutes * 60_000).toISOString();
        const baseline = await db.queryOne<{ avg_bw: number | null; cnt: number }>(
          `SELECT AVG(rx_bps + tx_bps) as avg_bw, COUNT(*) as cnt
           FROM (
             SELECT rx_bps, tx_bps
             FROM device_metrics
             WHERE device_id = $1
               AND time >= $2
               AND id < (SELECT COALESCE(MAX(id), 0) FROM device_metrics WHERE device_id = $1)
             ORDER BY id DESC
             LIMIT 120
           ) t`,
          [deviceId, cutoffIso]
        );
        const minBaselineBps = anomalyCfg.minBaselineMbps * 1_000_000;
        if (baseline && Number(baseline.cnt || 0) >= 3 && baseline.avg_bw && baseline.avg_bw >= minBaselineBps) {
          trafficAnomalyRatio = (totalRxBps + totalTxBps) / baseline.avg_bw;
        }
      }

      await alertEngine.evaluateDevice({
        deviceId,
        deviceName: dev.device_name,
        deviceIp: dev.management_ip,
        deviceType: dev.device_type,
        status: nextStatus,
        cpuUsage,
        ramUsage,
        diskUsage,
        latencyMs: pingRes.latencyMs,
        packetLoss: pingRes.packetLoss,
        downInterfaces,
        maxBandwidthPct,
        trafficAnomalyRatio,
      });

      // 6. Update Topology Link Statuses touching this device
      await db.run(
        `UPDATE network_links
         SET link_status = CASE
           WHEN source_device_id = $1 OR target_device_id = $1 THEN
             CASE WHEN $2 = 'DOWN' THEN 'DOWN' WHEN $2 = 'DEGRADED' THEN 'DEGRADED' ELSE 'UP' END
           ELSE link_status END,
             updated_at = NOW()
         WHERE source_device_id = $1 OR target_device_id = $1`,
        [deviceId, nextStatus]
      );

      // 7. Broadcast real-time delta via Socket.IO
      if (this.io) {
        this.io.emit('metrics:device', {
          deviceId,
          status: nextStatus,
          cpuUsage,
          ramUsage,
          diskUsage,
          latencyMs: pingRes.latencyMs,
          packetLoss: pingRes.packetLoss,
          rxBps: totalRxBps,
          txBps: totalTxBps,
          uptimeSeconds,
          pppoeTotal,
          pppoeActive,
          pppoeInactive,
          timestamp: new Date().toISOString(),
        });
      }
    } catch (err) {
      console.error(`[Scheduler] Poll failed for device ${deviceId}:`, err);
    } finally {
      inFlightDevices.delete(deviceId);
    }
  }

  async enforceRetentionPolicy(): Promise<void> {
    try {
      const setting = await db.queryOne<{ value: string }>(
        "SELECT value FROM system_settings WHERE key = 'metrics_retention_days'"
      );
      const days = Math.max(1, Number(setting?.value || 30));
      if (db.engine === 'sqlite') {
        const cutoff = new Date(Date.now() - days * 86400_000).toISOString();
        await db.run('DELETE FROM device_metrics WHERE time < $1', [cutoff]);
        await db.run('DELETE FROM interface_metrics WHERE time < $1', [cutoff]);
        await db.run('DELETE FROM ping_metrics WHERE time < $1', [cutoff]);
        await db.run('DELETE FROM latency_target_metrics WHERE time < $1', [cutoff]);
        await db.run('DELETE FROM monitoring_jobs WHERE executed_at < $1', [cutoff]);
      }
    } catch (err) {
      console.error('[Retention] Cleanup error:', err);
    }
  }
}

export const scheduler = new MonitoringScheduler();
