import { db } from '../db/index.ts';
import { decryptSecret, isValidTargetHost } from '../crypto.ts';
import {
  RouterOsApiClient,
  connectRouterOsApiWithFallback,
} from './mikrotik.ts';

export const ETHERNET_SLOTS = [
  'ether1',
  'ether2',
  'ether3',
  'ether4',
  'ether5',
  'ether6',
  'ether7',
  'ether8',
  'ether9',
  'ether10',
] as const;

export type TrafficWindowKey = '1m' | '5m' | '15m' | '1h';

const WINDOW_MS: Record<TrafficWindowKey, number> = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
};

export interface MonitorRouterEntry {
  routerKey: string;
  source: 'device' | 'billing_router';
  deviceId: number | null;
  billingRouterId: number | null;
  name: string;
  host: string;
  apiPort: number;
  useTls: boolean;
  protocol: string;
  status: string;
  identity: string;
  username: string;
  encryptedPassword: string;
}

export interface EthernetInterfaceSummary {
  name: string;
  available: boolean;
  running: boolean;
  disabled: boolean;
  status: 'running' | 'down' | 'disabled' | 'not_found' | 'offline';
  statusLabel: string;
  rxBytes: number;
  txBytes: number;
  macAddress: string;
  ifType: string;
}

export interface TrafficSamplePoint {
  timestamp: string;
  rxBps: number; // Download (received by MikroTik interface)
  txBps: number; // Upload (transmitted by MikroTik interface)
}

export interface InterfaceTrafficSnapshot {
  routerKey: string;
  routerName: string;
  host: string;
  routerOnline: boolean;
  interfaceName: string;
  available: boolean;
  running: boolean;
  disabled: boolean;
  status: 'running' | 'down' | 'disabled' | 'not_found' | 'offline';
  statusLabel: string;
  uploadBps: number | null; // tx-bits-per-second
  downloadBps: number | null; // rx-bits-per-second
  totalUploadBytes: number; // tx-byte
  totalDownloadBytes: number; // rx-byte
  lastUpdated: string;
  window: TrafficWindowKey;
  series: TrafficSamplePoint[];
  error?: string;
}

interface PooledClientEntry {
  client: RouterOsApiClient;
  chain: Promise<unknown>;
  idleTimer: NodeJS.Timeout | null;
  connecting: Promise<void> | null;
}

const pooledClients = new Map<string, PooledClientEntry>();
const ifaceListCache = new Map<
  string,
  { fetchedAt: number; routerOnline: boolean; interfaces: EthernetInterfaceSummary[]; error?: string }
>();
const trafficCooldownCache = new Map<
  string,
  { fetchedAt: number; snapshot: InterfaceTrafficSnapshot }
>();
const trafficRingBuffer = new Map<string, TrafficSamplePoint[]>();

const POOL_IDLE_CLOSE_MS = 45_000;
const IFACE_LIST_CACHE_MS = 8_000;
const TRAFFIC_SAMPLE_COOLDOWN_MS = 2_500;
const RING_RETENTION_MS = 65 * 60_000;

function resetIdleTimer(poolKey: string, entry: PooledClientEntry): void {
  if (entry.idleTimer) clearTimeout(entry.idleTimer);
  entry.idleTimer = setTimeout(() => {
    pooledClients.delete(poolKey);
    try {
      entry.client.close();
    } catch {
      // ignore close errors
    }
  }, POOL_IDLE_CLOSE_MS);
}

async function withPooledRouterOsClient<T>(
  router: MonitorRouterEntry,
  fn: (client: RouterOsApiClient) => Promise<T>
): Promise<T> {
  if (!isValidTargetHost(router.host)) {
    throw new Error('Alamat IP / hostname router tidak valid.');
  }

  const useTls = router.useTls || router.protocol === 'routeros_api_ssl';
  const port = router.apiPort || (useTls ? 8729 : 8728);
  const username = router.username || 'admin';
  const password = router.encryptedPassword ? decryptSecret(router.encryptedPassword) : '';
  const poolKey = `${router.host}:${port}:${username}:${useTls ? 'tls' : 'plain'}`;

  let entry = pooledClients.get(poolKey);
  if (!entry) {
    const conn = await connectRouterOsApiWithFallback({
      host: router.host,
      port,
      useTls,
      username,
      password,
      timeoutMs: 6500,
    });
    entry = {
      client: conn.client,
      chain: Promise.resolve(),
      idleTimer: null,
      connecting: null,
    };
    pooledClients.set(poolKey, entry);
  }

  const runTask = async (): Promise<T> => {
    try {
      resetIdleTimer(poolKey, entry!);
      return await fn(entry!.client);
    } catch (err) {
      // Drop potentially broken pooled connection and reconnect once transparently
      pooledClients.delete(poolKey);
      if (entry?.idleTimer) clearTimeout(entry.idleTimer);
      try {
        entry?.client.close();
      } catch {
        // ignore
      }
      const msg = err instanceof Error ? err.message : String(err);
      const isTransportErr =
        /not connected|closed|timeout|reset|ECONN|EPIPE|broken/i.test(msg);
      if (!isTransportErr) {
        throw err;
      }
      const freshConn = await connectRouterOsApiWithFallback({
        host: router.host,
        port,
        useTls,
        username,
        password,
        timeoutMs: 6500,
      });
      const freshEntry: PooledClientEntry = {
        client: freshConn.client,
        chain: Promise.resolve(),
        idleTimer: null,
        connecting: null,
      };
      pooledClients.set(poolKey, freshEntry);
      resetIdleTimer(poolKey, freshEntry);
      return await fn(freshEntry.client);
    }
  };

  const queued = entry.chain.then(runTask, runTask);
  entry.chain = queued.catch(() => undefined);
  return queued;
}

export async function listMikrotikMonitorRouters(): Promise<MonitorRouterEntry[]> {
  const devices = await db.query<{
    id: number;
    device_name: string;
    management_ip: string;
    device_type: string;
    status: string;
    monitoring_protocol: string;
    cred_protocol: string | null;
    cred_port: number | null;
    cred_username: string | null;
    encrypted_password: string | null;
    use_tls: number | boolean | null;
  }>(
    `SELECT d.id, d.device_name, d.management_ip, d.device_type, d.status, d.monitoring_protocol,
            dc.protocol as cred_protocol, dc.port as cred_port, dc.username as cred_username,
            dc.encrypted_password, dc.use_tls
     FROM devices d
     LEFT JOIN device_credentials dc ON dc.device_id = d.id
     WHERE d.device_type IN ('mikrotik_router', 'mikrotik_switch')
        OR d.monitoring_protocol IN ('routeros_api', 'routeros_api_ssl')
        OR LOWER(COALESCE(d.vendor, '')) LIKE '%mikrotik%'
     ORDER BY d.id ASC`
  );

  const billingRouters = await db.query<{
    id: number;
    name: string;
    host: string;
    api_port: number;
    use_tls: number | boolean;
    status: string;
    identity: string;
    is_active: number | boolean;
    is_default: number | boolean;
    username: string | null;
    encrypted_password: string | null;
  }>(
    `SELECT r.*, rc.username, rc.encrypted_password
     FROM routers r
     LEFT JOIN router_credentials rc ON rc.router_id = r.id
     WHERE COALESCE(r.is_active, 1) = 1
     ORDER BY r.is_default DESC, r.id ASC`
  );

  const result: MonitorRouterEntry[] = [];
  const byHostPort = new Map<string, MonitorRouterEntry>();

  for (const d of devices) {
    const proto = d.cred_protocol || d.monitoring_protocol || 'routeros_api';
    const useTls = proto === 'routeros_api_ssl' || Boolean(d.use_tls);
    const apiPort = Number(d.cred_port || 0) || (useTls ? 8729 : 8728);
    const entry: MonitorRouterEntry = {
      routerKey: `device:${d.id}`,
      source: 'device',
      deviceId: d.id,
      billingRouterId: null,
      name: d.device_name,
      host: d.management_ip,
      apiPort,
      useTls,
      protocol: proto,
      status: d.status || 'UNKNOWN',
      identity: d.device_name,
      username: d.cred_username || 'admin',
      encryptedPassword: d.encrypted_password || '',
    };
    result.push(entry);
    byHostPort.set(`${d.management_ip.trim().toLowerCase()}:${apiPort}`, entry);
  }

  for (const r of billingRouters) {
    const apiPort = Number(r.api_port || 0) || (r.use_tls ? 8729 : 8728);
    const key = `${r.host.trim().toLowerCase()}:${apiPort}`;
    const existing = byHostPort.get(key);
    if (existing) {
      existing.billingRouterId = r.id;
      const existingIsApi =
        existing.protocol === 'routeros_api' || existing.protocol === 'routeros_api_ssl';
      if (!existingIsApi || (!existing.encryptedPassword && r.encrypted_password)) {
        existing.protocol = r.use_tls ? 'routeros_api_ssl' : 'routeros_api';
        existing.useTls = Boolean(r.use_tls);
        existing.apiPort = apiPort;
        existing.username = r.username || existing.username;
        existing.encryptedPassword = r.encrypted_password || existing.encryptedPassword;
      }
      continue;
    }
    const entry: MonitorRouterEntry = {
      routerKey: `router:${r.id}`,
      source: 'billing_router',
      deviceId: null,
      billingRouterId: r.id,
      name: r.name,
      host: r.host,
      apiPort,
      useTls: Boolean(r.use_tls),
      protocol: r.use_tls ? 'routeros_api_ssl' : 'routeros_api',
      status: r.status || 'UNKNOWN',
      identity: r.identity || r.name,
      username: r.username || 'admin',
      encryptedPassword: r.encrypted_password || '',
    };
    result.push(entry);
  }

  return result;
}

export async function resolveMonitorRouter(routerKey?: string): Promise<MonitorRouterEntry | null> {
  const all = await listMikrotikMonitorRouters();
  if (all.length === 0) return null;
  if (!routerKey) return all[0];
  return all.find((r) => r.routerKey === routerKey) || all[0];
}

function buildEthernetSlotsFromRows(
  rows: Array<{
    name: string;
    type?: string;
    disabled?: boolean;
    running?: boolean;
    rxBytes?: number;
    txBytes?: number;
    macAddress?: string;
  }>
): EthernetInterfaceSummary[] {
  const byName = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    if (r.name) byName.set(r.name.trim().toLowerCase(), r);
  }

  return ETHERNET_SLOTS.map((slotName) => {
    const matched = byName.get(slotName);
    if (!matched) {
      return {
        name: slotName,
        available: false,
        running: false,
        disabled: false,
        status: 'not_found',
        statusLabel: 'Tidak Ditemukan',
        rxBytes: 0,
        txBytes: 0,
        macAddress: '',
        ifType: 'ether',
      };
    }

    const disabled = Boolean(matched.disabled);
    const running = !disabled && Boolean(matched.running);
    const status: EthernetInterfaceSummary['status'] = disabled
      ? 'disabled'
      : running
        ? 'running'
        : 'down';
    const statusLabel = disabled ? 'Disabled' : running ? 'Running' : 'Link Down';

    return {
      name: matched.name || slotName,
      available: true,
      running,
      disabled,
      status,
      statusLabel,
      rxBytes: Number(matched.rxBytes || 0),
      txBytes: Number(matched.txBytes || 0),
      macAddress: matched.macAddress || '',
      ifType: matched.type || 'ether',
    };
  });
}

export async function fetchMikrotikEthernetInterfaces(
  routerKey?: string,
  forceRefresh = false
): Promise<{
  router: Omit<MonitorRouterEntry, 'encryptedPassword' | 'username'> | null;
  routerOnline: boolean;
  interfaces: EthernetInterfaceSummary[];
  lastChecked: string;
  error?: string;
}> {
  const router = await resolveMonitorRouter(routerKey);
  const nowIso = new Date().toISOString();
  if (!router) {
    return {
      router: null,
      routerOnline: false,
      interfaces: buildEthernetSlotsFromRows([]),
      lastChecked: nowIso,
      error: 'Belum ada router MikroTik yang terkonfigurasi.',
    };
  }

  const cached = ifaceListCache.get(router.routerKey);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < IFACE_LIST_CACHE_MS) {
    const { encryptedPassword: _ep, username: _un, ...safeRouter } = router;
    return {
      router: safeRouter,
      routerOnline: cached.routerOnline,
      interfaces: cached.interfaces,
      lastChecked: new Date(cached.fetchedAt).toISOString(),
      error: cached.error,
    };
  }

  const isRouterOsApi =
    router.protocol === 'routeros_api' || router.protocol === 'routeros_api_ssl';

  if (isRouterOsApi) {
    try {
      const rawRows = await withPooledRouterOsClient(router, (client) =>
        client.command(['/interface/print'])
      );
      const mapped = rawRows.map((row) => ({
        name: String(row.name || '').trim(),
        type: String(row.type || 'ether'),
        disabled: row.disabled === 'true' || row.disabled === 'yes',
        running: row.running === 'true' || row.running === 'yes',
        rxBytes: Number(row['rx-byte'] || 0) || 0,
        txBytes: Number(row['tx-byte'] || 0) || 0,
        macAddress: String(row['mac-address'] || ''),
      }));
      const slots = buildEthernetSlotsFromRows(mapped);
      ifaceListCache.set(router.routerKey, {
        fetchedAt: Date.now(),
        routerOnline: true,
        interfaces: slots,
      });
      const { encryptedPassword: _ep, username: _un, ...safeRouter } = router;
      return {
        router: safeRouter,
        routerOnline: true,
        interfaces: slots,
        lastChecked: nowIso,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Router tidak dapat dihubungi.';
      const offlineSlots: EthernetInterfaceSummary[] = ETHERNET_SLOTS.map((name) => ({
        name,
        available: false,
        running: false,
        disabled: false,
        status: 'offline',
        statusLabel: 'Router Offline',
        rxBytes: 0,
        txBytes: 0,
        macAddress: '',
        ifType: 'ether',
      }));
      ifaceListCache.set(router.routerKey, {
        fetchedAt: Date.now(),
        routerOnline: false,
        interfaces: offlineSlots,
        error: msg,
      });
      const { encryptedPassword: _ep, username: _un, ...safeRouter } = router;
      return {
        router: safeRouter,
        routerOnline: false,
        interfaces: offlineSlots,
        lastChecked: nowIso,
        error: msg,
      };
    }
  }

  // Fallback for SNMP/ICMP monitored MikroTik devices using DB snapshot from existing collector
  if (router.deviceId) {
    const dbRows = await db.query<{
      name: string;
      if_type: string;
      admin_status: string;
      oper_status: string;
      last_rx_bytes: number | null;
      last_tx_bytes: number | null;
      mac_address: string;
    }>('SELECT name, if_type, admin_status, oper_status, last_rx_bytes, last_tx_bytes, mac_address FROM interfaces WHERE device_id = $1 ORDER BY if_index ASC', [router.deviceId]);
    const slots = buildEthernetSlotsFromRows(
      dbRows.map((r) => ({
        name: r.name,
        type: r.if_type,
        disabled: r.admin_status === 'down',
        running: r.oper_status === 'up',
        rxBytes: Number(r.last_rx_bytes || 0),
        txBytes: Number(r.last_tx_bytes || 0),
        macAddress: r.mac_address || '',
      }))
    );
    const online = router.status === 'UP' || router.status === 'DEGRADED';
    const { encryptedPassword: _ep, username: _un, ...safeRouter } = router;
    return {
      router: safeRouter,
      routerOnline: online,
      interfaces: slots,
      lastChecked: nowIso,
      error: online ? undefined : 'Perangkat MikroTik sedang offline atau menggunakan protokol non-API.',
    };
  }

  const { encryptedPassword: _ep, username: _un, ...safeRouter } = router;
  return {
    router: safeRouter,
    routerOnline: false,
    interfaces: buildEthernetSlotsFromRows([]),
    lastChecked: nowIso,
    error: 'Protokol RouterOS API diperlukan untuk statistik interface real-time.',
  };
}

function appendSampleToRing(
  ringKey: string,
  sample: TrafficSamplePoint
): void {
  const existing = trafficRingBuffer.get(ringKey) || [];
  const cutoff = Date.now() - RING_RETENTION_MS;
  const pruned = existing.filter((p) => new Date(p.timestamp).getTime() >= cutoff);
  pruned.push(sample);
  trafficRingBuffer.set(ringKey, pruned);
}

async function getSeriesForWindow(
  router: MonitorRouterEntry,
  interfaceName: string,
  windowKey: TrafficWindowKey
): Promise<TrafficSamplePoint[]> {
  const ringKey = `${router.routerKey}::${interfaceName.toLowerCase()}`;
  const cutoffMs = Date.now() - (WINDOW_MS[windowKey] || WINDOW_MS['5m']);
  const liveSamples = (trafficRingBuffer.get(ringKey) || []).filter(
    (p) => new Date(p.timestamp).getTime() >= cutoffMs
  );

  // Merge historical collector points if deviceId exists
  let dbSamples: TrafficSamplePoint[] = [];
  if (router.deviceId) {
    const sinceIso = new Date(cutoffMs).toISOString();
    const ifaceRow = await db.queryOne<{ id: number }>(
      'SELECT id FROM interfaces WHERE device_id = $1 AND LOWER(name) = LOWER($2)',
      [router.deviceId, interfaceName]
    );
    if (ifaceRow) {
      const rows = await db.query<{ time: string; rx_bps: number; tx_bps: number }>(
        `SELECT time, rx_bps, tx_bps
         FROM interface_metrics
         WHERE device_id = $1 AND interface_id = $2 AND time >= $3
         ORDER BY time ASC LIMIT 400`,
        [router.deviceId, ifaceRow.id, sinceIso]
      );
      dbSamples = rows.map((r) => ({
        timestamp: r.time.includes('T') ? r.time : `${r.time.replace(' ', 'T')}Z`,
        rxBps: Math.max(0, Number(r.rx_bps || 0)),
        txBps: Math.max(0, Number(r.tx_bps || 0)),
      }));
    }
  }

  const combined = [...dbSamples, ...liveSamples].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );

  // Deduplicate points within 1 second of each other
  const deduped: TrafficSamplePoint[] = [];
  for (const pt of combined) {
    const prev = deduped[deduped.length - 1];
    if (prev && Math.abs(new Date(pt.timestamp).getTime() - new Date(prev.timestamp).getTime()) < 1000) {
      deduped[deduped.length - 1] = pt;
    } else {
      deduped.push(pt);
    }
  }

  return deduped;
}

export async function getMikrotikInterfaceTraffic(params: {
  routerKey?: string;
  interfaceName: string;
  window?: TrafficWindowKey;
}): Promise<InterfaceTrafficSnapshot> {
  const ifaceName = String(params.interfaceName || 'ether1').trim();
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(ifaceName)) {
    throw new Error('Nama interface tidak valid.');
  }
  const windowKey: TrafficWindowKey =
    params.window && params.window in WINDOW_MS ? params.window : '5m';

  const router = await resolveMonitorRouter(params.routerKey);
  const nowIso = new Date().toISOString();

  if (!router) {
    return {
      routerKey: '',
      routerName: 'Belum Ada Router',
      host: '',
      routerOnline: false,
      interfaceName: ifaceName,
      available: false,
      running: false,
      disabled: false,
      status: 'offline',
      statusLabel: 'Belum Ada Router',
      uploadBps: null,
      downloadBps: null,
      totalUploadBytes: 0,
      totalDownloadBytes: 0,
      lastUpdated: nowIso,
      window: windowKey,
      series: [],
      error: 'Tambahkan router MikroTik di Menu Monitoring atau Pengaturan MikroTik.',
    };
  }

  const cacheKey = `${router.routerKey}::${ifaceName.toLowerCase()}`;
  const cooled = trafficCooldownCache.get(cacheKey);
  if (cooled && Date.now() - cooled.fetchedAt < TRAFFIC_SAMPLE_COOLDOWN_MS) {
    const series = await getSeriesForWindow(router, ifaceName, windowKey);
    return {
      ...cooled.snapshot,
      window: windowKey,
      series,
    };
  }

  const isRouterOsApi =
    router.protocol === 'routeros_api' || router.protocol === 'routeros_api_ssl';

  if (isRouterOsApi) {
    try {
      const ifaceData = await withPooledRouterOsClient(router, async (client) => {
        const allIfaces = await client.command(['/interface/print']);
        const targetRow = allIfaces.find(
          (r) => String(r.name || '').trim().toLowerCase() === ifaceName.toLowerCase()
        );
        if (!targetRow) {
          return { found: false as const, allIfaces };
        }
        const disabled = targetRow.disabled === 'true' || targetRow.disabled === 'yes';
        const running = !disabled && (targetRow.running === 'true' || targetRow.running === 'yes');
        const rxBytes = Number(targetRow['rx-byte'] || 0) || 0;
        const txBytes = Number(targetRow['tx-byte'] || 0) || 0;

        let rxBps = 0;
        let txBps = 0;
        if (!disabled) {
          const monRows = await client
            .command(['/interface/monitor-traffic', `=interface=${targetRow.name || ifaceName}`, '=once='])
            .catch(() => []);
          if (monRows[0]) {
            rxBps = Math.max(0, Number(monRows[0]['rx-bits-per-second'] || 0) || 0);
            txBps = Math.max(0, Number(monRows[0]['tx-bits-per-second'] || 0) || 0);
          }
        }

        return {
          found: true as const,
          allIfaces,
          actualName: String(targetRow.name || ifaceName),
          disabled,
          running,
          rxBytes,
          txBytes,
          rxBps,
          txBps,
        };
      });

      // Keep interface list cache fresh too
      ifaceListCache.set(router.routerKey, {
        fetchedAt: Date.now(),
        routerOnline: true,
        interfaces: buildEthernetSlotsFromRows(
          ifaceData.allIfaces.map((row) => ({
            name: String(row.name || '').trim(),
            type: String(row.type || 'ether'),
            disabled: row.disabled === 'true' || row.disabled === 'yes',
            running: row.running === 'true' || row.running === 'yes',
            rxBytes: Number(row['rx-byte'] || 0) || 0,
            txBytes: Number(row['tx-byte'] || 0) || 0,
            macAddress: String(row['mac-address'] || ''),
          }))
        ),
      });

      if (!ifaceData.found) {
        const series = await getSeriesForWindow(router, ifaceName, windowKey);
        const snap: InterfaceTrafficSnapshot = {
          routerKey: router.routerKey,
          routerName: router.name,
          host: router.host,
          routerOnline: true,
          interfaceName: ifaceName,
          available: false,
          running: false,
          disabled: false,
          status: 'not_found',
          statusLabel: 'Tidak Ditemukan',
          uploadBps: null,
          downloadBps: null,
          totalUploadBytes: 0,
          totalDownloadBytes: 0,
          lastUpdated: nowIso,
          window: windowKey,
          series,
          error: `Interface ${ifaceName} tidak ditemukan pada router ${router.name}.`,
        };
        trafficCooldownCache.set(cacheKey, { fetchedAt: Date.now(), snapshot: snap });
        return snap;
      }

      const status: InterfaceTrafficSnapshot['status'] = ifaceData.disabled
        ? 'disabled'
        : ifaceData.running
          ? 'running'
          : 'down';
      const statusLabel = ifaceData.disabled
        ? 'Disabled'
        : ifaceData.running
          ? 'Running'
          : 'Link Down';

      if (!ifaceData.disabled) {
        appendSampleToRing(cacheKey, {
          timestamp: nowIso,
          rxBps: ifaceData.rxBps,
          txBps: ifaceData.txBps,
        });
      }

      const series = await getSeriesForWindow(router, ifaceData.actualName, windowKey);
      const snap: InterfaceTrafficSnapshot = {
        routerKey: router.routerKey,
        routerName: router.name,
        host: router.host,
        routerOnline: true,
        interfaceName: ifaceData.actualName,
        available: true,
        running: ifaceData.running,
        disabled: ifaceData.disabled,
        status,
        statusLabel,
        uploadBps: ifaceData.txBps,
        downloadBps: ifaceData.rxBps,
        totalUploadBytes: ifaceData.txBytes,
        totalDownloadBytes: ifaceData.rxBytes,
        lastUpdated: nowIso,
        window: windowKey,
        series,
      };
      trafficCooldownCache.set(cacheKey, { fetchedAt: Date.now(), snapshot: snap });
      return snap;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membaca trafik interface MikroTik.';
      const series = await getSeriesForWindow(router, ifaceName, windowKey);
      const snap: InterfaceTrafficSnapshot = {
        routerKey: router.routerKey,
        routerName: router.name,
        host: router.host,
        routerOnline: false,
        interfaceName: ifaceName,
        available: false,
        running: false,
        disabled: false,
        status: 'offline',
        statusLabel: 'Router Offline',
        uploadBps: null,
        downloadBps: null,
        totalUploadBytes: 0,
        totalDownloadBytes: 0,
        lastUpdated: nowIso,
        window: windowKey,
        series,
        error: msg,
      };
      trafficCooldownCache.set(cacheKey, { fetchedAt: Date.now(), snapshot: snap });
      return snap;
    }
  }

  // Fallback for SNMP-only devices using existing collector DB snapshot
  if (router.deviceId) {
    const ifaceRow = await db.queryOne<{
      id: number;
      name: string;
      admin_status: string;
      oper_status: string;
      last_rx_bytes: number | null;
      last_tx_bytes: number | null;
      rx_bps: number;
      tx_bps: number;
    }>('SELECT id, name, admin_status, oper_status, last_rx_bytes, last_tx_bytes, rx_bps, tx_bps FROM interfaces WHERE device_id = $1 AND LOWER(name) = LOWER($2)', [
      router.deviceId,
      ifaceName,
    ]);
    const series = await getSeriesForWindow(router, ifaceName, windowKey);
    if (!ifaceRow) {
      return {
        routerKey: router.routerKey,
        routerName: router.name,
        host: router.host,
        routerOnline: router.status === 'UP' || router.status === 'DEGRADED',
        interfaceName: ifaceName,
        available: false,
        running: false,
        disabled: false,
        status: 'not_found',
        statusLabel: 'Tidak Ditemukan',
        uploadBps: null,
        downloadBps: null,
        totalUploadBytes: 0,
        totalDownloadBytes: 0,
        lastUpdated: nowIso,
        window: windowKey,
        series,
      };
    }
    const disabled = ifaceRow.admin_status === 'down';
    const running = !disabled && ifaceRow.oper_status === 'up';
    return {
      routerKey: router.routerKey,
      routerName: router.name,
      host: router.host,
      routerOnline: router.status === 'UP' || router.status === 'DEGRADED',
      interfaceName: ifaceRow.name,
      available: true,
      running,
      disabled,
      status: disabled ? 'disabled' : running ? 'running' : 'down',
      statusLabel: disabled ? 'Disabled' : running ? 'Running' : 'Link Down',
      uploadBps: Number(ifaceRow.tx_bps || 0),
      downloadBps: Number(ifaceRow.rx_bps || 0),
      totalUploadBytes: Number(ifaceRow.last_tx_bytes || 0),
      totalDownloadBytes: Number(ifaceRow.last_rx_bytes || 0),
      lastUpdated: nowIso,
      window: windowKey,
      series,
    };
  }

  return {
    routerKey: router.routerKey,
    routerName: router.name,
    host: router.host,
    routerOnline: false,
    interfaceName: ifaceName,
    available: false,
    running: false,
    disabled: false,
    status: 'offline',
    statusLabel: 'Router Offline',
    uploadBps: null,
    downloadBps: null,
    totalUploadBytes: 0,
    totalDownloadBytes: 0,
    lastUpdated: nowIso,
    window: windowKey,
    series: [],
    error: 'Router tidak mendukung pembacaan trafik interface.',
  };
}
