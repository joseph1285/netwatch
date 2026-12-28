import { Router } from 'express';
import { db } from '../db/index.ts';
import { requireAuth } from '../middleware/auth.ts';
import { jobQueue } from '../queue/index.ts';
import {
  fetchMikrotikEthernetInterfaces,
  getMikrotikInterfaceTraffic,
  listMikrotikMonitorRouters,
  type TrafficWindowKey,
} from '../collectors/mikrotikInterfaceMonitor.ts';
import {
  getLastStaticIpSyncAt,
  syncStaticIpCustomersMikrotikStatus,
} from '../billing/mikrotikBillingAdapter.ts';
import { getMikrotikLinkedCustomerStats } from '../billing/mikrotikCustomerStats.ts';

const router = Router();
router.use(requireAuth);

const RANGE_MS: Record<string, number> = {
  '15m': 15 * 60_000,
  '1h': 3600_000,
  '6h': 6 * 3600_000,
  '24h': 24 * 3600_000,
  '7d': 7 * 86400_000,
  '30d': 30 * 86400_000,
};

const BUCKET_SECONDS: Record<string, number> = {
  '15m': 30,
  '1h': 60,      // 1 Minute aggregation
  '6h': 300,     // 5 Minutes aggregation
  '24h': 900,
  '7d': 3600,    // 1 Hour aggregation
  '30d': 86400,  // 1 Day aggregation
};

function bucketTimestamp(isoOrDate: string, bucketSec: number): string {
  const ms = new Date(isoOrDate.includes('T') ? isoOrDate : `${isoOrDate.replace(' ', 'T')}Z`).getTime();
  if (!Number.isFinite(ms)) return isoOrDate;
  const floored = Math.floor(ms / (bucketSec * 1000)) * bucketSec * 1000;
  return new Date(floored).toISOString();
}

router.get('/monitoring/overview', async (req, res) => {
  try {
    const range = String(req.query.range || '1h');
    const windowMs = RANGE_MS[range] || 3600_000;
    const bucketSec = BUCKET_SECONDS[range] || 60;
    const sinceIso = new Date(Date.now() - windowMs).toISOString();

    const devices = await db.query<{
      id: number;
      device_name: string;
      management_ip: string;
      device_type: string;
      status: string;
      cpu_usage: number | null;
      ram_usage: number | null;
      disk_usage: number | null;
      latency_ms: number | null;
      packet_loss: number | null;
      rx_bps: number;
      tx_bps: number;
      pppoe_total: number;
      pppoe_active: number;
      pppoe_inactive: number;
    }>('SELECT * FROM devices');

    const totalDevices = devices.length;
    const onlineDevices = devices.filter((d) => d.status === 'UP').length;
    const offlineDevices = devices.filter((d) => d.status === 'DOWN').length;
    const warningDevices = devices.filter((d) => d.status === 'DEGRADED').length;
    const unknownDevices = devices.filter((d) => d.status === 'UNKNOWN').length;

    const totalRxBps = devices.reduce((acc, d) => acc + (Number(d.rx_bps) || 0), 0);
    const totalTxBps = devices.reduce((acc, d) => acc + (Number(d.tx_bps) || 0), 0);

    const latencyVals = devices.map((d) => d.latency_ms).filter((v): v is number => v !== null && Number.isFinite(v));
    const avgLatencyMs = latencyVals.length > 0 ? Number((latencyVals.reduce((a, b) => a + b, 0) / latencyVals.length).toFixed(2)) : 0;

    const lossVals = devices.map((d) => d.packet_loss).filter((v): v is number => v !== null && Number.isFinite(v));
    const avgPacketLoss = lossVals.length > 0 ? Number((lossVals.reduce((a, b) => a + b, 0) / lossVals.length).toFixed(2)) : 0;

    const linuxServers = devices.filter((d) => d.device_type === 'linux_server');
    const cpuVals = devices.map((d) => d.cpu_usage).filter((v): v is number => v !== null && Number.isFinite(v));
    const ramVals = devices.map((d) => d.ram_usage).filter((v): v is number => v !== null && Number.isFinite(v));
    const avgCpuUsage = cpuVals.length > 0 ? Number((cpuVals.reduce((a, b) => a + b, 0) / cpuVals.length).toFixed(1)) : 0;
    const avgRamUsage = ramVals.length > 0 ? Number((ramVals.reduce((a, b) => a + b, 0) / ramVals.length).toFixed(1)) : 0;

    const linuxOnline = linuxServers.filter((s) => s.status === 'UP').length;
    const serverHealth =
      linuxServers.length === 0
        ? 'No Servers'
        : linuxServers.some((s) => s.status === 'DOWN')
          ? 'Critical'
          : linuxServers.some((s) => s.status === 'DEGRADED')
            ? 'Degraded'
            : `${linuxOnline}/${linuxServers.length} Healthy`;

    const alerts = await db.query<{ severity: string; status: string }>(
      "SELECT severity, status FROM alerts WHERE status IN ('ACTIVE', 'ACKNOWLEDGED')"
    );
    const criticalAlerts = alerts.filter((a) => a.severity === 'CRITICAL').length;
    const highAlerts = alerts.filter((a) => a.severity === 'HIGH').length;
    const mediumAlerts = alerts.filter((a) => a.severity === 'MEDIUM').length;
    const unacknowledgedAlerts = alerts.filter((a) => a.status === 'ACTIVE').length;

    // Historical device metrics aggregated by bucket
    const devMetrics = await db.query<{
      time: string;
      cpu_usage: number | null;
      ram_usage: number | null;
      rx_bps: number;
      tx_bps: number;
    }>(
      'SELECT time, cpu_usage, ram_usage, rx_bps, tx_bps FROM device_metrics WHERE time >= $1 ORDER BY time ASC LIMIT 2000',
      [sinceIso]
    );

    const pingMetrics = await db.query<{
      time: string;
      status: string;
      latency_ms: number | null;
      packet_loss: number;
    }>(
      'SELECT time, status, latency_ms, packet_loss FROM ping_metrics WHERE time >= $1 ORDER BY time ASC LIMIT 2000',
      [sinceIso]
    );

    const devBuckets = new Map<
      string,
      { rxSum: number; txSum: number; cpuSum: number; cpuCnt: number; ramSum: number; ramCnt: number; count: number }
    >();
    for (const row of devMetrics) {
      const key = bucketTimestamp(row.time, bucketSec);
      const b = devBuckets.get(key) || {
        rxSum: 0,
        txSum: 0,
        cpuSum: 0,
        cpuCnt: 0,
        ramSum: 0,
        ramCnt: 0,
        count: 0,
      };
      b.rxSum += Number(row.rx_bps) || 0;
      b.txSum += Number(row.tx_bps) || 0;
      b.count += 1;
      if (row.cpu_usage !== null) {
        b.cpuSum += Number(row.cpu_usage);
        b.cpuCnt += 1;
      }
      if (row.ram_usage !== null) {
        b.ramSum += Number(row.ram_usage);
        b.ramCnt += 1;
      }
      devBuckets.set(key, b);
    }

    const pingBuckets = new Map<
      string,
      { latSum: number; latCnt: number; lossSum: number; lossCnt: number; upCnt: number; totalCnt: number }
    >();
    for (const row of pingMetrics) {
      const key = bucketTimestamp(row.time, bucketSec);
      const b = pingBuckets.get(key) || {
        latSum: 0,
        latCnt: 0,
        lossSum: 0,
        lossCnt: 0,
        upCnt: 0,
        totalCnt: 0,
      };
      b.totalCnt += 1;
      if (row.status === 'UP' || row.status === 'DEGRADED') b.upCnt += 1;
      if (row.latency_ms !== null) {
        b.latSum += Number(row.latency_ms);
        b.latCnt += 1;
      }
      b.lossSum += Number(row.packet_loss) || 0;
      b.lossCnt += 1;
      pingBuckets.set(key, b);
    }

    const allKeys = Array.from(new Set([...devBuckets.keys(), ...pingBuckets.keys()])).sort();
    const series = allKeys.map((ts) => {
      const d = devBuckets.get(ts);
      const p = pingBuckets.get(ts);
      const avgRx = d && d.count > 0 ? d.rxSum / d.count : 0;
      const avgTx = d && d.count > 0 ? d.txSum / d.count : 0;
      return {
        time: ts,
        rxBps: Math.round(avgRx),
        txBps: Math.round(avgTx),
        totalBps: Math.round(avgRx + avgTx),
        cpuUsage: d && d.cpuCnt > 0 ? Number((d.cpuSum / d.cpuCnt).toFixed(1)) : null,
        ramUsage: d && d.ramCnt > 0 ? Number((d.ramSum / d.ramCnt).toFixed(1)) : null,
        latencyMs: p && p.latCnt > 0 ? Number((p.latSum / p.latCnt).toFixed(2)) : null,
        packetLoss: p && p.lossCnt > 0 ? Number((p.lossSum / p.lossCnt).toFixed(2)) : null,
        availabilityPct: p && p.totalCnt > 0 ? Number(((p.upCnt / p.totalCnt) * 100).toFixed(1)) : null,
      };
    });

    const totalPingSamples = pingMetrics.length;
    const upPingSamples = pingMetrics.filter((p) => p.status === 'UP' || p.status === 'DEGRADED').length;
    const networkAvailability =
      totalPingSamples > 0
        ? Number(((upPingSamples / totalPingSamples) * 100).toFixed(2))
        : totalDevices > 0
          ? Number((((onlineDevices + warningDevices) / totalDevices) * 100).toFixed(2))
          : 100;

    const mikrotikDevices = devices.filter(
      (d) => d.device_type === 'mikrotik_router' || d.device_type === 'mikrotik_switch'
    );
    const pppoeSummary = {
      totalMikrotikDevices: mikrotikDevices.length,
      totalUsers: mikrotikDevices.reduce((acc, d) => acc + (Number(d.pppoe_total) || 0), 0),
      activeUsers: mikrotikDevices.reduce((acc, d) => acc + (Number(d.pppoe_active) || 0), 0),
      inactiveUsers: mikrotikDevices.reduce((acc, d) => acc + (Number(d.pppoe_inactive) || 0), 0),
    };

    let staticIpSummary: {
      totalUsers: number;
      onlineUsers: number;
      offlineUsers: number;
      lastSyncedAt: string | null;
      customers: Array<{
        id: number;
        customer_code: string;
        full_name: string;
        status: string;
        connection_status: string;
        ip_address: string;
        mac_address: string;
        last_online_at: string | null;
        router_name: string;
      }>;
    } = { totalUsers: 0, onlineUsers: 0, offlineUsers: 0, lastSyncedAt: getLastStaticIpSyncAt(), customers: [] };

    try {
      const staticRows = await db.query<{
        id: number;
        customer_code: string;
        full_name: string;
        status: string;
        connection_status: string;
        ip_address: string;
        mac_address: string;
        last_online_at: string | null;
        router_name: string;
      }>(
        `SELECT c.id, c.customer_code, c.full_name, c.status, c.connection_status,
                COALESCE(cs.ip_address, '') as ip_address,
                COALESCE(cs.mac_address, '') as mac_address,
                cs.last_online_at,
                COALESCE(r.name, '') as router_name
         FROM customers c
         JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
         LEFT JOIN routers r ON r.id = cs.router_id
         WHERE c.is_deleted = 0 AND cs.service_type = 'static_ip'
         ORDER BY CASE
                    WHEN c.connection_status = 'online' THEN 0
                    WHEN c.connection_status = 'offline' THEN 1
                    ELSE 2
                  END,
                  c.full_name ASC`
      );
      staticIpSummary = {
        totalUsers: staticRows.length,
        onlineUsers: staticRows.filter((r) => r.connection_status === 'online').length,
        offlineUsers: staticRows.filter((r) => r.connection_status !== 'online').length,
        lastSyncedAt: getLastStaticIpSyncAt(),
        customers: staticRows,
      };
    } catch {
      // Billing tables may not exist in standalone telemetry contexts
    }

    const mikrotikCustomersSummary = await getMikrotikLinkedCustomerStats();

    res.json({
      range,
      bucketSeconds: bucketSec,
      deviceSummary: {
        totalDevices,
        onlineDevices,
        offlineDevices,
        warningDevices,
        unknownDevices,
      },
      networkPerformance: {
        totalDownloadBps: totalRxBps,
        totalUploadBps: totalTxBps,
        averageLatencyMs: avgLatencyMs,
        averagePacketLoss: avgPacketLoss,
        networkAvailability,
      },
      serverPerformance: {
        averageCpuUsage: avgCpuUsage,
        averageRamUsage: avgRamUsage,
        totalLinuxServers: linuxServers.length,
        serverHealth,
      },
      alertSummary: {
        criticalAlerts,
        highAlerts,
        mediumAlerts,
        unacknowledgedAlerts,
      },
      pppoeSummary,
      staticIpSummary,
      mikrotikCustomersSummary,
      series,
      devices,
    });
  } catch (err) {
    console.error('Monitoring overview error:', err);
    res.status(500).json({ error: 'Failed to load monitoring overview' });
  }
});

router.post('/monitoring/static-ip/sync', async (_req, res) => {
  try {
    const syncRes = await syncStaticIpCustomersMikrotikStatus();
    res.json({
      ok: true,
      checkedCount: syncRes.checkedCount,
      staticOnline: syncRes.staticOnline,
      staticOffline: syncRes.staticOffline,
      errors: syncRes.errors,
      syncedAt: syncRes.syncedAt,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Gagal menyinkronkan status IP Static dari MikroTik',
    });
  }
});

router.get('/monitoring/devices/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const range = String(req.query.range || '1h');
    const windowMs = RANGE_MS[range] || 3600_000;
    const sinceIso = new Date(Date.now() - windowMs).toISOString();

    const metrics = await db.query(
      `SELECT * FROM device_metrics WHERE device_id = $1 AND time >= $2 ORDER BY time ASC LIMIT 500`,
      [id, sinceIso]
    );

    const pings = await db.query<{
      time: string;
      status: string;
      latency_ms: number | null;
      min_latency_ms: number | null;
      max_latency_ms: number | null;
      packet_loss: number;
    }>(
      `SELECT * FROM ping_metrics WHERE device_id = $1 AND time >= $2 ORDER BY time ASC LIMIT 500`,
      [id, sinceIso]
    );

    const validLatencies = pings.map((p) => p.latency_ms).filter((v): v is number => v !== null);
    const minLatency = validLatencies.length > 0 ? Math.min(...validLatencies) : null;
    const maxLatency = validLatencies.length > 0 ? Math.max(...validLatencies) : null;
    const avgLatency =
      validLatencies.length > 0
        ? Number((validLatencies.reduce((a, b) => a + b, 0) / validLatencies.length).toFixed(2))
        : null;
    const avgPacketLoss =
      pings.length > 0
        ? Number((pings.reduce((a, b) => a + (Number(b.packet_loss) || 0), 0) / pings.length).toFixed(2))
        : 0;
    const availabilityPct =
      pings.length > 0
        ? Number(
            ((pings.filter((p) => p.status === 'UP' || p.status === 'DEGRADED').length / pings.length) * 100).toFixed(2)
          )
        : 100;

    res.json({
      range,
      metrics,
      pings,
      pingSummary: {
        minLatencyMs: minLatency,
        maxLatencyMs: maxLatency,
        avgLatencyMs: avgLatency,
        avgPacketLoss,
        availabilityPct,
        samples: pings.length,
      },
    });
  } catch (err) {
    console.error('Device metrics error:', err);
    res.status(500).json({ error: 'Failed to load device metrics' });
  }
});

router.get('/monitoring', async (_req, res) => {
  try {
    const jobs = await db.query(
      `SELECT j.*, d.device_name, d.management_ip
       FROM monitoring_jobs j
       INNER JOIN devices d ON d.id = j.device_id
       ORDER BY j.id DESC LIMIT 60`
    );
    const logs = await db.query(
      `SELECT l.*, d.device_name
       FROM monitoring_logs l
       LEFT JOIN devices d ON d.id = l.device_id
       ORDER BY l.id DESC LIMIT 60`
    );
    res.json({
      engine: 'active',
      dbEngine: db.engine,
      redisConnected: jobQueue.isRedisConnected(),
      jobs,
      logs,
    });
  } catch (err) {
    console.error('Monitoring status error:', err);
    res.status(500).json({ error: 'Failed to load monitoring engine logs' });
  }
});

// Live MikroTik Ethernet Interface Monitoring (Read-Only)
router.get('/monitoring/mikrotik-interfaces/routers', async (_req, res) => {
  try {
    const rows = await listMikrotikMonitorRouters();
    res.json(
      rows.map(({ encryptedPassword: _ep, username: _un, ...safe }) => safe)
    );
  } catch (err) {
    console.error('List MikroTik monitor routers error:', err);
    res.status(500).json({ error: 'Gagal memuat daftar router MikroTik' });
  }
});

router.get('/monitoring/mikrotik-interfaces', async (req, res) => {
  try {
    const routerKey = req.query.routerKey ? String(req.query.routerKey).trim() : undefined;
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const data = await fetchMikrotikEthernetInterfaces(routerKey, refresh);
    res.json(data);
  } catch (err) {
    console.error('List MikroTik interfaces error:', err);
    res.status(500).json({ error: 'Gagal membaca daftar interface MikroTik' });
  }
});

router.get('/monitoring/mikrotik-interfaces/traffic', async (req, res) => {
  try {
    const routerKey = req.query.routerKey ? String(req.query.routerKey).trim() : undefined;
    const interfaceName = String(req.query.interface || 'ether1').trim();
    const rawWindow = String(req.query.window || '5m').trim();
    const windowKey: TrafficWindowKey =
      rawWindow === '1m' || rawWindow === '5m' || rawWindow === '15m' || rawWindow === '1h'
        ? rawWindow
        : '5m';

    const snapshot = await getMikrotikInterfaceTraffic({
      routerKey,
      interfaceName,
      window: windowKey,
    });
    res.json(snapshot);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal membaca trafik interface MikroTik';
    res.status(400).json({ error: msg });
  }
});

export default router;
