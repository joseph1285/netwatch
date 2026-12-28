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
  customers: MikrotikCustomerRow[];
}

export async function getMikrotikLinkedCustomerStats(): Promise<MikrotikCustomerStatsSummary> {
  try {
    const rows = await db.query<MikrotikCustomerRow>(
      `SELECT c.id,
              c.customer_code,
              c.full_name,
              c.status,
              COALESCE(c.connection_status, 'unknown') as connection_status,
              COALESCE(NULLIF(cs.service_type, ''), 'pppoe') as service_type,
              COALESCE(cs.pppoe_username, '') as pppoe_username,
              COALESCE(cs.ip_address, '') as ip_address,
              COALESCE(r.name, '') as router_name,
              cs.last_online_at
       FROM customers c
       LEFT JOIN customer_services cs ON cs.customer_id = c.id AND cs.is_active = 1
       LEFT JOIN routers r ON r.id = cs.router_id
       WHERE c.is_deleted = 0
         AND (
           cs.router_id IS NOT NULL
           OR TRIM(COALESCE(cs.pppoe_username, '')) != ''
           OR TRIM(COALESCE(c.mikrotik_id, '')) != ''
         )
       ORDER BY CASE
                  WHEN c.connection_status = 'offline' THEN 0
                  WHEN c.connection_status = 'unknown' THEN 1
                  ELSE 2
                END,
                c.full_name ASC`
    );

    let onlineCount = 0;
    let offlineCount = 0;
    let unknownCount = 0;
    const pppoe = { total: 0, online: 0, offline: 0 };
    const staticIp = { total: 0, online: 0, offline: 0 };
    const hotspot = { total: 0, online: 0, offline: 0 };

    for (const row of rows) {
      const isOnline = row.connection_status === 'online';
      if (isOnline) {
        onlineCount += 1;
      } else {
        offlineCount += 1;
        if (row.connection_status !== 'offline') {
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
    }

    return {
      totalLinked: rows.length,
      onlineCount,
      offlineCount,
      unknownCount,
      pppoe,
      staticIp,
      hotspot,
      customers: rows,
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
      customers: [],
    };
  }
}
