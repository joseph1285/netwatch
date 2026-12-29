import { db } from '../db/index.ts';

export interface MikrotikCustomerRow {
  id: number;
  customer_code: string;
  full_name: string;
  status: string;
  connection_status: string;
  service_type: string;
  pppoe_username: string;
  ip_address: string;
  router_name: string;
  last_online_at: string | null;
}

export interface MikrotikCustomerStatsSummary {
  totalLinked: number;
  onlineCount: number;
  offlineCount: number;
  unknownCount: number;
  pppoe: { total: number; online: number; offline: number };
  staticIp: { total: number; online: number; offline: number };
  hotspot: { total: number; online: number; offline: number };
  lastUpdatedAt: string | null;
  customers: MikrotikCustomerRow[];
}

interface RawLinkedRow extends MikrotikCustomerRow {
  router_host: string;
}

interface LivePppoeRow {
  username: string;
  status: string;
  ip_address: string;
  management_ip: string;
  updated_at: string | null;
}

export async function getMikrotikLinkedCustomerStats(): Promise<MikrotikCustomerStatsSummary> {
  try {
    const rows = await db.query<RawLinkedRow>(
      `SELECT c.id,
              c.customer_code,
              c.full_name,
              c.status,
              COALESCE(c.connection_status, 'unknown') as connection_status,
              COALESCE(NULLIF(cs.service_type, ''), 'pppoe') as service_type,
              COALESCE(cs.pppoe_username, '') as pppoe_username,
              COALESCE(cs.ip_address, '') as ip_address,
              COALESCE(r.name, '') as router_name,
              COALESCE(r.host, '') as router_host,
              cs.last_online_at
       FROM customers c
       LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
       LEFT JOIN routers r ON r.id = cs.router_id
       WHERE c.is_deleted = 0
         AND (
           cs.router_id IS NOT NULL
           OR TRIM(COALESCE(cs.pppoe_username, '')) != ''
           OR TRIM(COALESCE(c.mikrotik_id, '')) != ''
         )`
    );

    // Overlay live PPPoE session status from mikrotik_pppoe_users so Status Pelanggan
    // updates automatically whenever the MikroTik monitor polls, even if Telegram
    // offline alerts are disabled.
    const liveByHostUser = new Map<string, LivePppoeRow>();
    const liveByUser = new Map<string, LivePppoeRow>();
    let latestPppoeUpdatedAt: string | null = null;

    try {
      const liveRows = await db.query<LivePppoeRow>(
        `SELECT u.username, u.status, COALESCE(u.ip_address, '') as ip_address,
                COALESCE(d.management_ip, '') as management_ip, u.updated_at
         FROM mikrotik_pppoe_users u
         LEFT JOIN devices d ON d.id = u.device_id`
      );
      for (const lr of liveRows) {
        const uKey = String(lr.username || '').trim().toLowerCase();
        if (!uKey) continue;
        const hKey = `${String(lr.management_ip || '').trim().toLowerCase()}|${uKey}`;
        const prevHost = liveByHostUser.get(hKey);
        if (!prevHost || (lr.status === 'active' && prevHost.status !== 'active')) {
          liveByHostUser.set(hKey, lr);
        }
        const prevUser = liveByUser.get(uKey);
        if (!prevUser || (lr.status === 'active' && prevUser.status !== 'active')) {
          liveByUser.set(uKey, lr);
        }
        if (lr.updated_at && (!latestPppoeUpdatedAt || lr.updated_at > latestPppoeUpdatedAt)) {
          latestPppoeUpdatedAt = lr.updated_at;
        }
      }
    } catch {
      // mikrotik_pppoe_users may be unavailable in isolated test contexts
    }

    let onlineCount = 0;
    let offlineCount = 0;
    let unknownCount = 0;
    const pppoe = { total: 0, online: 0, offline: 0 };
    const staticIp = { total: 0, online: 0, offline: 0 };
    const hotspot = { total: 0, online: 0, offline: 0 };

    const customers: MikrotikCustomerRow[] = rows.map((row) => {
      let effectiveStatus = row.connection_status || 'unknown';
      let effectiveIp = row.ip_address || '';

      const isPppoe = row.service_type !== 'static_ip' && row.service_type !== 'hotspot';
      const uKey = String(row.pppoe_username || '').trim().toLowerCase();
      if (isPppoe && uKey) {
        const hKey = `${String(row.router_host || '').trim().toLowerCase()}|${uKey}`;
        const live = liveByHostUser.get(hKey) || liveByUser.get(uKey);
        if (live) {
          effectiveStatus = live.status === 'active' ? 'online' : 'offline';
          if (live.ip_address) {
            effectiveIp = live.ip_address;
          }
        }
      }

      const isOnline = effectiveStatus === 'online';
      if (isOnline) {
        onlineCount += 1;
      } else {
        offlineCount += 1;
        if (effectiveStatus !== 'offline') {
          unknownCount += 1;
        }
      }

      const bucket =
        row.service_type === 'static_ip'
          ? staticIp
          : row.service_type === 'hotspot'
            ? hotspot
            : pppoe;
      bucket.total += 1;
      if (isOnline) bucket.online += 1;
      else bucket.offline += 1;

      return {
        id: row.id,
        customer_code: row.customer_code,
        full_name: row.full_name,
        status: row.status,
        connection_status: effectiveStatus,
        service_type: row.service_type,
        pppoe_username: row.pppoe_username,
        ip_address: effectiveIp,
        router_name: row.router_name,
        last_online_at: row.last_online_at,
      };
    });

    customers.sort((a, b) => {
      const rank = (s: string) => (s === 'offline' ? 0 : s === 'unknown' ? 1 : 2);
      const diff = rank(a.connection_status) - rank(b.connection_status);
      if (diff !== 0) return diff;
      return a.full_name.localeCompare(b.full_name);
    });

    return {
      totalLinked: customers.length,
      onlineCount,
      offlineCount,
      unknownCount,
      pppoe,
      staticIp,
      hotspot,
      lastUpdatedAt: latestPppoeUpdatedAt || new Date().toISOString(),
      customers,
    };
  } catch {
    return {
      totalLinked: 0,
      onlineCount: 0,
      offlineCount: 0,
      unknownCount: 0,
      pppoe: { total: 0, online: 0, offline: 0 },
      staticIp: { total: 0, online: 0, offline: 0 },
      hotspot: { total: 0, online: 0, offline: 0 },
      lastUpdatedAt: null,
      customers: [],
    };
  }
}
